import type {
  AxisMode,
  ChartInteraction,
  ChartScene,
  MeasureText,
  PlotRect,
  RenderModel,
  SceneAnnotation,
  SceneInteraction,
  SceneMark
} from '../../core/scene.js';
import type { ViewportState } from '../../core/viewport.js';
import { fitLabel, layoutAxisLabels } from '../../core/labels.js';
import { sparseTicks } from '../../core/axes.js';
import { compactFormat } from '../../data/compact-format.js';
import {
  entityLabelInset as tokenEntityLabelInset,
  entityLabelInsetY as tokenEntityLabelInsetY,
  entityLabelSize as tokenEntityLabelSize,
  entityOverflowInset as tokenEntityOverflowInset,
  labelSize as tokenLabelSize,
  reportAxisSpace as tokenReportAxisSpace,
  reportAxisTicks as tokenReportAxisTicks,
  reportInset as tokenReportInset
} from '../../theme/visual-tokens.js';
import { ratio, type Entity, type EntityDocument, type HierarchyIssue } from './model.js';

export interface HierarchySubSegment {
  readonly start: number;
  readonly end: number;
  readonly fill: string;
}

export interface HierarchyItem<Source extends Entity> {
  id: string;
  /** Primary display title for inline bar labels (avoids evaluating lazy tooltip getters). */
  title?: string;
  start: number;
  end: number;
  row: number;
  color: string;
  /** Crisp 1px saturated border paired with the theme-tinted surface fill. */
  borderColor?: string;
  /** Vivid `-line` swatch paint for waterfall service badges and overview highlights. */
  swatchColor?: string;
  interaction: ChartInteraction<Source>;
  /** Tree column (waterfall): indentation depth, label and child disclosure. */
  depth?: number;
  label?: string;
  parent?: boolean;
  /** Compact reading beside or inside the interval; accepts a lazy thunk for large traces. */
  note?: string | (() => string);
  /** Inline secondary reading inside wide bars/frames (e.g. `42.3%` or `+138%`). */
  inlineSuffix?: string;
  /** Active execution or phase sub-intervals painted inside `[start, end]`. */
  subSegments?: readonly HierarchySubSegment[];
  /** 2px critical-path accent paint along the top edge. */
  accent?: string;
  /** Point events as domain fractions. */
  events?: readonly { at: number; fill: string; stroke: string }[];
  /** Shared symbol identity for cross-stack peer highlighting on hover/pin. */
  symbolKey?: string;
  /** Error status flag for minimap ticks and sub-pixel coalescing priority. */
  error?: boolean;
  /** Outside an active search match; painted subdued. */
  dimmed?: boolean;
}

