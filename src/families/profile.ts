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
  entityColor,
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
export interface CompiledProfile {
  kind: 'profile';
  document: ProfileDocument;
  hierarchy: Hierarchy<ProfileFrame>;
  weights: ReadonlyMap<string, ProfileWeight>;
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
    ...documentHeader(input, { orientation: ['icicle', 'flame'] }),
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
export function compileProfile(input: unknown): CompiledProfile {
  const document = parseProfileDocument(input),
    tree = hierarchy(document.frames, 'frames'),
    weights = new Map<string, ProfileWeight>(),
    diff = document.frames.some((frame) => frame.baselineSelfWeight !== undefined);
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
    totalWeight,
    ...(diff ? { baselineTotalWeight } : {})
  };
}
/** Regression uses the diverging terracotta end, improvement the teal end; unchanged is neutral. */
function deltaColor(delta: bigint, baseline: bigint) {
  if (!delta) return 'var(--color-chart-semantic-unknown)';
  const change = baseline ? Math.abs(Number(delta) / Number(baseline)) : 1;
  const end =
    delta > 0n ? 'var(--color-chart-heatmap-div-low)' : 'var(--color-chart-heatmap-div-high)';
  return `color-mix(in srgb, ${end} ${Math.round(40 + 60 * Math.min(1, change * 2))}%, var(--color-chart-heatmap-div-mid))`;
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
    dim = !!highlighted?.size;
  let rowCount = 0;
  const items = visibleSources(compiled.hierarchy, collapsed).map((source) => {
    const weight = compiled.weights.get(source.id)!,
      row = compiled.hierarchy.depth.get(source.id)!,
      baseline = weight.baselineTotal ?? 0n,
      delta = weight.total - baseline,
      color = diff ? deltaColor(delta, baseline) : entityColor(source.name);
    rowCount = Math.max(rowCount, row + 1);
    const magnitude = delta < 0n ? -delta : delta,
      sign = delta > 0n ? '+' : delta < 0n ? MINUS_SIGN : '';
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
      ...(source.parentId && !compiled.hierarchy.byId.has(source.parentId)
        ? [{ label: 'Relationships', value: 'Missing parent', tone: 'warning' as const }]
        : [])
    ];
    return {
      id: source.id,
      start: ratio(weight.start, compiled.totalWeight),
      end: ratio(weight.end, compiled.totalWeight),
      row,
      color,
      ...(dim && !highlighted!.has(source.id) ? { dimmed: true } : {}),
      interaction: {
        key: `profile:${source.id}`,
        sources: [source],
        tooltip: {
          title: source.name,
          context: source.file
            ? `${source.file}${source.line ? `:${source.line}` : ''}`
            : undefined,
          color,
          previewRows: rows,
          rows
        }
      }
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
