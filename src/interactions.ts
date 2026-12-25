import type { ChartLinkGroup } from './core/link-group.js';
import { type RangeSelectionBinding, RangeSelectionSession } from './core/range.js';
import type { ChartInteraction, ChartScene, Position } from './core/scene.js';
import { ViewportSession, type ViewportState } from './core/viewport.js';
import { ABSENCE_MISSING } from './data/absence.js';
import type { TimeWindow } from './data/time.js';
import { projectTimeCursorNs } from './elements/link-binding.js';
import { searchHierarchy, type HierarchySearch } from './families/hierarchy/search.js';
import { legendReadings } from './families/metrics/readings.js';
import type { CompiledProfile } from './families/profile.js';
import type { CompiledTrace } from './families/trace.js';
import { ViewportController } from './runtime/viewport-controller.js';
import type { ChartView } from './views/host.js';
import {
  type InteractionHost,
  interactionHosts,
  type ViewportFactory
} from './views/interactions.js';

export type { RangeSelectionBinding } from './core/range.js';
export { projectTimeCursorNs } from './elements/link-binding.js';

const active = new WeakMap<ChartView, () => void>();
const createViewport: ViewportFactory = (canvas, target, enabled, changed) => {
  const viewport = new ViewportSession();
  const callbacks = typeof target === 'function' ? { rect: target } : target;
  const input = new ViewportController(canvas, viewport, {
    rect: callbacks.rect,
    minimap: callbacks.minimap,
    onDisclosureClick: callbacks.onDisclosureClick,
    onDoubleClick: callbacks.onDoubleClick,
    enabled,
    onChange: changed
  });
  return {
    get consumed() {
      return input.consumed;
    },
    state(contentHeight, visibleHeight) {
      viewport.configure({ contentHeight, visibleHeight });
      return viewport.state;
    },
    set: (state) => viewport.set(state),
    reveal: (start, end, top, bottom) => viewport.reveal(start, end, top, bottom),
    cancel: () => input.cancel(),
    dispose: () => input.dispose()
  };
};

function hostOf(view: ChartView, capability: keyof InteractionHost, feature: string) {
  const host = interactionHosts.get(view);
  if (!host) throw new Error('Interactions require an active chart view, not a scalar.');
  if (!host[capability]) throw new Error(`${feature} requires a Canvas chart view.`);
  return host;
}

/** Opt into persistent selection and trace/profile pan, zoom and scroll. Returns a disposer. */
export function enableInteractions(view: ChartView): () => void {
  const existing = active.get(view);
  if (existing) return existing;
  const host = hostOf(view, 'select', 'Interaction');
  host.select(true);
  const stopViewport = host.viewport?.(createViewport);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    active.delete(view);
    stopViewport?.();
    host.select(false);
  };
  active.set(view, stop);
  host.cleanup(stop);
  return stop;
}

// Series visibility and summaries

export type SeriesSummaryColumn = 'last' | 'avg' | 'sum' | 'min' | 'max';
export interface HeadlessSeriesSummary {
  name: string;
  color: string;
  lineColor?: string;
  lineType?: 'solid' | 'dashed';
  hidden: boolean;
  /** Exact source-domain readings formatted with the chart's own number grammar. */
  readings: Record<SeriesSummaryColumn, string>;
}
const SUMMARY_COLUMNS: readonly SeriesSummaryColumn[] = ['last', 'avg', 'sum', 'min', 'max'];

function metricHost(view: ChartView) {
  const host = hostOf(view, 'chart', 'Series visibility');
  if (!host.hidden) throw new Error('Series visibility requires a Canvas chart view.');
  return { host, chart: host.chart!(), hidden: host.hidden };
}

/** Current hidden series names; the returned set is a copy. */
export function getHiddenSeries(view: ChartView): ReadonlySet<string> {
  return metricHost(view).hidden();
}

/** Replace hidden series. Unknown names are ignored; a selection on a hidden series is cleared. */
export function setHiddenSeries(view: ChartView, hidden: Iterable<string>): void {
  const { chart, hidden: apply } = metricHost(view);
  const names = new Set(chart.series.map((series) => series.name));
  apply([...hidden].filter((name) => names.has(name)));
}

