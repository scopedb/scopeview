import { object, boolean } from '../data/validation.js';
import type { ChartInteraction, ChartScene, Position } from '../core/scene.js';
import { SceneHitIndex } from '../core/hit-test.js';
import { inspectionText } from '../core/labels.js';
import {
  InspectionNotifications,
  type InspectionReading
} from '../core/inspection-notifications.js';
import {
  withInspectionContext,
  type HierarchyInspectionContext
} from '../core/inspection-context.js';
import { ViewportSession, type ViewportState } from '../core/viewport.js';
import type { Entity, EntityDocument, Hierarchy } from '../families/hierarchy/model.js';
import {
  parseComponentOptions,
  type EntityComponentOptions
} from '../families/component-options.js';
import {
  hierarchyViewportHeight,
  layoutHierarchy,
  searchHierarchy,
  withHierarchyHighlight,
  type HierarchySearch,
  type HierarchyView
} from '../families/hierarchy/layout.js';
import type { CompiledTrace } from '../families/trace.js';
import type { CompiledProfile } from '../families/profile.js';
import { SCOPE_CHART_STYLES } from '../theme/styles.js';
import { ChartRuntime } from '../runtime/chart-runtime.js';
import { ViewportController } from '../runtime/viewport-controller.js';
import {
  parseViewState,
  type HierarchyViewState,
  type DocumentUpdateOptions,
  type ViewStateChangeDetail
} from '../core/view-state.js';
import { parseLinkedHighlight, type LinkedHighlight } from '../core/link-group.js';
import {
  renderInspection,
  hideInspection,
  positionInspection,
  dockInspection
} from '../ui/inspection.js';
import {
  ABSENCE_ARIA_MISSING,
  ABSENCE_ARIA_NULL,
  ABSENCE_EMPTY,
  ABSENCE_LOADING,
  ABSENCE_MISSING
} from '../data/absence.js';
import { formatInteger } from '../data/number-format.js';
import { node } from '../ui/dom.js';
import {
  upgradeProperties,
  documentMutated,
  ElementTheme,
  themeAttribute,
  watchColorScheme,
  type ScopeTheme
} from './lifecycle.js';
import {
  hierarchyControls,
  readControls,
  visibleControls,
  renderToolbar,
  ControlEvents,
  type ScopeChartAction
} from './controls.js';
import type { ScopeCommonEventDetails, ScopeEventListener, ScopeEventMap } from './events.js';

export interface HierarchyInspectionDetail<
  Source extends Entity = Entity,
  Context extends HierarchyInspectionContext = HierarchyInspectionContext
> {
  kind: Context['kind'];
  key: string | null;
  pinned: boolean;
  sources: Source[];
  context: Context | null;
}
export interface HierarchyReadyDetail {
  visualization: 'trace' | 'profile';
  nodes: number;
}
export interface HierarchyCollapseChangeDetail {
  collapsed: string[];
}
export interface HierarchySearchChangeDetail {
  query: string;
  matchedCount: number;
  totalCount: number;
  matchedShare?: string;
}
export interface HierarchyEventDetails<
  Source extends Entity = Entity,
  Context extends HierarchyInspectionContext = HierarchyInspectionContext
> extends ScopeCommonEventDetails {
  'scope-ready': HierarchyReadyDetail;
  'scope-inspect': HierarchyInspectionDetail<Source, Context>;
  'scope-select': HierarchyInspectionDetail<Source, Context>;
  'scope-viewport-change': ViewportState;
  'scope-collapse-change': HierarchyCollapseChangeDetail;
  'scope-search-change': HierarchySearchChangeDetail;
}
export type HierarchyEventMap<
  Source extends Entity = Entity,
  Context extends HierarchyInspectionContext = HierarchyInspectionContext
> = ScopeEventMap<HierarchyEventDetails<Source, Context>>;
interface CompiledEntity<Source extends Entity, Doc extends EntityDocument> {
  document: Doc;
  hierarchy: Hierarchy<Source>;
}

/** Shared shell for entity families. Family compilers own semantics; runtime owns paint/input. */
export class HierarchyElement<
  Source extends Entity,
  Doc extends EntityDocument,
  Compiled extends CompiledEntity<Source, Doc>,
  Context extends HierarchyInspectionContext = HierarchyInspectionContext
