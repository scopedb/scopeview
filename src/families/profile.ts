import {
  hierarchy,
  documentHeader,
  entity,
  list,
  object,
  integer,
  text,
  fail,
  visibleSources,
  ratio,
  formatInteger,
  type Entity,
  type EntityDocument,
  type EntityOptions,
  type Hierarchy
} from './hierarchy/model.js';
import {
  createView,
  layoutHierarchy,
  entityPaint,
  extractPackageKey,
  lazyInteraction,
  type HierarchyItem,
  type HierarchyView
} from './hierarchy/layout.js';
import { formatShareBigInt } from '../data/compact-format.js';
import { MINUS_SIGN, SHARE_DECIMALS } from '../data/number-format.js';
import type { ChartScene, InspectionRow, MeasureText } from '../core/scene.js';
import type { ViewportState } from '../core/viewport.js';

export interface ProfileFrame extends Entity {
  readonly selfWeight: string;
  /** Comparison self weight; any supplied value turns the view into a differential flame graph. */
  readonly baselineSelfWeight?: string;
  readonly file?: string;
  readonly line?: number;
}

export interface ProfileOptions extends EntityOptions {
  /** `icicle` (default) puts roots at the top; `flame` puts roots at the bottom. */
  orientation?: 'icicle' | 'flame';
  /** `input` (default) preserves supplied sibling order; `heavy` sorts siblings by descending total weight. */
  sort?: 'input' | 'heavy';
  /** Merge sibling frames under the same parent sharing `(name, file, line)`. */
  mergeSiblings?: boolean;
  /** Color strategy (`auto` uses `diff` when baseline weights exist, otherwise `package`). */
  colorBy?: 'auto' | 'package' | 'name' | 'self' | 'diff';
  /** Zoomed overview minimap strip (`'auto'` default, `true` always, `false` hidden). */
  minimap?: 'auto' | boolean;
}

export interface ProfileDocument extends EntityDocument {
  kind: 'profile';
  options?: ProfileOptions;
  unit: string;
  frames: ProfileFrame[];
}

export interface ProfileWeight {
  self: bigint;
  total: bigint;
  start: bigint;
  end: bigint;
  /** Present only for differential profiles. */
  baselineSelf?: bigint;
  baselineTotal?: bigint;
}

export interface ProfileSymbolStats {
  readonly name: string;
  readonly package: string;
  readonly occurrences: number;
  readonly selfWeight: bigint;
  /** Inclusive total across all stacks without double counting recursive nesting. */
  readonly totalWeight: bigint;
  readonly baselineSelfWeight?: bigint;
  readonly baselineTotalWeight?: bigint;
}

export interface CompiledProfile {
  kind: 'profile';
  document: ProfileDocument;
  hierarchy: Hierarchy<ProfileFrame>;
  weights: ReadonlyMap<string, ProfileWeight>;
  symbols: ReadonlyMap<string, ProfileSymbolStats>;
  totalWeight: bigint;
  /** Present when at least one frame supplies `baselineSelfWeight`. */
  baselineTotalWeight?: bigint;
}
export type ProfileView = HierarchyView<ProfileFrame>;

/** Weights are explicitly self weights, never ambiguous inclusive values. */
export function parseProfileDocument(value: unknown): ProfileDocument {
  const input = object(value, 'document', [
    'version',
    'kind',
    'title',
    'description',
    'options',
    'frames',
    'unit'
  ]);
  if (input.kind !== 'profile') fail('kind', 'Expected profile.');
  return {
    ...documentHeader(input, {
      orientation: ['icicle', 'flame'],
      sort: ['input', 'heavy'],
      mergeSiblings: [true, false],
      colorBy: ['auto', 'package', 'name', 'self', 'diff'],
      minimap: ['auto', true, false]
    }),
    kind: 'profile',
    unit: text(input.unit, 'unit', true),
    frames: list(input.frames, 'frames').map((value, i) => {
      const path = `frames[${i}]`,
        input = object(value, path);
      if (input.line !== undefined && (!Number.isSafeInteger(input.line) || Number(input.line) < 1))
        fail(`${path}.line`, 'Expected a positive line number.');
      return {
        ...entity(value, path, ['selfWeight', 'baselineSelfWeight', 'file', 'line']),
        selfWeight: integer(input.selfWeight, `${path}.selfWeight`),
        ...(input.baselineSelfWeight !== undefined
          ? { baselineSelfWeight: integer(input.baselineSelfWeight, `${path}.baselineSelfWeight`) }
          : {}),
        ...(input.file !== undefined ? { file: text(input.file, `${path}.file`) } : {}),
        ...(input.line !== undefined ? { line: Number(input.line) } : {})
      };
    })
  };
}