class LazyChartInteraction<Source> implements ChartInteraction<Source> {
  #build: () => ChartInteraction<Source>['tooltip'];
  #cached: ChartInteraction<Source>['tooltip'] | undefined;
  readonly key: string;
  readonly sources: readonly Source[];
  readonly href?: string;
  constructor(
    key: string,
    sources: readonly Source[],
    buildTooltip: () => ChartInteraction<Source>['tooltip'],
    href?: string
  ) {
    this.key = key;
    this.sources = sources;
    this.#build = buildTooltip;
    if (href !== undefined) this.href = href;
  }
  get tooltip(): ChartInteraction<Source>['tooltip'] {
    if (this.#cached === undefined) this.#cached = this.#build();
    return this.#cached;
  }
}

class LazySceneInteraction<Source> implements SceneInteraction<Source> {
  #base: ChartInteraction<Source>;
  readonly key: string;
  readonly sources: readonly Source[];
  readonly href?: string;
  anchor: SceneInteraction<Source>['anchor'];
  points: SceneInteraction<Source>['points'];
  hitRect?: PlotRect;
  interval?: SceneInteraction<Source>['interval'];
  disclosureRect?: PlotRect;
  peerKeys?: readonly string[];
  constructor(
    base: ChartInteraction<Source>,
    extra: Omit<SceneInteraction<Source>, keyof ChartInteraction<Source>>
  ) {
    this.#base = base;
    this.key = base.key;
    this.sources = base.sources;
    if (base.href !== undefined) this.href = base.href;
    this.anchor = extra.anchor;
    this.points = extra.points;
    if (extra.hitRect !== undefined) this.hitRect = extra.hitRect;
    if (extra.interval !== undefined) this.interval = extra.interval;
    if (extra.disclosureRect !== undefined) this.disclosureRect = extra.disclosureRect;
    if (extra.peerKeys !== undefined) this.peerKeys = extra.peerKeys;
  }
  get tooltip(): ChartInteraction<Source>['tooltip'] {
    return this.#base.tooltip;
  }
}

export function lazyInteraction<Source>(
  key: string,
  sources: readonly Source[],
  buildTooltip: () => ChartInteraction<Source>['tooltip']
): ChartInteraction<Source> {
  return new LazyChartInteraction(key, sources, buildTooltip);
}

function projectInteraction<Source>(
  base: ChartInteraction<Source>,
  extra: Omit<SceneInteraction<Source>, keyof ChartInteraction<Source>>
): SceneInteraction<Source> {
  return new LazySceneInteraction(base, extra);
}

/** Row intervals are nonoverlapping; query only viewport rows and intersecting intervals. */
export class RowIntervalIndex<Source extends Entity> {
  private rows = new Map<number, HierarchyItem<Source>[]>();
  private rowNumbers: number[];
  constructor(items: readonly HierarchyItem<Source>[]) {
    for (const item of items) {
      if (
        ![item.start, item.end].every(Number.isFinite) ||
        item.start > item.end ||
        !Number.isSafeInteger(item.row) ||
        item.row < 0
      )
        throw new RangeError('Invalid row interval.');
      let row = this.rows.get(item.row);
      if (!row) {
        row = [];
        this.rows.set(item.row, row);
      }
      row.push(item);
    }
    for (const row of this.rows.values()) {
      row.sort((a, b) => a.start - b.start || a.end - b.end);
      for (let i = 1; i < row.length; i++)
        if (row[i].start < row[i - 1].end) throw new RangeError('Row intervals must not overlap.');
    }
    this.rowNumbers = [...this.rows.keys()].sort((a, b) => a - b);
  }
  query(start: number, end: number, firstRow: number, lastRow: number) {
    if (
      ![start, end, firstRow, lastRow].every(Number.isFinite) ||
      start > end ||
      !Number.isInteger(firstRow) ||
      !Number.isInteger(lastRow)
    )
      throw new RangeError('Invalid interval query.');
    const result: HierarchyItem<Source>[] = [];
    let first = 0,
      limit = this.rowNumbers.length;
    while (first < limit) {
      const mid = (first + limit) >>> 1;
      if (this.rowNumbers[mid] < firstRow) first = mid + 1;
      else limit = mid;
    }
    for (let i = first; i < this.rowNumbers.length && this.rowNumbers[i] <= lastRow; i++) {
      const row = this.rows.get(this.rowNumbers[i])!;
      let left = 0,
        right = row.length;
      while (left < right) {
        const mid = (left + right) >>> 1;
        if (row[mid].end < start) left = mid + 1;
        else right = mid;
      }
      for (let j = left; j < row.length && row[j].start <= end; j++) result.push(row[j]);
    }
    return result;
  }
}

const MINIMAP_BINS = 64;

export interface HierarchyMinimapSummary {
  readonly bins: Float32Array;
  readonly errors: Uint8Array;
}

function buildMinimapSummary<Source extends Entity>(
  items: readonly HierarchyItem<Source>[],
  rowCount: number
): HierarchyMinimapSummary {
  const bins = new Float32Array(MINIMAP_BINS);
  const errors = new Uint8Array(MINIMAP_BINS);
  if (!items.length) return { bins, errors };
  const diff = new Float64Array(MINIMAP_BINS + 1);
  for (const item of items) {
    const b0 = Math.max(0, Math.min(MINIMAP_BINS - 1, Math.floor(item.start * MINIMAP_BINS)));
    const b1 = Math.max(
      b0,
      Math.min(MINIMAP_BINS - 1, Math.floor(Math.max(item.start, item.end - 1e-12) * MINIMAP_BINS))
    );
    diff[b0] += 1;
    diff[b1 + 1] -= 1;
    if (item.error) {
      for (let b = b0; b <= b1; b++) errors[b] = 1;
    }
  }
  let running = 0,
    peak = 0;
  for (let b = 0; b < MINIMAP_BINS; b++) {
    running += diff[b];
    bins[b] = running;
    if (running > peak) peak = running;
  }
  const denom = peak || Math.max(1, rowCount);
  for (let b = 0; b < MINIMAP_BINS; b++) bins[b] = Math.min(1, bins[b] / denom);
  return { bins, errors };
}

export interface HierarchyMarker {
  readonly at: number;
  readonly timeNs: string;
  readonly label: string;
  readonly color: string;
  readonly description?: string;
}

export interface HierarchyView<Source extends Entity> {
  kind: 'trace' | 'profile';
  document: EntityDocument;
  items: readonly HierarchyItem<Source>[];
  byId: ReadonlyMap<string, HierarchyItem<Source>>;
  collapsed: ReadonlySet<string>;
  rowCount: number;
  rowHeight: number;
  index: RowIntervalIndex<Source>;
  navigation: RenderModel<Source>;
  issues: readonly HierarchyIssue[];
  domainSize: bigint;
  formatValue(value: bigint, resolution: bigint): string;
  axisTitle: string;
  /** One row per source with a tree column when wide enough (trace waterfall). */
  tree?: boolean;
  /** Roots at the bottom with stacks growing upward. */
  flame?: boolean;
  /** Overview strip policy: `'auto'` shows when horizontally zoomed in. */
  minimapMode?: 'auto' | boolean;
  /** Precomputed 64-bin overview silhouette and error ticks. */
  minimapSummary?: HierarchyMinimapSummary;
  /** Vertical reference markers projected across the timeline. */
  markers?: readonly HierarchyMarker[];
  /** Optional O(1) search highlight projection applied without rebuilding `RowIntervalIndex`. */
  highlighted?: ReadonlySet<string> | null;
}

export function createView<Source extends Entity>(
  input: Omit<
    HierarchyView<Source>,
    'index' | 'byId' | 'navigation' | 'rowHeight' | 'minimapSummary'
  >
): HierarchyView<Source> {
  const interactions = input.items.map((item) => item.interaction);
  const interactionByKey = new Map<string, ChartInteraction<Source>>();
  const byId = new Map<string, HierarchyItem<Source>>();
  for (const item of input.items) {
    byId.set(item.id, item);
    interactionByKey.set(item.interaction.key, item.interaction);
  }
  return {
    ...input,
    collapsed: new Set(input.collapsed),
    rowHeight: input.document.options?.rowHeight ?? 24,
    index: new RowIntervalIndex(input.items),
    byId,
    minimapSummary: buildMinimapSummary(input.items, input.rowCount),
    navigation: {
      interactions,
      interactionByKey,
      ariaLabel:
        input.document.title ?? (input.kind === 'trace' ? 'Trace timeline' : 'Profile flame graph')
    }
  };
}

/** O(1) search highlight projection reusing the compiled `RowIntervalIndex` and navigation model. */
export function withHierarchyHighlight<Source extends Entity>(
  view: HierarchyView<Source>,
  highlighted: ReadonlySet<string> | null | undefined
): HierarchyView<Source> {
  const active = highlighted?.size ? highlighted : null;
  if ((view.highlighted ?? null) === active) return view;
  return { ...view, highlighted: active };
}

const HIERARCHY_PADDING = Object.freeze({ top: 24, bottom: 40, left: 12, right: 12 });
const MINIMAP_BAR_HEIGHT = 16;
const MINIMAP_GAP = 6;

export function hierarchyViewportHeight(height: number, axes: AxisMode = 'full') {
  return Math.max(
    1,
    height -
      (axes === 'full'
        ? HIERARCHY_PADDING.top + HIERARCHY_PADDING.bottom
        : tokenReportInset + (axes === 'none' ? tokenReportInset : tokenReportAxisSpace))
  );
}

/** Shared virtualization, sub-pixel LOD coalescing and label layout produce ordinary Canvas/SVG primitives. */
export function layoutHierarchy<Source extends Entity>(
  view: HierarchyView<Source>,
  width: number,
  height: number,
  measure: MeasureText,
  viewport: ViewportState = { start: 0, end: 1, scrollOffset: 0 },
  axes: AxisMode = 'full',
  fitRows = false
): ChartScene<Source> {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    ![viewport.start, viewport.end, viewport.scrollOffset].every(Number.isFinite) ||
    viewport.start < 0 ||
    viewport.end > 1 ||
    viewport.start >= viewport.end ||
    viewport.scrollOffset < 0
  )
    throw new RangeError('Invalid scene size or viewport.');

