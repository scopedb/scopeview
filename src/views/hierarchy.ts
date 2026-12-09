import { ABSENCE_EMPTY } from '../data/absence.js';
import { SceneHitIndex } from '../core/hit-test.js';
import { parseViewOptions } from './options.js';
import {
  hierarchyViewportHeight,
  layoutHierarchy,
  withHierarchyHighlight,
  type HierarchyView
} from '../families/hierarchy/layout.js';
import type { HierarchySearch } from '../families/hierarchy/search.js';
import type { Entity, Hierarchy } from '../families/hierarchy/model.js';
import type { ChartInteraction } from '../core/scene.js';
import type { HierarchyInspectionContext } from '../core/inspection-context.js';
import type { ViewportState } from '../core/viewport.js';
import { View, type ViewOptions, type ChartView } from './view.js';
import { interactionHosts } from './interactions.js';

/** Shared trace/profile viewport; controls and selected-source details are host-owned. */
export function createHierarchy<
  Source extends Entity,
  Compiled extends { hierarchy: Hierarchy<Source> },
  Context extends HierarchyInspectionContext
>(
  host: HTMLElement,
  document: unknown,
  compile: (document: unknown) => Compiled,
  createView: (compiled: Compiled, collapsed?: ReadonlySet<string>) => HierarchyView<Source>,
  context: (compiled: Compiled, target: ChartInteraction<Source> | null) => Context | null,
  options: ViewOptions<Source, Context>
): ChartView {
  options = parseViewOptions(options);
  let compiled = compile(document);
  let rendered = compiled;
  let collapsed = new Set<string>();
  let searchResult: HierarchySearch | null = null;
  let baseModel = createView(compiled, collapsed);
  let model = baseModel;
  let manualViewport: ViewportState = { start: 0, end: 1, scrollOffset: 0 };

  const currentViewport = (): ViewportState => {
    if (view.viewport) {
      return view.viewport.state(
        model.rowCount * model.rowHeight,
        hierarchyViewportHeight(view.runtime.model?.height ?? 240, options.axes ?? 'minimal')
      );
    }
    return { ...manualViewport };
  };

  const applyViewport = (next: ViewportState) => {
    manualViewport = { ...next };
    view.viewport?.set?.(next);
    view.runtime.refresh();
  };

  const rebuild = () => {
    baseModel = createView(compiled, collapsed);
    model = searchResult ? withHierarchyHighlight(baseModel, searchResult.matchedIds) : baseModel;
  };

  const view: View<Source, Context> = new View(
    host,
    options,
    '',
    (width, height, measure) => {
      rendered = compiled;
      const state = view.viewport
        ? view.viewport.state(
            model.rowCount * model.rowHeight,
            hierarchyViewportHeight(height, options.axes ?? 'minimal')
          )
        : manualViewport;
      return layoutHierarchy(
        model,
        width,
        height,
        measure,
        state,
        options.axes ?? 'minimal',
        !view.viewport &&
          manualViewport.start === 0 &&
          manualViewport.end === 1 &&
          manualViewport.scrollOffset === 0
      );
    },
    {
      snapshot: () => rendered,
      contextFor: (target) => context(rendered, target)
    },
    {
      inputConsumed: () => view.viewport?.consumed ?? false,
      onNavigate(target) {
        const item = model.byId.get(target.sources[0]?.id);
        if (!item || !view.viewport) return;
        view.viewport.reveal(
          item.start,
          item.end,
          item.row * model.rowHeight,
          (item.row + 1) * model.rowHeight
        );
        view.runtime.paint();
      }
    }
  );

  const zoomToNode = (id: string | null): ViewportState | null => {
    if (id === null) {
      const reset: ViewportState = { start: 0, end: 1, scrollOffset: 0 };
      applyViewport(reset);
      return reset;
    }
    if (!compiled.hierarchy.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
    let parent = compiled.hierarchy.byId.get(id)?.parentId;
    let expanded = false;
    while (parent && compiled.hierarchy.byId.has(parent)) {
      expanded = collapsed.delete(parent) || expanded;
      parent = compiled.hierarchy.byId.get(parent)?.parentId;
    }
    if (expanded) rebuild();
    const item = model.byId.get(id);
    if (!item) return null;
    const cur = currentViewport();
    const itemSpan = Math.max(1e-9, item.end - item.start);
    const alreadyZoomed =
      Math.abs(cur.start - item.start) < 1e-6 && Math.abs(cur.end - (item.start + itemSpan)) < 1e-6;
    const next: ViewportState = alreadyZoomed
      ? { start: 0, end: 1, scrollOffset: cur.scrollOffset }
      : {
          start: Math.max(0, item.start),
          end: Math.min(1, Math.max(item.start + 1e-9, item.end)),
          scrollOffset: cur.scrollOffset
        };
    applyViewport(next);
    return currentViewport();
  };

  const hostBridge = interactionHosts.get(view)!;
  hostBridge.viewport = (create) => {
    view.viewport = create(
      view.canvas,
      {
        rect: () => view.runtime.model?.rect,
        minimap: () => view.runtime.model?.minimap,
        onDisclosureClick(x, y) {
          const scene = view.runtime.model;
          if (!scene) return false;
          for (const target of scene.interactions) {
            const box = target.disclosureRect;
            if (
              box &&
              x >= box.x &&
              x <= box.x + box.width &&
              y >= box.y &&
              y <= box.y + box.height
            ) {
              const id = target.sources[0]?.id;
              if (id) {
                if (collapsed.has(id)) collapsed.delete(id);
                else collapsed.add(id);
                rebuild();
                view.runtime.refresh();
                return true;
              }
            }
          }
          return false;
        },
        onDoubleClick(x, y) {
          const scene = view.runtime.model;
          if (!scene) return false;
          const hit = new SceneHitIndex(scene).hit({ x, y });
          const id = hit?.sources[0]?.id;
          if (!id) return false;
          zoomToNode(id);
          return true;
        }
      },
      () => model.document.options?.interactive !== false,
      () => {
        view.hideReading();
        view.runtime.refresh();
      }
    );
    if (
      manualViewport.start !== 0 ||
      manualViewport.end !== 1 ||
      manualViewport.scrollOffset !== 0
    ) {
      view.viewport.set?.(manualViewport);
    }
    view.runtime.refresh();
    return () => {
      view.viewport?.dispose();
      view.viewport = undefined;
      manualViewport = { start: 0, end: 1, scrollOffset: 0 };
      view.runtime.refresh();
    };
  };

  let searchRunner: ((compiled: unknown, query: string) => HierarchySearch) | null = null;
  hostBridge.hierarchy = {
    compiled: () => compiled,
    getSearch: () => searchResult,
    applySearch(nextResult, runner) {
      if (runner) searchRunner = runner;
      searchResult = nextResult;
      model = searchResult ? withHierarchyHighlight(baseModel, searchResult.matchedIds) : baseModel;
      view.runtime.refresh();
      return searchResult;
    },
    collapsed(ids) {
      if (ids !== undefined) {
        const next = new Set(ids);
        for (const id of next) {
          if (!compiled.hierarchy.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
        }
        collapsed = next;
        rebuild();
        view.runtime.refresh();
      }
      return new Set(collapsed);
    },
    toggleCollapse(id) {
      if (!compiled.hierarchy.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
      if (collapsed.has(id)) collapsed.delete(id);
      else collapsed.add(id);
      rebuild();
      view.runtime.refresh();
      return new Set(collapsed);
    },
    zoomToNode,
    viewport(state) {
      if (state !== undefined) applyViewport(state);
      return currentViewport();
    }
  };

  view.update = (document) => {
    view.assertActive();
    const next = compile(document);
    collapsed = new Set([...collapsed].filter((id) => next.hierarchy.byId.has(id)));
    const nextBase = createView(next, collapsed);
    view.viewport?.cancel();
    compiled = next;
    baseModel = nextBase;
    if (searchResult?.query.trim() && searchRunner) {
      searchResult = searchRunner(compiled, searchResult.query);
      model = withHierarchyHighlight(baseModel, searchResult.matchedIds);
    } else {
      searchResult = null;
      model = baseModel;
    }
    view.status(model.items.length ? null : ABSENCE_EMPTY);
    if (!view.disposed) view.changed();
  };
  view.status(model.items.length ? null : ABSENCE_EMPTY);
  view.changed();
  return view;
}