/**
 * `toggle` flips one series. `isolate` shows only `seriesName`, or restores every series when it
 * is already the sole visible series.
 */
export function toggleSeriesVisibility(
  view: ChartView,
  seriesName: string,
  mode: 'toggle' | 'isolate' = 'toggle'
): ReadonlySet<string> {
  const { chart, hidden: apply } = metricHost(view);
  const names = chart.series.map((series) => series.name);
  const hidden = new Set(apply());
  if (!names.includes(seriesName)) return hidden;
  if (mode === 'isolate') {
    const solo =
      !hidden.has(seriesName) && names.every((name) => name === seriesName || hidden.has(name));
    return apply(solo ? [] : names.filter((name) => name !== seriesName));
  }
  if (!hidden.delete(seriesName)) hidden.add(seriesName);
  return apply(hidden);
}

/** Legend rows with exact `last / avg / sum / min / max` readings for host-rendered legends. */
export function getSeriesSummaries(view: ChartView): HeadlessSeriesSummary[] {
  const { chart, hidden: current } = metricHost(view);
  const hidden = current();
  const readings = legendReadings(chart, SUMMARY_COLUMNS);
  return chart.series.map(({ name, color, lineColor, lineType }) => {
    const values = readings.get(name) ?? [];
    const summary: HeadlessSeriesSummary = {
      name,
      color,
      hidden: hidden.has(name),
      readings: Object.fromEntries(
        SUMMARY_COLUMNS.map((column, i) => [column, values[i] ?? ABSENCE_MISSING])
      ) as Record<SeriesSummaryColumn, string>
    };
    if (lineColor !== undefined) summary.lineColor = lineColor;
    if (lineType !== undefined) summary.lineType = lineType;
    return summary;
  });
}

// Time-range brushing

interface RangeController {
  set(binding: RangeSelectionBinding): void;
  stop(): void;
}
const ranges = new WeakMap<object, RangeController>();
const windowSinks = new WeakMap<object, Set<(value: TimeWindow | null) => void>>();
const publishWindow = (view: object, value: TimeWindow | null) => {
  for (const sink of windowSinks.get(view) ?? []) sink(value);
};
const canvasCapabilities = ['canvas', 'scene', 'paint', 'watch'] as const;
function canvasHost(view: ChartView, feature: string) {
  const host = hostOf(view, 'select', feature);
  for (const capability of canvasCapabilities) hostOf(view, capability, feature);
  return host as InteractionHost &
    Required<Pick<InteractionHost, (typeof canvasCapabilities)[number]>>;
}
function parseBinding(binding: RangeSelectionBinding) {
  if (
    !binding ||
    typeof binding !== 'object' ||
    !binding.snapshot ||
    typeof binding.snapshot !== 'object' ||
    typeof binding.onCommit !== 'function'
  )
    throw new TypeError('Range selection needs a snapshot object and an onCommit callback.');
  return binding;
}

/**
 * Brush a snapped time range across the plot: drag with the primary pointer, or use Shift+Arrow
 * (Shift+Home/End) to adjust, Enter to commit and Escape to cancel or dismiss. Calling it again on
 * the same view replaces the controlled binding. Returns a disposer.
 */