  const gutter =
    view.tree && width >= 360 && axes !== 'none' ? Math.min(240, Math.round(width * 0.32)) : 0;
  const left0 = HIERARCHY_PADDING.left;
  const span = viewport.end - viewport.start;
  const minimapPolicy = view.minimapMode ?? 'auto';
  const showMinimap =
    axes !== 'none' &&
    height >= 160 &&
    view.items.length > 0 &&
    (minimapPolicy === true || (minimapPolicy === 'auto' && span < 0.999));

  const topY = axes === 'full' ? HIERARCHY_PADDING.top : tokenReportInset;
  const minimapOffset = showMinimap ? MINIMAP_BAR_HEIGHT + MINIMAP_GAP : 0;
  const markerHeader = axes !== 'none' && view.markers?.length && height >= 140 ? 18 : 0;
  const baseHeight = hierarchyViewportHeight(height, axes);
  const rect: PlotRect = {
    x: left0 + gutter,
    y: topY + minimapOffset,
    width: Math.max(1, width - left0 - HIERARCHY_PADDING.right - gutter),
    height: Math.max(1, baseHeight - minimapOffset)
  };
  const rowOriginY = rect.y + markerHeader;
  const rowsHeight = Math.max(1, rect.height - markerHeader);
  const minimapRect: PlotRect | undefined = showMinimap
    ? { x: rect.x, y: topY, width: rect.width, height: MINIMAP_BAR_HEIGHT }
    : undefined;

  // Never squash waterfall rows (`view.tree`) below readable row height when unmounted/static.
  const effectiveFitRows = fitRows && !view.tree;
  const rowHeight = effectiveFitRows
    ? Math.min(view.rowHeight, rowsHeight / Math.max(1, view.rowCount))
    : view.rowHeight;
  const markHeight = effectiveFitRows ? Math.max(rowHeight * 0.5, rowHeight - 2) : rowHeight - 2;
  const baseSize = measure.fontSize ?? tokenLabelSize;
  const labelSize = (tokenEntityLabelSize * baseSize) / tokenLabelSize,
    labelInset = tokenEntityLabelInset;
  const measureLabel = (text: string) => measure(text) * (labelSize / baseSize);
  const x = (value: number) => rect.x + ((value - viewport.start) / span) * rect.width;