> extends HTMLElement {
  static observedAttributes = ['loading', 'refreshing', 'error', 'theme', 'style', 'class'];
  #compiled: Compiled | null = null;
  #renderedCompiled: Compiled | null = null;
  #ui: EntityComponentOptions = {};
  get #options() {
    return { ...this.#ui, interactive: this.#compiled?.document.options?.interactive };
  }
  #baseView: HierarchyView<Source> | null = null;
  #view: HierarchyView<Source> | null = null;
  #search: HierarchySearch | null = null;
  #searchIndex = -1;
  #viewport = new ViewportSession();
  #collapsed = new Set<string>();
  #runtime: ChartRuntime<Source> | null = null;
  #input: ViewportController | null = null;
  #events: AbortController | null = null;
  #mutation: MutationObserver | null = null;
  #root: ShadowRoot;
  #appearance = new ElementTheme(this);
  #error: string | null = null;
  #propertySet = false;
  #frame = 0;
  #page = 0;
  #notifications = new InspectionNotifications<Source, Compiled>(() => ({
    snapshot: this.#renderedCompiled,
    inspect: {
      target: this.#runtime?.session.active ?? null,
      pinned: this.#runtime?.session.pinned ?? false
    },
    select: { target: this.#runtime?.session.selected ?? null }
  }));
  #pendingPin: string | null | undefined;
  #pendingViewport: ViewportState | null = null;
  #stateReason: ViewStateChangeDetail['reason'] = 'reconcile';
  #lastState = '';
  #stateTransaction = false;
  #linkedHighlight: LinkedHighlight | null = null;
  #controlEvents = new ControlEvents();
  constructor(
    readonly kind: Context['kind'],
    private compile: (input: unknown) => Compiled,
    private createView: (
      compiled: Compiled,
      collapsed: ReadonlySet<string>
    ) => HierarchyView<Source>,
    private inspectionContext: (
      compiled: Compiled,
      target: ChartInteraction<Source> | null
    ) => Context | null
  ) {
    super();
    this.#root = this.attachShadow({ mode: 'open' });
    const css = node('style');
    css.textContent =
      SCOPE_CHART_STYLES +
      `
      .viewport{height:var(--scope-chart-height,clamp(176px,var(--scope-chart-content-height,360px),360px))}
      .tree-scroll{position:absolute;right:0;top:24px;bottom:40px;width:12px;overflow-y:auto;z-index:2;scrollbar-width:thin}
      .tree-scroll>div{width:1px;pointer-events:none}
      .search-box{display:inline-flex;align-items:center;gap:4px}
      .search-box[hidden]{display:none}
      .search-input{height:var(--scope-chart-control-height,28px);min-width:116px;max-width:176px;padding:0 8px;border:1px solid var(--color-border);border-radius:var(--radius-chart-control,4px);background:var(--color-surface);color:var(--color-text-primary);font:inherit;font-size:var(--scope-chart-font-size-control,12px)}
      .search-input:focus-visible{outline:var(--scope-chart-focus-width,2px) solid var(--color-text-brand);outline-offset:1px}
      .search-status{font-size:var(--scope-chart-font-size-caption,11px);color:var(--color-text-secondary);font-variant-numeric:tabular-nums;white-space:nowrap;padding:0 2px}
    `;
    const shell = node('section', 'root');
    const filterLabel = kind === 'trace' ? 'Filter spans' : 'Filter frames';
    shell.innerHTML = `<header hidden><h2></h2><p class="description" hidden></p></header>
      <div class="viewport" role="region" aria-label="ScopeDB ${kind === 'trace' ? 'trace timeline' : 'flame graph'}" aria-describedby="help">
        <div class="canvas" aria-describedby="help"></div><div class="decoration" aria-hidden="true"></div>
        <div class="tree-scroll" hidden tabindex="0" role="region" aria-label="Scroll chart rows"><div></div></div>
        <div class="status" role="status">Provide a ${kind} document.</div>
      </div><p class="summary" hidden></p>
      <slot name="toolbar"><div class="toolbar"><button class="inspect" type="button" aria-describedby="help" disabled>Inspect chart</button>
        <div class="toolbar-group" role="group" aria-label="Chart viewport">
          <button class="zoom-in icon-button" type="button" aria-label="Zoom in" title="Zoom in (+)" disabled>+</button><button class="zoom-out icon-button" type="button" aria-label="Zoom out" title="Zoom out (−)" disabled>−</button>
          <button class="reset" type="button" title="Reset view (0)" disabled>Reset view</button>
        </div><button class="collapse" type="button" disabled>Collapse</button>
        <div class="search-box"><input class="search-input" type="search" placeholder="${filterLabel}…" aria-label="${filterLabel}" disabled><span class="search-status" hidden></span><button class="search-prev icon-button" type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" hidden disabled>↑</button><button class="search-next icon-button" type="button" aria-label="Next match" title="Next match (Enter)" hidden disabled>↓</button></div>
        <button class="data" type="button" aria-expanded="false" aria-controls="raw" disabled>View data</button><span class="attribution">ScopeDB</span></div></slot>
      <div class="tooltip" role="tooltip" hidden></div>
      <div class="raw" id="raw" hidden></div><div class="pagination" hidden><button type="button" class="previous">Previous</button><span></span><button type="button" class="next">Next</button></div>
      <p class="sr-only" id="help">Arrows inspect, Home/End jump, Enter/Space pins, Escape dismisses. +/− zoom, Shift+Left/Right pan, Page Up/Down scroll, 0 resets, double-click zooms to node, / filters. Drag pans; Ctrl/Command+wheel zooms. View data shows original values.</p>
      <span class="sr-only live" role="status" aria-live="polite" aria-atomic="true"></span>`;
    this.#root.append(css, shell);
  }
  #el<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.#root.querySelector<T>(selector)!;
  }
  get document(): Doc | null {
    return this.#compiled ? structuredClone(this.#compiled.document) : null;
  }
  set document(value: unknown) {
    this.updateDocument(value);
  }
  /** Patch host UI while keeping the viewport, collapsed nodes and selection. */
  configure(options: EntityComponentOptions) {
    this.#ui = { ...this.#ui, ...parseComponentOptions(options, 'hierarchy') };
    this.#schedule();
  }
  updateDocument(value: unknown, options: DocumentUpdateOptions = {}) {
    object(options, 'options', ['preserveViewState']);
    if (options.preserveViewState !== undefined)
      boolean(options.preserveViewState, 'options.preserveViewState');
    const previous = options.preserveViewState ? this.viewState : null;
    this.#stateTransaction = true;
    this.#propertySet = true;
    this.#input?.cancel();
    this.#clearInspection();
    this.#collapsed.clear();
    this.#viewport.reset();
    this.#pendingViewport = null;
    if (!options.preserveViewState) {
      this.#search = null;
      this.#searchIndex = -1;
      const input = this.#root.querySelector<HTMLInputElement>('.search-input');
      if (input) input.value = '';
    }
    this.#linkedHighlight = null;
    if (this.#runtime) this.#runtime.linkedHighlight = null;
    this.#page = 0;
    try {
      this.#compiled = this.compile(value);
      this.#error = null;
    } catch (error) {
      this.#compiled = null;
      this.#error = error instanceof Error ? error.message : 'Invalid document.';
    }
    if (previous && this.#compiled) this.#applyState(previous);
    this.#stateReason = 'document';
    this.#rebuild();
    this.#stateTransaction = false;
    this.#schedule();
  }
  get viewState(): HierarchyViewState {
    return {
      version: 1,
      kind: this.kind,
      pinnedKey:
        this.#pendingPin !== undefined
          ? this.#pendingPin
          : this.#runtime?.session.pinned
            ? (this.#runtime.session.active?.key ?? null)
            : null,
      viewport: { ...(this.#pendingViewport ?? this.viewport) },
      collapsed: this.collapsed.sort()
    };
  }
  set viewState(value: HierarchyViewState) {
    const state = parseViewState(value);
    if (state.kind === 'metric' || state.kind !== this.kind)
      throw new TypeError(`Expected ${this.kind} view state.`);
    this.#notifications.invalidate();
    this.#input?.cancel();
    this.#applyState(state);
    this.#stateReason = 'restore';
    this.#rebuild();
    this.refresh();
  }
  #applyState(state: HierarchyViewState) {
    this.#collapsed = new Set(
      state.collapsed.filter((id) => this.#compiled?.hierarchy.children.get(id)?.length)
    );
    this.#pendingPin = state.pinnedKey;
    this.#pendingViewport = { ...state.viewport };
  }
  get linkedHighlight() {
    return this.#linkedHighlight && { ...this.#linkedHighlight };
  }
  set linkedHighlight(value: LinkedHighlight | null) {
    this.#linkedHighlight = parseLinkedHighlight(value);
    if (this.#runtime) this.#runtime.linkedHighlight = this.#linkedHighlight;
  }
  #stateChanged(reason: ViewStateChangeDetail['reason'] = 'interaction') {
    if (this.#stateTransaction) return;
    const state = this.viewState,
      key = JSON.stringify(state);
    if (key === this.#lastState) return;
    this.#lastState = key;
    this.#emit('scope-view-state-change', { state, reason } satisfies ViewStateChangeDetail);
  }
  get loading() {
    return this.hasAttribute('loading');
  }
  set loading(value: boolean) {
    this.toggleAttribute('loading', value);
  }
  get refreshing() {
    return this.hasAttribute('refreshing');
  }
  set refreshing(value: boolean) {
    this.toggleAttribute('refreshing', value);
  }
  get error() {
    return this.getAttribute('error');
  }
  set error(value: string | null) {
    if (value === null) this.removeAttribute('error');
    else this.setAttribute('error', value);
  }
  /** Host appearance; mode is reflected to the `theme` attribute. */
  get theme(): ScopeTheme {
    return this.#appearance.value;
  }
  set theme(value: ScopeTheme) {
    this.#appearance.value = value;
  }
  addEventListener<K extends keyof HierarchyEventMap<Source, Context>>(
    type: K,
    listener: ScopeEventListener<this, HierarchyEventMap<Source, Context>[K]>,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) {
    super.addEventListener(type, listener, options);
  }
  removeEventListener<K extends keyof HierarchyEventMap<Source, Context>>(
    type: K,
    listener: ScopeEventListener<this, HierarchyEventMap<Source, Context>[K]>,
    options?: boolean | EventListenerOptions
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ) {
    super.removeEventListener(type, listener, options);
  }
  get viewport(): Readonly<ViewportState> {
    return this.#viewport.state;
  }
  set viewport(value: ViewportState) {
    this.#input?.cancel();
    this.#viewport.set(value);
    this.#pendingViewport = null;
    this.#changedViewport();
  }
  get collapsed(): string[] {
    return [...this.#collapsed];
  }
  set collapsed(value: Iterable<string>) {
    const values = new Set(value);
    for (const id of values)
      if (!this.#compiled?.hierarchy.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
    this.#collapsed = values;
    this.#input?.cancel();
    this.#rebuild();
    this.refresh();
    this.#emit('scope-collapse-change', { collapsed: this.collapsed });
  }
  /** Current immutable scene; painted interactions are culled, navigation retains the visible tree. */
  get scene(): ChartScene<Source> | null {
    return this.#runtime?.model ?? null;
  }
  get diagnostics() {
    return this.#runtime?.diagnostics ?? null;
  }
  toggleNode(id: string) {
    if (!this.#compiled?.hierarchy.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
    const values = new Set(this.#collapsed);
    if (values.has(id)) values.delete(id);
    else values.add(id);
    this.collapsed = values;
  }
  focusNode(id: string, options: { pin?: boolean } = {}) {
    object(options, 'options', ['pin']);
    if (options.pin !== undefined) boolean(options.pin, 'options.pin');
    this.#input?.cancel();
    const tree = this.#compiled?.hierarchy;
    if (!tree?.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
    let parent = tree.byId.get(id)?.parentId,
      expanded = false;
    while (parent && tree.byId.has(parent)) {
      expanded = this.#collapsed.delete(parent) || expanded;
      parent = tree.byId.get(parent)?.parentId;
    }
    if (expanded) {
      this.#rebuild();
      this.#emit('scope-collapse-change', { collapsed: this.collapsed });
    }
    this.#runtime?.paint();
    const target = this.#view?.byId.get(id)?.interaction;
    if (!target || !this.#runtime || this.#view?.document.options?.interactive === false) return;
    this.#reveal(target);
    this.#runtime.session.inspect(target.key, options.pin ?? false, true);
    this.#runtime.focus(this.#runtime.session.active);
    this.#showInspection(null, true);
    this.#el('.canvas').focus({ preventScroll: true });
  }
  resetViewport() {
    this.#input?.cancel();
    this.#viewport.reset();
    this.#pendingViewport = null;
    this.#changedViewport();
  }
  /** Zoom horizontal viewport to `[node.start, node.end]`, toggle back if already zoomed, or reset on `null`. */
  zoomToNode(id: string | null) {
    if (id === null) {
      this.resetViewport();
      return;
    }
    const tree = this.#compiled?.hierarchy;
    if (!tree?.byId.has(id)) throw new RangeError(`Unknown node: ${id}`);
    let parent = tree.byId.get(id)?.parentId,
      expanded = false;
    while (parent && tree.byId.has(parent)) {
      expanded = this.#collapsed.delete(parent) || expanded;
      parent = tree.byId.get(parent)?.parentId;
    }
    if (expanded) {
      this.#rebuild();
      this.#emit('scope-collapse-change', { collapsed: this.collapsed });
    }
    const item = this.#view?.byId.get(id);
    if (!item) return;
    this.#input?.cancel();
    const cur = this.viewport;
    const itemSpan = Math.max(1e-9, item.end - item.start);
    const alreadyZoomed =
      Math.abs(cur.start - item.start) < 1e-6 && Math.abs(cur.end - (item.start + itemSpan)) < 1e-6;
    this.#viewport.set(
      alreadyZoomed
        ? { start: 0, end: 1, scrollOffset: cur.scrollOffset }
        : {
            start: Math.max(0, item.start),
            end: Math.min(1, Math.max(item.start + 1e-9, item.end)),
            scrollOffset: cur.scrollOffset
          }
    );
    this.#pendingViewport = null;
    this.#changedViewport();
  }
  get searchQuery(): string {
    return this.#search?.query ?? '';
  }
  set searchQuery(value: string) {
    this.search(value);
  }
  get searchResult(): HierarchySearch | null {
    return this.#search;
  }
  /** Filter and highlight spans/frames in O(1) index reuse without rebuilding interval trees. */
  search(query: string): HierarchySearch | null {
    const textQuery = String(query ?? '');
    const input = this.#el<HTMLInputElement>('.search-input');
    if (input.value !== textQuery) input.value = textQuery;
    if (!this.#compiled || !this.#baseView) {
      this.#search = textQuery.trim()
        ? {
            query: textQuery,
            matchedIds: new Set(),
            orderedIds: [],
            matchedCount: 0,
            totalCount: 0
          }
        : null;
      this.#searchIndex = -1;
      this.#syncSearchUI();
      return this.#search;
    }
    if (!textQuery.trim()) {
      this.#search = null;
      this.#searchIndex = -1;
      this.#view = this.#baseView;
    } else {
      this.#search = searchHierarchy(
        this.#compiled as unknown as CompiledTrace | CompiledProfile,
        textQuery
      );
      this.#searchIndex = this.#search.orderedIds.length ? 0 : -1;
      this.#view = withHierarchyHighlight(this.#baseView, this.#search.matchedIds);
    }
    this.#syncSearchUI();
    this.refresh();
    this.#emit('scope-search-change', {
      query: textQuery,
      matchedCount: this.#search?.matchedCount ?? 0,
      totalCount: this.#compiled.hierarchy.sources.length,
      ...(this.#search?.matchedShare !== undefined
        ? { matchedShare: this.#search.matchedShare }
        : {})
    });
    return this.#search;
  }
  nextMatch(): string | null {
    const ids = this.#search?.orderedIds;
    if (!ids?.length) return null;
    this.#searchIndex = (this.#searchIndex + 1 + ids.length) % ids.length;
    const id = ids[this.#searchIndex];
    this.#syncSearchUI();
    this.focusNode(id);
    return id;
  }
  previousMatch(): string | null {
    const ids = this.#search?.orderedIds;
    if (!ids?.length) return null;
    this.#searchIndex = (this.#searchIndex - 1 + ids.length) % ids.length;
    const id = ids[this.#searchIndex];
    this.#syncSearchUI();
    this.focusNode(id);
    return id;
  }
  #syncSearchUI() {
    const box = this.#el('.search-box');
    const status = this.#el('.search-status');
    const prev = this.#el<HTMLButtonElement>('.search-prev');
    const next = this.#el<HTMLButtonElement>('.search-next');
    box.hidden = this.#ui.search === false || this.#view?.document.options?.interactive === false;
    if (!this.#search?.query.trim()) {
      status.hidden = true;
      status.textContent = '';
      prev.hidden = true;
      next.hidden = true;
      return;
    }
    const count = this.#search.orderedIds.length;
    const pos =
      count && this.#searchIndex >= 0
        ? `${this.#searchIndex + 1}/${count}`
        : `0/${this.#search.totalCount}`;
    const share = this.#search.matchedShare ? ` · ${this.#search.matchedShare}` : '';
    status.hidden = false;
    status.textContent = `${pos}${share}`;
    prev.hidden = count < 2;
    next.hidden = count < 2;
    prev.disabled = count < 2;
    next.disabled = count < 2;
  }
  get controls() {
    return visibleControls(this.#root, hierarchyControls, this.#options);
  }
  performAction(action: ScopeChartAction): boolean {
    if (
      !readControls(this.#root, hierarchyControls, this.#options).some(
        (control) => control.action === action && !control.disabled
      )
    )
      return false;
    if (action === 'inspect') {
      const id = this.#view?.items[0]?.id;
      if (id) this.focusNode(id);
    } else if (action === 'zoom-in' || action === 'zoom-out') {
      this.#viewport.zoom(action === 'zoom-in' ? 2 : 0.5);
      this.#changedViewport();
    } else if (action === 'reset-view') this.resetViewport();
    else if (action === 'toggle-collapse') {
      const id = this.#runtime?.session.active?.sources[0]?.id;
      if (id) this.toggleNode(id);
    } else if (action === 'toggle-data') {
      const raw = this.#el('.raw');
      raw.hidden = !raw.hidden;
      this.#el('.data').setAttribute('aria-expanded', String(!raw.hidden));
      this.#el('.data').textContent = raw.hidden ? 'View data' : 'Hide data';
      this.#table();
    }
    this.#notifyControls();
    return true;
  }
  #notifyControls() {
    this.#controlEvents.notify(this, this.controls);
  }
  refresh() {
    if (this.#runtime) this.#runtime.refresh();
    else this.#schedule();
  }
  #rebuild() {
    this.#baseView = this.#compiled ? this.createView(this.#compiled, this.#collapsed) : null;
    if (this.#compiled && this.#baseView && this.#search?.query.trim()) {
      this.#search = searchHierarchy(
        this.#compiled as unknown as CompiledTrace | CompiledProfile,
        this.#search.query
      );
      if (this.#searchIndex >= this.#search.orderedIds.length) {
        this.#searchIndex = this.#search.orderedIds.length ? 0 : -1;
      }
      this.#view = withHierarchyHighlight(this.#baseView, this.#search.matchedIds);
    } else {
      this.#view = this.#baseView;
    }
  }
  #emit<K extends keyof HierarchyEventDetails<Source, Context>>(
    type: K,
    detail: HierarchyEventDetails<Source, Context>[K]
  ) {
    this.#notifyControls();
    this.#dispatch(type, detail);
  }
  #dispatch<K extends keyof HierarchyEventDetails<Source, Context>>(
    type: K,
    detail: HierarchyEventDetails<Source, Context>[K]
  ) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }
  #changedViewport() {
    if (
      !this.#runtime?.session.pinned &&
      !this.#runtime?.session.keyboardInspection &&
      !this.#pendingPin
    )
      this.#clearInspection();
    this.#runtime?.refresh();
    this.#emit('scope-viewport-change', { ...this.viewport });
    this.#stateChanged();
  }
  #schedule() {
    if (!this.isConnected || this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#render();
    });
  }
  #readJSON() {
    const json = this.querySelector('script[type="application/json"]');
    if (!json) return;
    try {
      this.document = JSON.parse(json.textContent ?? '');
    } catch {
      this.#compiled = null;
      this.#view = null;
      this.#error = 'Invalid chart JSON.';
      this.#schedule();
    }
    this.#propertySet = false;
  }
  connectedCallback() {
    upgradeProperties(this, [
      'document',
      'loading',
      'refreshing',
      'error',
      'theme',
      'viewport',
      'collapsed',
      'viewState',
      'linkedHighlight',
      'searchQuery'
    ]);
    this.#events = new AbortController();
    const signal = this.#events.signal;
    watchColorScheme((forced) => {
      if (forced || themeAttribute(this) === 'system' || this.#runtime?.hasColorChange())
        this.refresh();
    }, signal);
    const bind = (selector: string, callback: () => void) =>
      this.#el(selector).addEventListener('click', callback, { signal });
    for (const [action, selector] of Object.entries(hierarchyControls))
      bind(selector, () => this.performAction(action as ScopeChartAction));
    this.#el('slot[name="toolbar"]').addEventListener('slotchange', () => this.#schedule(), {
      signal
    });
    bind('.previous', () => {
      this.#page--;
      this.#table();
    });
    bind('.next', () => {
      this.#page++;
      this.#table();
    });
    const searchInput = this.#el<HTMLInputElement>('.search-input');
    searchInput.addEventListener(
      'input',
      () => {
        this.search(searchInput.value);
      },
      { signal }
    );
    searchInput.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (event.shiftKey) this.previousMatch();
          else {
            const ids = this.#search?.orderedIds;
            if (ids?.length) {
              const id = ids[Math.max(0, this.#searchIndex)];
              this.focusNode(id);
              if (ids.length > 1)
                this.#searchIndex = (Math.max(0, this.#searchIndex) + 1) % ids.length;
              this.#syncSearchUI();
            }
          }
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (searchInput.value) this.search('');
          this.#el('.canvas').focus({ preventScroll: true });
        }
      },
      { signal }
    );
    bind('.search-prev', () => this.previousMatch());
    bind('.search-next', () => this.nextMatch());
    this.#el('.tree-scroll').addEventListener(
      'scroll',
      () => {
        const scrollOffset = this.#el('.tree-scroll').scrollTop;
        if (Math.abs(scrollOffset - this.viewport.scrollOffset) < 0.5) return;
        this.#viewport.set({ ...this.viewport, scrollOffset });
        this.#changedViewport();
      },
      { signal }
    );
    this.#root.addEventListener(
      'keydown',
      (event) => {
        const keyEvent = event as KeyboardEvent;
        if (
          keyEvent.key === '/' &&
          !keyEvent.ctrlKey &&
          !keyEvent.metaKey &&
          !keyEvent.altKey &&
          event.target !== this.#el('.search-input') &&
          !this.#el('.search-box').hidden
        ) {
          event.preventDefault();
          this.#el<HTMLInputElement>('.search-input').focus();
          return;
        }
        if (keyEvent.key === 'Escape' && this.#runtime?.session.active) {
          event.preventDefault();
          this.#clearInspection();
          this.#el('.canvas').focus({ preventScroll: true });
        }
      },
      { signal }
    );
    const outside = (event: Event) => {
      if (this.#ui.dismissOnOutside !== false && !event.composedPath().includes(this))
        this.#clearInspection();
    };
    document.addEventListener('pointerdown', outside, { signal });
    document.addEventListener('focusin', outside, { signal });
    window.addEventListener(
      'scroll',
      (event) => {
        if (
          event.composedPath().includes(this.#el('.tooltip')) ||
          event.composedPath().includes(this.#el('.tree-scroll'))
        )
          return;
        if (this.#runtime?.session.pinned || this.#runtime?.session.keyboardInspection)
          this.#placeTooltip();
        else this.#clearInspection();
      },
      { capture: true, signal }
    );
    this.#mutation = new MutationObserver((records) => {
      if (!this.#propertySet && documentMutated(records)) this.#readJSON();
    });
    this.#mutation.observe(this, { childList: true, subtree: true, characterData: true });
    if (!this.#propertySet) this.#readJSON();
    this.#schedule();
  }
  disconnectedCallback() {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#mutation?.disconnect();
    this.#mutation = null;
    this.#events?.abort();
    this.#events = null;
    this.#clearInspection();
    this.#dispose();
  }
  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
    if (!this.isConnected || oldValue === newValue) return;
    if (name === 'refreshing') this.#syncRefreshing();
    else if (name === 'loading' || name === 'error') this.#schedule();
    else this.refresh();
  }
  #dispose() {
    this.#runtime?.dispose();
    this.#runtime = null;
    this.#renderedCompiled = null;
    this.#input?.dispose();
    this.#input = null;
  }
  #syncRefreshing() {
    const state = this.dataset.state;
    const active = this.refreshing && state === 'ready';
    const viewport = this.#el('.viewport');
    viewport.toggleAttribute('data-refreshing', active);
    viewport.setAttribute('aria-busy', String(state === 'loading' || active));
  }
  #status(state: string, message: string | null) {
    this.dataset.state = state;
    this.#el('.status').hidden = message === null;
    this.#el('.status').textContent = message;
    this.#el('.status').className = `status ${state}`;
    this.#syncRefreshing();
    this.#notifyControls();
  }
  #render() {
    const compiled = this.#compiled,
      view = this.#view;
    const title = compiled?.document.title ?? '',
      description = compiled?.document.description ?? '';
    this.#el('header').hidden = this.#ui.header === false || (!title && !description);
    this.#el('h2').textContent = title;
    this.#el('.description').textContent = description;
    this.#el('.description').hidden = !description;
    renderToolbar(this.#root, this.#options, hierarchyControls);
    this.#el('.viewport').style.setProperty(
      '--scope-chart-content-height',
      `${(view?.rowCount ?? 0) * (view?.rowHeight ?? 24) + 64}px`
    );
    const message = this.error ?? this.#error;
    const blocked = this.loading || message !== null || !compiled || !view?.items.length;
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>('.toolbar button'))
      button.disabled = blocked;
    this.#el<HTMLInputElement>('.search-input').disabled =
      blocked || view?.document.options?.interactive === false;
    this.#syncSearchUI();
    this.#table();
    if (blocked) {
      const saved = this.loading && compiled && message === null ? this.viewState : null;
      if (saved) this.#stateTransaction = true;
      this.#clearInspection();
      this.#dispose();
      if (saved) this.#applyState(saved);
      this.#stateTransaction = false;
      this.#el('.tree-scroll').hidden = true;
      this.#el('.summary').hidden = true;
      const state =
        message !== null ? 'error' : this.loading ? 'loading' : compiled ? 'empty' : 'idle';
      this.#status(
        state,
        message !== null
          ? message
          : this.loading
            ? ABSENCE_LOADING
            : compiled
              ? ABSENCE_EMPTY
              : `Provide a ${this.kind} document.`
      );
      this.#stateChanged(this.#stateReason);
      if (message !== null) this.#emit('scope-error', { message });
      return;
    }
    if (!this.#runtime) {
      const canvas = this.#el('.canvas');
      this.#input = new ViewportController(canvas, this.#viewport, {
        rect: () => this.scene?.rect,
        minimap: () => this.scene?.minimap,
        onDisclosureClick: (x, y) => {
          const scene = this.scene;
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
                this.toggleNode(id);
                return true;
              }
            }
          }
          return false;
        },
        onDoubleClick: (x, y) => {
          const scene = this.scene;
          if (!scene) return false;
          const hit = new SceneHitIndex(scene).hit({ x, y });
          const id = hit?.sources[0]?.id;
          if (!id) return false;
          this.zoomToNode(id);
          return true;
        },
        enabled: () => this.#view?.document.options?.interactive !== false,
        onChange: () => this.#changedViewport()
      });
      this.#runtime = new ChartRuntime<Source>(canvas, this.#el('.decoration'), {
        layout: (width, height, measure) => {
          const current = this.#view!;
          this.#viewport.configure({
            contentHeight: current.rowCount * current.rowHeight,
            visibleHeight: hierarchyViewportHeight(height, this.#ui.axes ?? 'full')
          });
          if (this.#pendingViewport) {
            this.#viewport.set(this.#pendingViewport);
            this.#pendingViewport = null;
          }
          const scene = layoutHierarchy(
            current,
            width,
            height,
            measure,
            this.viewport,
            this.#ui.axes ?? 'full'
          );
          this.#renderedCompiled = this.#compiled;
          return scene;
        },
        onNavigate: (target) => this.#reveal(target),
        inputConsumed: () => this.#input?.consumed ?? false,
        onInspect: (_value, position) => this.#showInspection(position, true),
        onError: (error) => {
          this.#error = error instanceof Error ? error.message : 'Chart rendering failed.';
          this.#schedule();
        },
        onRender: () => this.#rendered()
      });
      this.#runtime.linkedHighlight = this.#linkedHighlight;
    } else if (this.#pendingPin !== undefined) this.#runtime.paint();
    else this.#runtime.refresh();
  }
  #rendered() {
    const scene = this.scene,
      view = this.#view,
      compiled = this.#renderedCompiled;
    if (!scene || !view || !compiled) return;
    if (this.#pendingPin !== undefined) {
      this.#runtime!.session.restorePin(scene.interactive === false ? null : this.#pendingPin);
      this.#pendingPin = undefined;
      this.#runtime!.focus(this.#runtime!.session.active);
    }
    const rail = this.#el('.tree-scroll');
    rail.hidden =
      scene.interactive === false || view.rowCount * view.rowHeight <= scene.rect!.height;
    this.#el('.tree-scroll>div').style.height = `${view.rowCount * view.rowHeight}px`;
    if (Math.abs(rail.scrollTop - this.viewport.scrollOffset) > 0.5)
      rail.scrollTop = this.viewport.scrollOffset;
    for (const selector of ['.inspect', '.zoom-in', '.zoom-out', '.reset'])
      this.#el<HTMLButtonElement>(selector).disabled = scene.interactive === false;
    this.#el<HTMLInputElement>('.search-input').disabled = scene.interactive === false;
    this.#syncSearchUI();
    this.#el<HTMLButtonElement>('.data').disabled = this.#ui.dataTable === false;
    const summary = this.#el('.summary');
    summary.hidden = this.#ui.summary === false;
    const coverage =
      this.kind === 'trace'
        ? ((compiled.document as EntityDocument & { coverage?: string }).coverage ?? 'unknown')
        : null;
    summary.textContent = `${formatInteger(BigInt(compiled.hierarchy.sources.length), compiled.document.options?.locale)} nodes${coverage ? ` · ${coverage} trace coverage` : ''}${view.issues.length ? ` · ${view.issues.length} relationship warning${view.issues.length === 1 ? '' : 's'}` : ''}`;
    this.#status('ready', null);
    if (compiled !== this.#compiled || !this.isConnected) return;
    this.#showInspection(null, false, this.#stateReason);
    if (compiled !== this.#compiled || !this.isConnected) return;
    this.#stateChanged(this.#stateReason);
    this.#stateReason = 'reconcile';
    this.#emit('scope-ready', {
      visualization: this.kind,
      nodes: compiled.hierarchy.sources.length
    });
  }
  #reveal(target: ChartInteraction<Source>) {
    const item = this.#view?.byId.get(target.sources[0]?.id);
    if (!item) return;
    const before = this.viewport;
    this.#viewport.reveal(
      item.start,
      item.end,
      item.row * this.#view!.rowHeight,
      (item.row + 1) * this.#view!.rowHeight
    );
    const after = this.viewport;
    if (
      before.start !== after.start ||
      before.end !== after.end ||
      before.scrollOffset !== after.scrollOffset
    ) {
      this.#runtime?.paint();
      this.#emit('scope-viewport-change', { ...after });
      this.#stateChanged();
    }
  }
  #detail(
    reading: InspectionReading<Source>,
    compiled: Compiled | null
  ): HierarchyInspectionDetail<Source, Context> {
    const { target: active, pinned = false } = reading,
      project = this.inspectionContext;
    return withInspectionContext(
      {
        kind: this.kind,
        key: active?.key ?? null,
        pinned,
        sources: structuredClone([...(active?.sources ?? [])])
      },
      () => (compiled ? project(compiled, active) : null)
    );
  }
  #clearInspection() {
    this.#notifications.invalidate();
    this.#pendingPin = undefined;
    this.#runtime?.session.clearInspection();
    this.#runtime?.focus(null);
    this.#showInspection(null, false);
  }
  #showInspection(
    position: Position | null,
    emit: boolean,
    reason: ViewStateChangeDetail['reason'] = 'interaction'
  ) {
    const batch = this.#notifications.capture();
    const { target: active, pinned } = batch.state.inspect;
    const tooltip = this.#el('.tooltip');
    this.#el('.inspect').toggleAttribute('data-active', pinned);
    const id = active?.sources[0]?.id,
      children = id && this.#compiled?.hierarchy.children.get(id);
    this.#el<HTMLButtonElement>('.collapse').disabled =
      !children?.length || this.#view?.document.options?.interactive === false;
    this.#el('.collapse').textContent = id && this.#collapsed.has(id) ? 'Expand' : 'Collapse';
    if (children?.length)
      this.#el('.collapse').setAttribute('aria-expanded', String(!this.#collapsed.has(id!)));
    else this.#el('.collapse').removeAttribute('aria-expanded');
    this.#notifyControls();
    if (batch.current('inspect')) {
      if (!active) {
        hideInspection(tooltip);
        this.#el('.live').textContent = '';
      } else if ((pinned ? this.#ui.inspector : this.#ui.tooltip) === false) {
        hideInspection(tooltip);
        this.#el('.live').textContent = inspectionText(active);
      } else {
        dockInspection(tooltip, pinned);
        renderInspection(tooltip, active, pinned, () => {
          this.#clearInspection();
          this.#el('.canvas').focus({ preventScroll: true });
        });
        this.#placeTooltip(position);
        const reading = inspectionText(active);
        if (this.#el('.live').textContent !== reading) this.#el('.live').textContent = reading;
      }
    }
    if (!this.#stateTransaction) {
      for (const channel of ['inspect', 'select'] as const)
        batch.emit(
          channel,
          (value, snapshot) => this.#dispatch(`scope-${channel}`, this.#detail(value, snapshot)),
          { force: channel === 'inspect' && emit, before: () => this.#notifyControls() }
        );
    }
    this.#stateChanged(reason);
  }
  #placeTooltip(position: Position | null = null) {
    const active = this.#runtime?.session.active;
    if (!active || this.#el('.tooltip').hidden) return;
    const tooltip = this.#el('.tooltip');
    // Persistent details belong to this component's flow, never guessed free viewport space.
    if (this.#runtime?.session.pinned) return;
    const bounds = this.#el('.canvas').getBoundingClientRect();
    const anchor = position ?? this.#runtime?.anchor(active) ?? { x: bounds.width / 2, y: 24 };
    positionInspection(tooltip, { x: bounds.left + anchor.x, y: bounds.top + anchor.y });
  }
  #table() {
    const raw = this.#el('.raw'),
      sources = this.#compiled?.hierarchy.sources ?? [];
    if (this.#ui.dataTable === false) {
      raw.hidden = true;
      this.#el('.data').setAttribute('aria-expanded', 'false');
      this.#el('.data').textContent = 'View data';
    }
    const pages = Math.max(1, Math.ceil(sources.length / 50));
    this.#page = Math.max(0, Math.min(this.#page, pages - 1));
    this.#el('.pagination').hidden = raw.hidden || sources.length <= 50;
    raw.replaceChildren();
    if (raw.hidden || !this.#compiled) return;
    const fields = [
      'id',
      'parentId',
      'name',
      ...(this.kind === 'trace'
        ? ['startTimeNs', 'endTimeNs', 'service', 'status']
        : ['selfWeight', 'file', 'line']),
      'attributes'
    ];
    const table = node('table'),
      head = node('thead'),
      tr = node('tr');
    table.append(
      node(
        'caption',
        '',
        `${sources.length} supplied nodes. Original integer strings; absent fields shown as —.`
      )
    );
    for (const field of fields) {
      const th = node('th', '', field);
      th.scope = 'col';
      tr.append(th);
    }
    head.append(tr);
    table.append(head);
    const body = node('tbody');
    for (const source of sources.slice(this.#page * 50, (this.#page + 1) * 50)) {
      const tr = node('tr');
      for (const field of fields) {
        const value = (source as unknown as Record<string, unknown>)[field];
        const cell = node(
          'td',
          '',
          value === undefined
            ? ABSENCE_MISSING
            : value === null
              ? 'null'
              : typeof value === 'object'
                ? JSON.stringify(value)
                : String(value)
        );
        if (value === undefined) cell.setAttribute('aria-label', ABSENCE_ARIA_MISSING);
        else if (value === null) cell.setAttribute('aria-label', ABSENCE_ARIA_NULL);
        tr.append(cell);
      }
      body.append(tr);
    }
    table.append(body);
    raw.append(table);
    this.#el('.pagination span').textContent = `Page ${this.#page + 1} of ${pages}`;
    this.#el<HTMLButtonElement>('.previous').disabled = this.#page === 0;
    this.#el<HTMLButtonElement>('.next').disabled = this.#page === pages - 1;
  }
}