export function enableRangeSelection(view: ChartView, binding: RangeSelectionBinding): () => void {
  const existing = ranges.get(view);
  if (existing) {
    existing.set(binding);
    return existing.stop;
  }
  const host = canvasHost(view, 'Range selection');
  let current = parseBinding(binding);
  const canvas = host.canvas;
  const range = new RangeSelectionSession();
  const events = new AbortController();
  const signal = events.signal;
  const touchAction = canvas.style.touchAction;
  let scene: ChartScene<unknown> | null = null;
  // Undefined forces the first paint, replacing any peer window painted by a link controller.
  let painted: TimeWindow | null | undefined;
  let suppressClick = false;
  let stopped = false;
  let gesture: {
    id: number;
    x: number;
    y: number;
    anchor: number;
    consumed: boolean;
    snapshot: object;
  } | null = null;

  const paint = () => {
    const shown = range.displayed;
    if (painted !== undefined && shown?.start === painted?.start && shown?.end === painted?.end)
      return;
    painted = shown;
    host.paint({ range: shown });
  };
  const release = (id: number) => {
    if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
  };
  const cancel = () => {
    const previous = gesture;
    gesture = null;
    if (previous?.consumed) suppressClick = true;
    if (previous) release(previous.id);
    range.cancel();
    current.onPreview?.(null);
    paint();
  };
  const configure = (strict = false) => {
    scene = host.scene();
    const time = scene?.time;
    const context =
      scene && time?.window && time.intervalMs
        ? {
            snapshot: current.snapshot,
            window: time.window,
            intervalMs: time.intervalMs,
            ...(time.originMs === undefined ? {} : { originMs: time.originMs }),
            enabled: current.enabled !== false && scene.interactive !== false
          }
        : null;
    try {
      range.configure(context, context ? current.value : null);
    } catch (error) {
      if (strict) throw error;
      range.configure(context, null);
    }
    if (!range.enabled && gesture) cancel();
    canvas.style.touchAction = range.enabled ? 'pan-y' : touchAction;
    paint();
  };
  const commit = (snapshot: object) => {
    const value = range.commit(snapshot);
    current.onPreview?.(null);
    paint();
    if (value && current.snapshot === snapshot) {
      publishWindow(view, value);
      current.onCommit(value, snapshot);
    }
  };
  const coordinates = (event: MouseEvent): Position => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * (scene?.width ?? bounds.width)) / (bounds.width || 1),
      y: ((event.clientY - bounds.top) * (scene?.height ?? bounds.height)) / (bounds.height || 1)
    };
  };
  const instant = (x: number) => {
    const rect = scene!.rect!;
    const domain = scene!.time!.domain;
    const fraction = Math.max(0, Math.min(1, (x - rect.x) / rect.width));
    return Math.round(domain.start + fraction * (domain.end - domain.start));
  };
  const listen = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void
  ) => canvas.addEventListener(type, listener, { capture: true, signal });

  listen('pointerdown', (event) => {
    suppressClick = false;
    configure();
    const rect = scene?.rect;
    if (!range.enabled || !rect || !scene?.time || event.button !== 0 || !event.isPrimary) return;
    const { x, y } = coordinates(event);
    if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) return;
    range.cancel();
    gesture = {
      id: event.pointerId,
      x,
      y,
      anchor: instant(x),
      consumed: false,
      snapshot: current.snapshot
    };
  });
  listen('pointermove', (event) => {
    const drag = gesture;
    if (!drag || drag.id !== event.pointerId) return;
    const point = coordinates(event);
    const dx = point.x - drag.x;
    if (!drag.consumed) {
      if (event.pointerType === 'touch' && Math.abs(point.y - drag.y) > Math.max(4, Math.abs(dx))) {
        cancel();
        return;
      }
      if (Math.abs(dx) < 4) return;
      // A brush replaces transient hover without changing a persistent selection.
      drag.consumed = true;
      host.quiet?.();
      canvas.setPointerCapture?.(event.pointerId);
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const preview = range.update(drag.anchor, instant(point.x));
    current.onPreview?.(preview);
    paint();
  });
  listen('pointerup', (event) => {
    const drag = gesture;
    if (!drag || drag.id !== event.pointerId) return;
    gesture = null;
    release(event.pointerId);
    if (!drag.consumed) return;
    suppressClick = true;
    event.preventDefault();
    event.stopImmediatePropagation();
    commit(drag.snapshot);
  });
  listen('pointercancel', () => {
    if (gesture) cancel();
  });
  listen('lostpointercapture', (event) => {
    if (gesture?.id === event.pointerId && !canvas.hasPointerCapture?.(event.pointerId)) cancel();
  });
  listen('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  });
  listen('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    configure();
    if (!range.enabled) return;
    const preview = range.preview;
    const key = event.key;
    if ((event.shiftKey || preview) && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
      const action = key === 'Home' || key === 'End' ? key : key === 'ArrowRight' ? 1 : -1;
      const next = range.adjust(key === 'Home' ? 'start' : 'end', action);
      current.onPreview?.(next);
      paint();
    } else if (key === 'Escape' && (preview || range.value)) {
      if (preview) cancel();
      else {
        publishWindow(view, null);
        current.onDismiss?.(current.snapshot);
      }
    } else if (key === 'Enter' && preview) commit(current.snapshot);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  });
  const unwatch = host.watch(() => {
    if (host.scene() !== scene) configure();
  });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    ranges.delete(view);
    if (gesture) release(gesture.id);
    gesture = null;
    events.abort();
    unwatch();
    range.reset();
    canvas.style.touchAction = touchAction;
    host.paint({ range: null });
  };
  const set = (next: RangeSelectionBinding) => {
    next = parseBinding(next);
    if (next.snapshot !== current.snapshot || next.enabled === false) cancel();
    const previous = current;
    current = next;
    try {
      configure(true);
    } catch (error) {
      current = previous;
      configure();
      throw error;
    }
  };
  try {
    configure(true);
  } catch (error) {
    stop();
    throw error;
  }
  ranges.set(view, { set, stop });
  host.cleanup(stop);
  return stop;
}