  const scene: ChartScene<Source> = {
    width,
    height,
    rect,
    clipRect: showMinimap
      ? {
          x: gutter ? left0 : rect.x,
          y: topY,
          width: rect.width + gutter,
          height: rect.height + minimapOffset
        }
      : gutter
        ? { ...rect, x: left0, width: rect.width + gutter }
        : rect,
    ...(minimapRect ? { minimap: minimapRect } : {}),
    marks: [],
    xTicks: [],
    yTicks: [],
    hitMode: 'item',
    interactions: [],
    interactionByKey: new Map(),
    navigation: view.navigation,
    interactive: view.document.options?.interactive ?? true,
    ariaLabel: view.navigation.ariaLabel,
    xTitle: axes === 'full' ? view.axisTitle : undefined,
    axisStyle: axes === 'minimal' ? 'minimal' : undefined,
    viewport: {
      contentHeight: view.rowCount * rowHeight,
      rowHeight,
      ...viewport
    }
  };

  // Compute X ticks upfront so vertical timeline gridlines paint cleanly behind span bars.
  if (axes !== 'none') {
    const tickCount = Math.max(
      1,
      Math.min(axes === 'minimal' ? tokenReportAxisTicks - 1 : 6, Math.floor(rect.width / 100))
    );
    const seenLabels = new Set<string>();
    const startInt = fractionInteger(viewport.start, view.domainSize),
      endInt = fractionInteger(viewport.end, view.domainSize),
      count = BigInt(tickCount),
      resolution = readableStep((endInt - startInt + count - 1n) / count);
    for (
      let value = ((startInt + resolution - 1n) / resolution) * resolution;
      value <= endInt;
      value += resolution
    ) {
      const position = x(ratio(value, view.domainSize));
      const label =
        axes === 'minimal' && view.kind === 'profile'
          ? compactFormat(value, view.document.options?.locale)
          : view.formatValue(value, resolution);
      if (
        position < rect.x - 1e-6 ||
        position > rect.x + rect.width + 1e-6 ||
        seenLabels.has(label)
      )
        continue;
      seenLabels.add(label);
      scene.xTicks.push({ position, label });
    }
    if (axes === 'minimal') {
      scene.xTicks = sparseTicks(scene.xTicks, tokenReportAxisTicks);
      if (view.kind === 'profile' && 'unit' in view.document && scene.xTicks.length)
        scene.xTicks[scene.xTicks.length - 1].label += ` ${view.document.unit}`;
    }
  }

  // Minimap overview strip (64-bucket density silhouette + error ticks + active viewport lens)
  if (minimapRect && view.minimapSummary) {
    const { bins, errors } = view.minimapSummary;
    scene.marks.push({
      kind: 'rect',
      x: minimapRect.x,
      y: minimapRect.y,
      width: minimapRect.width,
      height: minimapRect.height,
      fill: 'color-mix(in srgb, var(--color-text-primary) 4%, var(--color-surface))',
      stroke: 'var(--color-chart-grid)',
      strokeWidth: 1,
      radius: 3
    });
    const binW = minimapRect.width / MINIMAP_BINS;
    let densityPath = '';
    let errorPath = '';
    for (let b = 0; b < MINIMAP_BINS; b++) {
      const d = bins[b];
      const bx = minimapRect.x + b * binW;
      if (d > 0) {
        const bh = Math.max(2, Math.round(d * (minimapRect.height - 4)));
        const by = minimapRect.y + minimapRect.height - 2 - bh;
        const x0 = Math.round(bx * 10) / 10;
        const x1 = Math.round((bx + Math.max(1, binW - 0.5)) * 10) / 10;
        densityPath += `M${x0} ${by + bh}V${by}H${x1}V${by + bh}Z`;
      }
      if (errors[b]) {
        const ex = Math.round((bx + binW / 2) * 10) / 10;
        errorPath += `M${ex} ${minimapRect.y + 1}L${ex} ${minimapRect.y + minimapRect.height - 1}`;
      }
    }
    if (densityPath)
      scene.marks.push({
        kind: 'path',
        d: densityPath,
        fill: 'color-mix(in srgb, var(--color-chart-series-1) 36%, var(--color-surface))',
        stroke: 'none'
      });
    if (errorPath)
      scene.marks.push({
        kind: 'path',
        d: errorPath,
        fill: 'none',
        stroke: 'var(--color-chart-semantic-error-line)',
        strokeWidth: 1.5
      });
    const lensX = minimapRect.x + viewport.start * minimapRect.width;
    const lensW = Math.max(
      4,
      Math.min(minimapRect.x + minimapRect.width - lensX, span * minimapRect.width)
    );
    if (lensX > minimapRect.x + 0.5)
      scene.marks.push({
        kind: 'rect',
        x: minimapRect.x,
        y: minimapRect.y,
        width: lensX - minimapRect.x,
        height: minimapRect.height,
        fill: 'color-mix(in srgb, var(--color-surface) 58%, transparent)'
      });
    if (lensX + lensW < minimapRect.x + minimapRect.width - 0.5)
      scene.marks.push({
        kind: 'rect',
        x: lensX + lensW,
        y: minimapRect.y,
        width: minimapRect.x + minimapRect.width - (lensX + lensW),
        height: minimapRect.height,
        fill: 'color-mix(in srgb, var(--color-surface) 58%, transparent)'
      });
    scene.marks.push({
      kind: 'rect',
      x: lensX,
      y: minimapRect.y,
      width: lensW,
      height: minimapRect.height,
      fill: 'color-mix(in srgb, var(--color-text-brand) 10%, transparent)',
      stroke: 'var(--color-text-brand)',
      strokeWidth: 1.5,
      radius: 2
    });
  }