function mergeSiblingFrames(frames: readonly ProfileFrame[], diff: boolean): ProfileFrame[] {
  // Validate tree acyclicity and uniqueness first via `hierarchy` before merging siblings.
  const baseTree = hierarchy(frames, 'frames');
  const remap = new Map<string, string>();
  const merged = new Map<
    string,
    {
      frame: ProfileFrame;
      self: bigint;
      baseSelf: bigint;
      hasBase: boolean;
    }
  >();
  const groupKeys = new Map<string, string>();
  const orderedIds: string[] = [];

  for (const source of baseTree.order) {
    const hasValidParent = !!(source.parentId && baseTree.byId.has(source.parentId));
    const resolvedParent = hasValidParent
      ? (remap.get(source.parentId!) ?? source.parentId!)
      : source.parentId;
    const sig = hasValidParent
      ? `${resolvedParent}\0${source.name}\0${source.file ?? ''}\0${source.line ?? ''}`
      : `root:${resolvedParent ?? ''}\0${source.name}\0${source.file ?? ''}\0${source.line ?? ''}`;
    const existingId = groupKeys.get(sig);
    if (existingId) {
      remap.set(source.id, existingId);
      const target = merged.get(existingId)!;
      target.self += BigInt(source.selfWeight);
      if (diff && source.baselineSelfWeight !== undefined) {
        target.baseSelf += BigInt(source.baselineSelfWeight);
        target.hasBase = true;
      }
    } else {
      groupKeys.set(sig, source.id);
      remap.set(source.id, source.id);
      orderedIds.push(source.id);
      merged.set(source.id, {
        frame:
          resolvedParent !== source.parentId ? { ...source, parentId: resolvedParent } : source,
        self: BigInt(source.selfWeight),
        baseSelf: BigInt(source.baselineSelfWeight ?? 0),
        hasBase: source.baselineSelfWeight !== undefined
      });
    }
  }
  return orderedIds.map((id) => {
    const entry = merged.get(id)!;
    return {
      ...entry.frame,
      selfWeight: entry.self.toString(),
      ...(diff && entry.hasBase ? { baselineSelfWeight: entry.baseSelf.toString() } : {})
    };
  });
}