// Dashboard links

export interface AutoChartLinkOptions {
  /** Unique member id within the group; generated when omitted. */
  id?: string;
  /** Publish local temporal readings and paint peer cursors. Defaults to true. */
  syncCursor?: boolean;
  /** Publish committed range selections and paint peer windows. Defaults to false. */
  syncWindow?: boolean;
  /** The local target nearest a peer cursor, for header or legend readouts without a tooltip. */
  onLinkedInspect?: (reading: {
    cursorTimeNs: string | null;
    target: ChartInteraction<unknown> | null;
  }) => void;
}
let linkSequence = 0;
const nsToMs = (value: string) => {
  const ns = BigInt(value);
  return Number(ns / 1_000_000n) + Number(ns % 1_000_000n) / 1e6;
};
const msToNs = (value: number) => String(BigInt(Math.round(value)) * 1_000_000n);

/** The bucket containing a time, or the temporal target whose start is nearest to it. */
function linkedTarget(scene: ChartScene<unknown>, cursorTimeNs: string) {
  const time = nsToMs(cursorTimeNs);
  let nearest: ChartInteraction<unknown> | null = null;
  let distance = Infinity;
  for (const target of scene.interactions) {
    const span = target.time;
    if (!span) continue;
    if (span.end !== undefined && span.start <= time && time < span.end) return target;
    const gap = Math.abs(span.start - time);
    if (gap < distance) {
      nearest = target;
      distance = gap;
    }
  }
  return nearest;
}

/**
 * Join a headless view to a dashboard link group. Local temporal readings publish epoch-nanosecond
 * cursors; peer cursors are projected into this view's time domain and painted as a passive guide.
 * Returns a disposer; disposing the view also disconnects.
 */