  // Batched vertical timeline gridlines behind trace bars (single <path> mark, zero rect pollution)
  if (view.kind === 'trace' && scene.xTicks.length > 1 && view.domainSize > 0n) {
    let gridPath = '';
    for (const tick of scene.xTicks) {
      if (tick.position <= rect.x + 1 || tick.position >= rect.x + rect.width - 1) continue;
      const gx = Math.round(tick.position) + 0.5;
      gridPath += `M${gx} ${rect.y}L${gx} ${rect.y + rect.height}`;
    }
    if (gridPath)
      scene.marks.push({
        kind: 'path',
        d: gridPath,
        fill: 'none',
        stroke: 'var(--color-chart-grid)',
        strokeWidth: 1,
        opacity: 0.6
      });
  }

  const first = Math.floor(viewport.scrollOffset / rowHeight),
    last = Math.min(view.rowCount - 1, Math.ceil((viewport.scrollOffset + rowsHeight) / rowHeight));
  const textFits = markHeight >= labelSize + tokenEntityLabelInsetY * 2,
    paneEnd = rect.x + rect.width;

  const visibleItems = view.index.query(
    gutter ? 0 : viewport.start,
    gutter ? 1 : viewport.end,
    first,
    last
  );

  // Subtle alternating horizontal row tracks + tree divider + ancestor guides in waterfall mode
  if (gutter) {
    if (markerHeader > 0) {
      scene.marks.push({
        kind: 'path',
        d: `M${left0} ${rowOriginY - 1.5}L${paneEnd} ${rowOriginY - 1.5}`,
        fill: 'none',
        stroke: 'var(--color-chart-grid)',
        strokeWidth: 1,
        opacity: 0.75
      });
    }
    let zebraPath = '';
    for (let row = Math.max(0, first); row <= last; row++) {
      if (row % 2 === 1) {
        const ry = rowOriginY + row * rowHeight - viewport.scrollOffset;
        const y0 = Math.max(rowOriginY, ry);
        const y1 = Math.min(rect.y + rect.height, ry + markHeight);
        if (y1 > y0) zebraPath += `M${left0} ${y0}H${paneEnd}V${y1}H${left0}Z`;
      }
    }
    if (zebraPath)
      scene.marks.push({
        kind: 'path',
        d: zebraPath,
        fill: 'color-mix(in srgb, var(--color-text-primary) 2.4%, transparent)',
        stroke: 'none'
      });
    scene.marks.push({
      kind: 'rect',
      x: rect.x - 5,
      y: rect.y,
      width: 1,
      height: rect.height,
      fill: 'var(--color-chart-grid)'
    });
    let guidePath = '';
    for (const item of visibleItems) {
      const depth = item.depth ?? 0;
      if (depth <= 0) continue;
      const ry = rowOriginY + item.row * rowHeight - viewport.scrollOffset;
      const y0 = Math.max(rowOriginY, ry);
      const y1 = Math.min(rect.y + rect.height, ry + rowHeight);
      if (y1 <= y0) continue;
      for (let d = 1; d <= depth; d++) {
        const gx = left0 + Math.min((d - 1) * 10, gutter / 2) + 3.5;
        if (gx < rect.x - 14) guidePath += `M${gx} ${y0}L${gx} ${y1}`;
      }
    }
    if (guidePath)
      scene.marks.push({
        kind: 'path',
        d: guidePath,
        fill: 'none',
        stroke: 'var(--color-chart-grid)',
        strokeWidth: 1,
        opacity: 0.75
      });
  }

  const activeHighlight = view.highlighted;
  const isDimmed = (item: HierarchyItem<Source>) =>
    activeHighlight ? !activeHighlight.has(item.id) : !!item.dimmed;

  const peerGroups = new Map<string, string[]>();
  const registerPeer = (symbolKey: string | undefined, key: string) => {
    if (!symbolKey) return;
    let group = peerGroups.get(symbolKey);
    if (!group) {
      group = [];
      peerGroups.set(symbolKey, group);
    }
    if (group.length < 64) group.push(key);
  };