function computeSymbolStats(
  tree: Hierarchy<ProfileFrame>,
  weights: ReadonlyMap<string, ProfileWeight>,
  diff: boolean
): Map<string, ProfileSymbolStats> {
  const accum = new Map<
    string,
    {
      pkg: string;
      occurrences: number;
      self: bigint;
      total: bigint;
      baseSelf: bigint;
      baseTotal: bigint;
    }
  >();
  const activeDepth = new Map<string, number>();
  const stack: { source: ProfileFrame; exit: boolean }[] = [];
  for (let i = tree.roots.length - 1; i >= 0; i--) {
    stack.push({ source: tree.roots[i], exit: false });
  }
  while (stack.length) {
    const top = stack.pop()!;
    const name = top.source.name;
    if (top.exit) {
      const count = (activeDepth.get(name) ?? 1) - 1;
      if (count <= 0) activeDepth.delete(name);
      else activeDepth.set(name, count);
      continue;
    }
    const weight = weights.get(top.source.id)!;
    const depthCount = activeDepth.get(name) ?? 0;
    let entry = accum.get(name);
    if (!entry) {
      entry = {
        pkg: extractPackageKey(name, top.source.file),
        occurrences: 0,
        self: 0n,
        total: 0n,
        baseSelf: 0n,
        baseTotal: 0n
      };
      accum.set(name, entry);
    }
    entry.occurrences++;
    entry.self += weight.self;
    if (depthCount === 0) entry.total += weight.total;
    if (diff) {
      entry.baseSelf += weight.baselineSelf ?? 0n;
      if (depthCount === 0) entry.baseTotal += weight.baselineTotal ?? 0n;
    }
    activeDepth.set(name, depthCount + 1);
    stack.push({ source: top.source, exit: true });
    const children = tree.children.get(top.source.id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ source: children[i], exit: false });
    }
  }
  const result = new Map<string, ProfileSymbolStats>();
  for (const [name, entry] of accum) {
    result.set(name, {
      name,
      package: entry.pkg,
      occurrences: entry.occurrences,
      selfWeight: entry.self,
      totalWeight: entry.total,
      ...(diff
        ? {
            baselineSelfWeight: entry.baseSelf,
            baselineTotalWeight: entry.baseTotal
          }
        : {})
    });
  }
  return result;
}

export function compileProfile(input: unknown): CompiledProfile {
  const parsed = parseProfileDocument(input);
  const diff = parsed.frames.some((frame) => frame.baselineSelfWeight !== undefined);
  const frames = parsed.options?.mergeSiblings
    ? mergeSiblingFrames(parsed.frames, diff)
    : parsed.frames;
  const document: ProfileDocument = frames === parsed.frames ? parsed : { ...parsed, frames };
  let tree = hierarchy(document.frames, 'frames');
  const weights = new Map<string, ProfileWeight>();

  for (let i = tree.order.length - 1; i >= 0; i--) {
    const source = tree.order[i],
      children = tree.children.get(source.id) ?? [],
      self = BigInt(source.selfWeight);
    const total = children.reduce((sum, child) => sum + weights.get(child.id)!.total, self);
    const weight: ProfileWeight = { self, total, start: 0n, end: 0n };
    if (diff) {
      weight.baselineSelf = BigInt(source.baselineSelfWeight ?? 0);
      weight.baselineTotal = children.reduce(
        (sum, child) => sum + weights.get(child.id)!.baselineTotal!,
        weight.baselineSelf
      );
    }
    weights.set(source.id, weight);
  }

  // Optional Left-Heavy sibling ordering (`options.sort: 'heavy'`) packs hot call stacks left.
  if (document.options?.sort === 'heavy') {
    tree = hierarchy(document.frames, 'frames', (a, b) => {
      const wa = weights.get(a.id)!.total,
        wb = weights.get(b.id)!.total;
      return wb > wa ? 1 : wb < wa ? -1 : 0;
    });
  }

  let totalWeight = 0n,
    baselineTotalWeight = 0n;
  for (const root of tree.roots) {
    const weight = weights.get(root.id)!;
    baselineTotalWeight += weight.baselineTotal ?? 0n;
    weight.start = totalWeight;
    weight.end = totalWeight + weight.total;
    totalWeight = weight.end;
  }
  for (const source of tree.order) {
    const weight = weights.get(source.id)!;
    let left = weight.start + weight.self;
    for (const child of tree.children.get(source.id) ?? []) {
      const value = weights.get(child.id)!;
      value.start = left;
      value.end = left + value.total;
      left = value.end;
    }
  }
  return {
    kind: 'profile',
    document,
    hierarchy: tree,
    weights,
    symbols: computeSymbolStats(tree, weights, diff),
    totalWeight,
    ...(diff ? { baselineTotalWeight } : {})
  };
}

/**
 * Theme-tinted differential diverging palette: regressions use warm terracotta/rose,
 * improvements use emerald/teal, and unchanged frames stay quiet neutral slate.
 */