export function enableChartLinks(
  view: ChartView,
  group: ChartLinkGroup,
  options: AutoChartLinkOptions = {}
): () => void {
  const host = canvasHost(view, 'Chart links');
  const syncCursor = options.syncCursor !== false;
  const syncWindow = options.syncWindow === true;
  let scene: ChartScene<unknown> | null = null;
  let peerCursor: string | null = null;
  let published: string | null = null;
  let notified = false;
  let windowed = false;
  let stopped = false;

  const project = () => {
    scene = host.scene();
    const cursor = syncCursor ? projectTimeCursorNs(peerCursor, scene?.time?.domain) : null;
    host.paint({ linked: cursor === null ? null : { inspectionKey: null, cursor } });
    if (!options.onLinkedInspect || (!notified && peerCursor === null)) return;
    notified = peerCursor !== null;
    const target = cursor === null ? null : linkedTarget(scene!, peerCursor!);
    options.onLinkedInspect({ cursorTimeNs: peerCursor, target });
  };
  const member = group.connect(options.id ?? `scopeview-link-${++linkSequence}`, (update) => {
    if (stopped) return;
    const { changed, state } = update;
    if (changed === 'cursor' || changed === 'restore') {
      peerCursor = state.cursorTimeNs;
      project();
    }
    if (syncWindow && (changed === 'window' || changed === 'restore') && !ranges.has(view)) {
      const value = state.window;
      windowed = true;
      host.paint({
        range: value && { start: nsToMs(value.startTimeNs), end: nsToMs(value.endTimeNs) }
      });
    }
  });
  const sink = (value: TimeWindow | null) =>
    member.window(value && { startTimeNs: msToNs(value.start), endTimeNs: msToNs(value.end) });
  if (syncWindow) {
    const sinks = windowSinks.get(view) ?? new Set();
    sinks.add(sink);
    windowSinks.set(view, sinks);
  }
  const unwatch = host.watch((target) => {
    if (host.scene() !== scene) project();
    if (!syncCursor) return;
    const time = target && scene?.time ? scene.interactionByKey.get(target.key)?.time?.start : null;
    const next = Number.isFinite(time) ? msToNs(time!) : null;
    if (next === published) return;
    published = next;
    if (next !== null && peerCursor !== null) {
      // The local reading now owns the shared cursor; drop the stale peer guide.
      peerCursor = null;
      project();
    }
    member.cursor(next);
  });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    unwatch();
    windowSinks.get(view)?.delete(sink);
    member.disconnect();
    if (notified) options.onLinkedInspect?.({ cursorTimeNs: null, target: null });
    host.paint(windowed && !ranges.has(view) ? { linked: null, range: null } : { linked: null });
  };
  host.cleanup(stop);
  return stop;
}

// Headless hierarchy (trace / flame) controls

function hierarchyHost(view: ChartView, feature: string) {
  const host = hostOf(view, 'hierarchy', feature);
  return host.hierarchy!;
}

/** Filter and highlight matching spans or frames in O(1) index reuse. Empty string clears search. */
export function setHierarchySearch(view: ChartView, query: string): HierarchySearch | null {
  const host = hierarchyHost(view, 'Hierarchy search');
  if (!query.trim()) return host.applySearch(null);
  const compiled = host.compiled() as CompiledTrace | CompiledProfile;
  return host.applySearch(searchHierarchy(compiled, query), (next, q) =>
    searchHierarchy(next as CompiledTrace | CompiledProfile, q)
  );
}

/** Current active hierarchy search state, or `null` when unfiltered. */
export function getHierarchySearch(view: ChartView): HierarchySearch | null {
  return hierarchyHost(view, 'Hierarchy search').getSearch();
}

/** Zoom horizontal viewport to `[node.start, node.end]`, toggle back if already zoomed, or reset on `null`. */
export function zoomHierarchyToNode(view: ChartView, id: string | null): ViewportState | null {
  return hierarchyHost(view, 'Hierarchy zoom').zoomToNode(id);
}

/** Toggle collapsed state of a subtree node and return the updated collapsed ID set. */
export function toggleHierarchyCollapse(view: ChartView, id: string): ReadonlySet<string> {
  return hierarchyHost(view, 'Hierarchy collapse').toggleCollapse(id);
}

/** Replace collapsed subtree IDs on a headless trace or flame view. */
export function setHierarchyCollapsed(view: ChartView, ids: Iterable<string>): ReadonlySet<string> {
  return hierarchyHost(view, 'Hierarchy collapse').collapsed(ids);
}

/** Current collapsed subtree IDs on a headless trace or flame view. */
export function getHierarchyCollapsed(view: ChartView): ReadonlySet<string> {
  return hierarchyHost(view, 'Hierarchy collapse').collapsed();
}

/** Read the current `[start, end, scrollOffset]` viewport of a headless trace or flame view. */
export function getHierarchyViewport(view: ChartView): ViewportState {
  return hierarchyHost(view, 'Hierarchy viewport').viewport();
}

/** Set the `[start, end, scrollOffset]` viewport of a headless trace or flame view. */
export function setHierarchyViewport(view: ChartView, state: ViewportState): ViewportState {
  return hierarchyHost(view, 'Hierarchy viewport').viewport(state);
}