  // Emit a single normal item or a coalesced sub-pixel representative item.
  const emitItem = (
    item: HierarchyItem<Source>,
    rawLeft: number,
    rawRight: number,
    coalesced = false
  ) => {
    const y = view.flame
      ? rowOriginY + rowsHeight - (item.row + 1) * rowHeight + viewport.scrollOffset
      : rowOriginY + item.row * rowHeight - viewport.scrollOffset;
    const key = item.interaction.key;
    const dimmed = isDimmed(item);
    const push = (mark: SceneMark) =>
      scene.marks.push(dimmed ? ({ ...mark, opacity: 0.28 } as SceneMark) : mark);
    const middle = y + markHeight / 2;
    let disclosureRect: PlotRect | undefined;

    if (gutter) {
      scene.marks.push({
        kind: 'rect',
        key,
        x: left0,
        y,
        width: rect.x - 10 - left0,
        height: markHeight,
        fill: 'transparent'
      });
    }
    if (gutter && textFits) {
      const hasChildren = item.parent || view.collapsed.has(item.id);
      const prefix = view.collapsed.has(item.id) ? '▸ ' : item.parent ? '▾ ' : '';
      const indent = left0 + Math.min((item.depth ?? 0) * 10, gutter / 2);
      if (hasChildren) {
        disclosureRect = { x: Math.max(left0, indent - 2), y, width: 16, height: rowHeight };
      }
      if (item.swatchColor && rect.x - 16 - indent > 24) {
        push({
          kind: 'rect',
          x: rect.x - 13,
          y: Math.round(middle - 5),
          width: 4,
          height: 10,
          radius: 1.5,
          fill: item.swatchColor
        });
      }
      const maxLabelW = rect.x - (item.swatchColor ? 17 : 10) - indent;
      const label = fitLabel(
        prefix + (item.label ?? ''),
        maxLabelW,
        measureLabel,
        4 + prefix.length
      );
      if (label)
        push({
          kind: 'text',
          x: indent,
          y: middle,
          text: label,
          fontSize: labelSize,
          fill: 'var(--color-text-primary)'
        });
    }

    const fullWidth = rawRight - rawLeft;
    // Apply a 1px horizontal gap (0.5px each side) between sibling frames when >= 3.5px wide.
    const gap = !coalesced && !gutter && fullWidth >= 3.5 ? 0.5 : 0;
    const left = rawLeft + gap;
    const right = rawRight - gap;
    const barWidth = right - left;

    if (barWidth > 0) {
      registerPeer(item.symbolKey, key);
      const radius = !coalesced && barWidth >= 5 && markHeight >= 8 ? 2 : 0;
      const stroke = !coalesced && barWidth >= 2.5 ? item.borderColor : undefined;
      push({
        kind: 'rect',
        key,
        x: left,
        y,
        width: barWidth,
        height: markHeight,
        fill: item.color,
        ...(stroke ? { stroke, strokeWidth: 1 } : {}),
        ...(radius ? { radius } : {})
      });
      if (!coalesced && item.subSegments?.length && barWidth >= 8) {
        for (const seg of item.subSegments) {
          const sLeft = Math.max(left + 0.5, x(seg.start));
          const sRight = Math.min(right - 0.5, x(seg.end));
          if (sRight - sLeft >= 0.75) {
            push({
              kind: 'rect',
              x: sLeft,
              y: y + 1,
              width: sRight - sLeft,
              height: Math.max(1, markHeight - 2),
              fill: seg.fill
            });
          }
        }
      }
      if (item.accent && (!coalesced || barWidth >= 1)) {
        push({
          kind: 'rect',
          x: left,
          y,
          width: barWidth,
          height: 2,
          fill: item.accent
        });
      }
      if (!gutter && !coalesced && textFits) {
        const prefix = view.collapsed.has(item.id) ? '▸ ' : '';
        const baseTitle = item.title ?? item.interaction.tooltip.title ?? '';
        const availW = barWidth - labelInset * 2;
        let label = '';
        if (item.inlineSuffix && barWidth >= 92) {
          const withSuffix = `${prefix}${baseTitle} · ${item.inlineSuffix}`;
          if (measureLabel(withSuffix) <= availW) label = withSuffix;
        }
        if (!label) {
          label = fitLabel(prefix + baseTitle, availW, measureLabel, 4 + prefix.length);
        }
        const overflow =
          !label &&
          barWidth >= tokenEntityOverflowInset * 2 &&
          barWidth >= measureLabel('…') + tokenEntityOverflowInset * 2;
        if (label || overflow)
          push({
            kind: 'text',
            x: label ? left + labelInset : (left + right - measureLabel('…')) / 2,
            y: middle,
            text: label || '…',
            fontSize: labelSize,
            fill: 'var(--color-text-primary)',
            contrastAgainst: item.color,
            contrastInks: [
              'var(--color-text-primary)',
              'var(--color-chart-entity-label-dark)',
              'var(--color-chart-entity-label-light)'
            ]
          });
      }
    }

    if (gutter && item.note && textFits) {
      const noteText = typeof item.note === 'function' ? item.note() : item.note;
      const noteW = measureLabel(noteText);
      const end = x(item.end);
      if (end >= rect.x && end + 5 + noteW <= paneEnd) {
        push({
          kind: 'text',
          x: Math.max(rect.x + 4, end + 5),
          y: middle,
          text: noteText,
          fontSize: labelSize,
          fill: 'var(--color-text-secondary)'
        });
      } else if (rawLeft - 5 - noteW >= rect.x + 4 && rawRight > rawLeft) {
        push({
          kind: 'text',
          x: rawLeft - 5,
          y: middle,
          text: noteText,
          align: 'end',
          fontSize: labelSize,
          fill: 'var(--color-text-secondary)'
        });
      } else if (barWidth >= noteW + 14) {
        push({
          kind: 'text',
          x: right - 6,
          y: middle,
          text: noteText,
          align: 'end',
          fontSize: labelSize,
          fill: 'var(--color-text-primary)',
          contrastAgainst: item.color,
          contrastInks: [
            'var(--color-text-secondary)',
            'var(--color-text-primary)',
            'var(--color-chart-entity-label-dark)',
            'var(--color-chart-entity-label-light)'
          ]
        });
      }
    }

    if (!coalesced && item.events?.length) {
      for (const event of item.events) {
        const at = x(event.at);
        if (at >= rect.x && at <= paneEnd)
          push({
            kind: 'circle',
            x: at,
            y: middle,
            radius: 2.5,
            fill: event.fill,
            stroke: event.stroke
          });
      }
    }

    const hitLeft = rawLeft;
    const hitWidth = Math.max(coalesced ? 1 : 0, rawRight - rawLeft);
    const interaction = projectInteraction(item.interaction, {
      anchor: { x: (hitLeft + hitLeft + hitWidth) / 2, y: middle },
      points: [],
      ...(disclosureRect ? { disclosureRect } : {}),
      ...(gutter
        ? { hitRect: { x: left0, y, width: paneEnd - left0, height: rowHeight } }
        : hitWidth > 0
          ? { hitRect: { x: hitLeft, y, width: hitWidth, height: rowHeight } }
          : {}),
      ...(view.kind === 'trace'
        ? {
            interval: {
              x: hitLeft,
              y: Math.max(rect.y, y),
              width: Math.max(0, rawRight - rawLeft),
              height: Math.max(
                0,
                Math.min(rect.y + rect.height, y + markHeight) - Math.max(rect.y, y)
              ),
              startClipped: item.start < viewport.start,
              endClipped: item.end > viewport.end
            }
          }
        : {})
    });
    scene.interactions.push(interaction);
    scene.interactionByKey.set(key, interaction);
  };