function deltaPaint(
  delta: bigint,
  baseline: bigint
): { fill: string; stroke: string; swatch: string } {
  if (!delta) {
    return {
      fill: 'color-mix(in srgb, var(--color-chart-semantic-unknown) 14%, var(--color-surface))',
      stroke:
        'color-mix(in srgb, var(--color-chart-semantic-unknown-line) 42%, var(--color-surface))',
      swatch: 'var(--color-chart-semantic-unknown-line)'
    };
  }
  const change = baseline ? Math.abs(Number(delta) / Number(baseline)) : 1;
  const mix = Math.round(16 + 28 * Math.min(1, Math.sqrt(change)));
  const end =
    delta > 0n ? 'var(--color-chart-heatmap-div-low)' : 'var(--color-chart-heatmap-div-high)';
  const line =
    delta > 0n
      ? 'var(--color-chart-semantic-error-line)'
      : 'var(--color-chart-semantic-success-line)';
  return {
    fill: `color-mix(in srgb, ${end} ${mix}%, var(--color-surface))`,
    stroke: `color-mix(in srgb, ${line} ${Math.min(82, mix + 30)}%, var(--color-surface))`,
    swatch: line
  };
}

function selfHotspotPaint(
  self: bigint,
  maxSelf: bigint
): { fill: string; stroke: string; swatch: string } {
  if (self <= 0n || maxSelf <= 0n) {
    return {
      fill: 'color-mix(in srgb, var(--color-text-primary) 6%, var(--color-surface))',
      stroke: 'color-mix(in srgb, var(--color-text-primary) 18%, var(--color-surface))',
      swatch: 'var(--color-chart-semantic-trace-line)'
    };
  }
  const t = Math.sqrt(Number(self) / Number(maxSelf));
  const mix = Math.round(16 + 26 * Math.min(1, t));
  const hue =
    t >= 0.65
      ? 'var(--color-chart-series-5)'
      : t >= 0.28
        ? 'var(--color-chart-semantic-warning)'
        : 'var(--color-chart-series-4)';
  const line =
    t >= 0.65
      ? 'var(--color-chart-series-5-line)'
      : t >= 0.28
        ? 'var(--color-chart-semantic-warning-line)'
        : 'var(--color-chart-series-4-line)';
  return {
    fill: `color-mix(in srgb, ${hue} ${mix}%, var(--color-surface))`,
    stroke: `color-mix(in srgb, ${line} 64%, var(--color-surface))`,
    swatch: line
  };
}

