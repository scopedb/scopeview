import type { LinkedHighlight } from '../core/link-group.js';
import type { ChartInteraction, ChartScene, PlotRect } from '../core/scene.js';
import type { ViewportState } from '../core/viewport.js';
import type { TimeWindow } from '../data/time.js';
import type { HierarchySearch } from '../families/hierarchy/layout.js';
import type { CompiledChart } from '../families/metrics/document.js';

export interface ViewportDriver {
  readonly consumed: boolean;
  state(contentHeight: number, visibleHeight: number): ViewportState;
  set?(state: ViewportState): void;
  reveal(start: number, end: number, top: number, bottom: number): void;
  cancel(): void;
  dispose(): void;
}
export interface ViewportCallbacks {
  rect(): PlotRect | null | undefined;
  minimap?(): PlotRect | null | undefined;
  onDisclosureClick?(x: number, y: number): boolean;
  onDoubleClick?(x: number, y: number): boolean;
}
export type ViewportFactory = (
  canvas: HTMLElement,
  rect: (() => PlotRect | null | undefined) | ViewportCallbacks,
  enabled: () => boolean,
  changed: () => void
) => ViewportDriver;
/** Passive overlays painted by optional controllers; omitted fields keep their current value. */
export interface InteractionOverlay {
  range?: TimeWindow | null;
  linked?: LinkedHighlight | null;
}
export interface HierarchyControlHost {
  compiled(): unknown;
  getSearch(): HierarchySearch | null;
  applySearch(
    result: HierarchySearch | null,
    runner?: (compiled: unknown, query: string) => HierarchySearch
  ): HierarchySearch | null;
  collapsed(ids?: Iterable<string>): ReadonlySet<string>;
  toggleCollapse(id: string): ReadonlySet<string>;
  zoomToNode(id: string | null): ViewportState | null;
  viewport(state?: ViewportState): ViewportState;
}
export interface InteractionHost {
  select(enabled: boolean): void;
  viewport?(factory: ViewportFactory): () => void;
  cleanup(callback: () => void): void;
  /** Canvas views expose their plot, overlays and reading stream to optional controllers. */
  canvas?: HTMLElement;
  flush?(): void;
  scene?(): ChartScene<unknown> | null;
  /** Called after every reading change or render with the visible reading target. */
  watch?(listener: (target: ChartInteraction<unknown> | null) => void): () => void;
  paint?(overlay: InteractionOverlay): void;
  /** Hide the transient reading without changing a persistent selection. */
  quiet?(): void;
  /** Replace hidden series when names are supplied; always returns a copy of the current set. */
  hidden?(names?: Iterable<string>): ReadonlySet<string>;
  /** Metric views expose their current compiled snapshot for legend summaries. */
  chart?(): CompiledChart;
  /** Hierarchy views expose search, collapse, zoom-to-node and viewport controls. */
  hierarchy?: HierarchyControlHost;
}
/** Shared by the ESM view entries and the explicitly imported interaction module. */
export const interactionHosts = new WeakMap<object, InteractionHost>();