  // Streaming O(1)-memory sub-pixel horizontal bucket coalescer for 10k–100k spans/frames.
  // Adapt bucket quantum up to 4.5 CSS px when >2,500 slivers are simultaneously visible so frame marks stay bounded.
  const lodQuantumPx =
    !gutter && visibleItems.length > 2500
      ? Math.min(4.5, Math.max(1.5, visibleItems.length / 1800))
      : 1;
  const subpixelThreshold = Math.max(0.85, lodQuantumPx);
  let bucketItem: HierarchyItem<Source> | null = null;
  let bucketRow = -1;
  let bucketCol = -1;
  let bucketLeft = 0;
  let bucketRight = 0;
  let bucketRank = -1;
  let bucketWidth = 0;

  const priorityOf = (item: HierarchyItem<Source>, w: number) =>
    (item.error ? 8 : 0) + (!isDimmed(item) ? 4 : 0) + (item.accent ? 2 : 0) + Math.min(1, w);

  const flushBucket = () => {
    if (!bucketItem) return;
    const clampedRight = Math.min(paneEnd, Math.max(bucketLeft + 0.85, bucketRight));
    const clampedLeft = Math.max(rect.x, Math.min(bucketLeft, clampedRight - 0.85));
    emitItem(bucketItem, clampedLeft, clampedRight, true);
    bucketItem = null;
    bucketRow = -1;
    bucketCol = -1;
  };

  for (const item of visibleItems) {
    const rawLeft = Math.max(rect.x, x(item.start)),
      rawRight = Math.min(paneEnd, x(item.end)),
      w = rawRight - rawLeft;
    if (!gutter && w > 0 && w < subpixelThreshold && !item.events?.length) {
      const col = Math.floor((rawLeft - rect.x) / lodQuantumPx);
      const rank = priorityOf(item, w);
      if (bucketItem && item.row === bucketRow && col === bucketCol) {
        if (rawRight > bucketRight) bucketRight = rawRight;
        if (rank > bucketRank || (rank === bucketRank && w > bucketWidth)) {
          bucketItem = item;
          bucketRank = rank;
          bucketWidth = w;
        }
        continue;
      }
      flushBucket();
      bucketItem = item;
      bucketRow = item.row;
      bucketCol = col;
      bucketLeft = rawLeft;
      bucketRight = rawRight;
      bucketRank = rank;
      bucketWidth = w;
      continue;
    }
    flushBucket();
    emitItem(item, rawLeft, rawRight, false);
  }
  flushBucket();