export function createProfileView(
  compiled: CompiledProfile,
  collapsed: ReadonlySet<string> = new Set(),
  highlighted?: ReadonlySet<string> | null
): ProfileView {
  const options = compiled.document.options,
    locale = options?.locale,
    unit = compiled.document.unit,
    diff = compiled.baselineTotalWeight !== undefined,
    mode = options?.colorBy ?? 'auto',
    effectiveColorBy = mode === 'auto' ? (diff ? 'diff' : 'package') : mode,
    dim = !!highlighted?.size;

  const sources = visibleSources(compiled.hierarchy, collapsed);
  let maxSelf = 0n;
  if (effectiveColorBy === 'self') {
    for (const source of sources) {
      const s = compiled.weights.get(source.id)!.self;
      if (s > maxSelf) maxSelf = s;
    }
  }

  let rowCount = 0;
  const items: HierarchyItem<ProfileFrame>[] = sources.map((source) => {
    const weight = compiled.weights.get(source.id)!,
      row = compiled.hierarchy.depth.get(source.id)!,
      baseline = weight.baselineTotal ?? 0n,
      delta = weight.total - baseline;
    rowCount = Math.max(rowCount, row + 1);

    let paint: { fill: string; stroke: string; swatch: string };
    if (effectiveColorBy === 'diff') {
      paint = deltaPaint(delta, baseline);
    } else if (effectiveColorBy === 'self') {
      paint = selfHotspotPaint(weight.self, maxSelf);
    } else if (effectiveColorBy === 'name') {
      paint = entityPaint(source.name, 24);
    } else {
      const pkg = extractPackageKey(source.name, source.file);
      const selfShare = weight.total > 0n ? Number(weight.self) / Number(weight.total) : 0;
      paint = entityPaint(pkg, Math.round(20 + 10 * selfShare));
    }

    const magnitude = delta < 0n ? -delta : delta,
      sign = delta > 0n ? '+' : delta < 0n ? MINUS_SIGN : '';

    let inlineSuffix: string | undefined;
    if (diff) {
      if (delta !== 0n) {
        inlineSuffix = baseline
          ? `${sign}${formatShareBigInt(magnitude, baseline, SHARE_DECIMALS, locale)}`
          : 'new';
      }
    } else if (compiled.totalWeight > 0n && weight.total * 100n >= compiled.totalWeight) {
      inlineSuffix = formatShareBigInt(weight.total, compiled.totalWeight, SHARE_DECIMALS, locale);
    }

    const interaction = lazyInteraction(`profile:${source.id}`, [source], () => {
      const symbol = compiled.symbols.get(source.name);
      const rows: InspectionRow[] = [
        {
          label: 'Self weight',
          format: 'number',
          value: `${formatInteger(weight.self, locale)} ${unit}`
        },
        {
          label: 'Total weight',
          format: 'number',
          value: `${formatInteger(weight.total, locale)} ${unit}`
        },
        {
          label: 'Share of supplied profile',
          format: 'number',
          value: formatShareBigInt(weight.total, compiled.totalWeight, SHARE_DECIMALS, locale)
        },
        ...(diff
          ? [
              {
                label: 'Baseline total',
                format: 'number' as const,
                value: `${formatInteger(baseline, locale)} ${unit}`
              },
              {
                label: 'Delta',
                format: 'number' as const,
                value: `${sign}${formatInteger(magnitude, locale)} ${unit}${baseline ? ` (${sign}${formatShareBigInt(magnitude, baseline, SHARE_DECIMALS, locale)})` : ''}`,
                ...(delta > 0n ? { tone: 'danger' as const } : {})
              }
            ]
          : []),
        ...(symbol && symbol.occurrences > 1
          ? [
              {
                label: 'All matching frames',
                format: 'number' as const,
                value: `${formatInteger(BigInt(symbol.occurrences), locale)} frames · ${formatShareBigInt(symbol.totalWeight, compiled.totalWeight, SHARE_DECIMALS, locale)} total (${formatShareBigInt(symbol.selfWeight, compiled.totalWeight, SHARE_DECIMALS, locale)} self)`
              }
            ]
          : []),
        ...(source.parentId && !compiled.hierarchy.byId.has(source.parentId)
          ? [{ label: 'Relationships', value: 'Missing parent', tone: 'warning' as const }]
          : [])
      ];
      return {
        title: source.name,
        context: source.file ? `${source.file}${source.line ? `:${source.line}` : ''}` : undefined,
        color: paint.swatch,
        previewRows: rows,
        rows
      };
    });

    return {
      id: source.id,
      title: source.name,
      start: ratio(weight.start, compiled.totalWeight),
      end: ratio(weight.end, compiled.totalWeight),
      row,
      color: paint.fill,
      borderColor: paint.stroke,
      swatchColor: paint.swatch,
      symbolKey: source.name,
      ...(inlineSuffix ? { inlineSuffix } : {}),
      ...(dim && !highlighted!.has(source.id) ? { dimmed: true } : {}),
      interaction
    };
  });

  return createView({
    kind: 'profile',
    document: compiled.document,
    items,
    collapsed: new Set(collapsed),
    rowCount,
    issues: compiled.hierarchy.issues,
    domainSize: compiled.totalWeight,
    formatValue: (value) => formatInteger(value, locale),
    axisTitle: `Cumulative weight (${unit})`,
    minimapMode: options?.minimap ?? 'auto',
    ...(options?.orientation === 'flame' ? { flame: true } : {})
  });
}

export function layoutProfile(
  view: ProfileView,
  width: number,
  height: number,
  measure: MeasureText,
  viewport?: ViewportState
): ChartScene<ProfileFrame> {
  return layoutHierarchy(view, width, height, measure, viewport);
}