  // Attach visible same-symbol peer keys so hovering a flame frame outlines parallel call stacks.
  if (peerGroups.size) {
    for (const group of peerGroups.values()) {
      if (group.length < 2) continue;
      for (const key of group) {
        const target = scene.interactionByKey.get(key);
        if (target) target.peerKeys = group;
      }
    }
  }

  // Project trace reference markers onto collision-avoided vertical line annotations.
  if (view.markers?.length) {
    const annotations: SceneAnnotation[] = [];
    view.markers.forEach((marker, index) => {
      const mx = x(marker.at);
      if (mx < rect.x - 0.5 || mx > paneEnd + 0.5) return;
      const key = `annotation:marker:${index}`;
      annotations.push({
        key,
        x: Math.max(rect.x, Math.min(paneEnd, mx)),
        y: rect.y + 4,
        kind: 'line',
        time: index,
        label: marker.label,
        description: marker.description,
        color: marker.color
      });
      const interaction = lazyInteraction(key, [], () => ({
        title: marker.label || 'Marker',
        color: marker.color,
        rows: [
          { label: 'Timestamp (ns)', value: marker.timeNs, format: 'code' },
          ...(marker.description ? [{ label: 'Note', value: marker.description }] : [])
        ]
      }));
      const projected = projectInteraction(interaction, {
        anchor: { x: mx, y: rect.y + 8 },
        points: []
      });
      scene.interactions.push(projected);
      scene.interactionByKey.set(key, projected);
    });
    if (annotations.length) {
      annotations.sort((a, b) => a.x - b.x);
      scene.annotations = annotations;
    }
  }

  if (axes === 'none') return scene;
  return layoutAxisLabels(scene, measure);
}

/** Aligned 1/2/2.5/5 steps keep axes readable without approximating source integers. */
function readableStep(minimum: bigint) {
  let power = 1n;
  while (power * 10n <= minimum) power *= 10n;
  return [power, power * 2n, power >= 10n ? (power / 2n) * 5n : 0n, power * 5n, power * 10n].find(
    (step) => step > 0n && step >= minimum
  )!;
}

export interface EntityPaint {
  readonly slot: number;
  readonly fill: string;
  readonly activeFill: string;
  readonly stroke: string;
  readonly swatch: string;
}

export function entitySlot(name: string): number {
  let hash = 2166136261;
  for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return ((hash >>> 0) % 10) + 1;
}

/**
 * Theme-aware tinted surface fill + crisp 1px saturated border.
 * Keeps uniform high-contrast primary ink across Light and Dark modes without polarity flipping.
 */
export function entityPaint(name: string, fillMix = 24): EntityPaint {
  const slot = entitySlot(name);
  const base = `var(--color-chart-series-${slot})`;
  const line = `var(--color-chart-series-${slot}-line)`;
  return {
    slot,
    fill: `color-mix(in srgb, ${base} ${fillMix}%, var(--color-surface))`,
    activeFill: `color-mix(in srgb, ${base} ${Math.min(44, fillMix + 14)}%, var(--color-surface))`,
    stroke: `color-mix(in srgb, ${line} 58%, var(--color-surface))`,
    swatch: line
  };
}

export function entityColor(name: string): string {
  return entityPaint(name).fill;
}

function fractionInteger(fraction: number, total: bigint): bigint {
  if (fraction <= 0 || !total) return 0n;
  if (fraction >= 1) return total;
  const bytes = new DataView(new ArrayBuffer(8));
  bytes.setFloat64(0, fraction);
  const bits = bytes.getBigUint64(0),
    exponent = Number((bits >> 52n) & 2047n);
  const mantissa = (bits & ((1n << 52n) - 1n)) | (exponent ? 1n << 52n : 0n);
  const shift = (exponent ? exponent - 1023 : -1022) - 52;
  const denominator = 1n << BigInt(-shift);
  return (mantissa * total + denominator / 2n) / denominator;
}

export function extractPackageKey(name: string, file?: string): string {
  if (file) {
    const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '');
    const slash = normalized.lastIndexOf('/');
    if (slash > 0) return normalized.slice(0, slash);
    const dot = normalized.lastIndexOf('.');
    return dot > 0 ? normalized.slice(0, dot) : normalized;
  }
  const rustSep = name.indexOf('::');
  if (rustSep > 0) {
    const second = name.indexOf('::', rustSep + 2);
    return second > 0 ? name.slice(0, second) : name.slice(0, rustSep);
  }
  const slash = name.lastIndexOf('/');
  if (slash > 0) return name.slice(0, slash);
  const dot = name.indexOf('.');
  if (dot > 0 && dot < name.length - 1) return name.slice(0, dot);
  return name;
}

export { searchHierarchy, searchHierarchyView, type HierarchySearch } from './search.js';
