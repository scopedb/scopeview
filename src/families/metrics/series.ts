import {
  type ChartColorStrategy,
  effectiveColorStrategy,
  resolveAutoSemanticFamily,
  type SemanticFamily,
  semanticFamily,
  semanticPaint,
  semanticSortRank
} from '../../theme/colors.js';
import { type ChartColumn, type ChartDataset, chartColumn, chartValue } from './dataset.js';
import {
  groupSeriesName,
  prepareAggregateValues,
  prepareAxisData,
  prepareDistributionData,
  prepareScatterData
} from './prepared.js';
import { type ChartMapping, fieldRef } from './spec.js';

/** Color identity includes derived column semantics, independently of document serialization. */
function colorField(dataset: ChartDataset, id: ChartColumn['id']) {
  const ref = fieldRef(dataset, id);
  return {
    name: ref.name,
    kind: chartColumn(dataset, id)!.kind,
    occurrence: ref.occurrence,
    data_type: ref.data_type
  };
}

// Token generation retains every interpolated slot, including its paired line role.
export const CHART_PALETTE = /* @__PURE__ */ Array.from(
  { length: 10 },
  (_, index) => `var(--color-chart-series-${index + 1})`
);

/** FNV-1a over UTF-8. Returns the natural palette slot for a source identity. */
function seriesSlot(identity: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(identity)) {
    hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return (hash >>> 0) % CHART_PALETTE.length;
}

/**
 * Assign categorical palette slots by FNV-1a identity hash while avoiding intra-chart
 * collisions. Uncontested identities keep their natural hash slot across charts; colliding
 * identities probe forward linearly to the next least-used slot in deterministic canonical
 * identity order, preserving row-order invariance and respecting explicit palette overrides.
 */
function assignConsistentSlots(
  sums: ReadonlyMap<string, number>,
  colorOverrides: ReadonlyMap<string, string> | undefined,
  identity: (name: string) => string,
  byId: (a: string, b: string) => number
): Map<string, number> {
  const n = CHART_PALETTE.length;
  const counts = Array<number>(n).fill(0);
  const slots = new Map<string, number>();
  const deferred: [string, number][] = [];
  const unoverridden: string[] = [];
  for (const name of sums.keys()) {
    const color = colorOverrides?.get(name);
    if (color === undefined) unoverridden.push(name);
    else {
      const slot = CHART_PALETTE.indexOf(
        color.endsWith('-line)') ? `${color.slice(0, -6)})` : color
      );
      if (slot >= 0) counts[slot]++;
    }
  }
  for (const name of unoverridden.sort(byId)) {
    const home = seriesSlot(identity(name));
    if (counts[home]) deferred.push([name, home]);
    else {
      counts[home] = 1;
      slots.set(name, home);
    }
  }
  for (const [name, home] of deferred) {
    const min = Math.min(...counts);
    let slot = home;
    while (counts[slot] !== min) slot = (slot + 1) % n;
    counts[slot]++;
    slots.set(name, slot);
  }
  return slots;
}

export interface SeriesInfo {
  name: string;
  color: string;
  lineColor?: string;
  lineType?: 'solid' | 'dashed';
  sum: number;
  categories?: SeriesInfo[];
}

/** Derive line roles from assigned colors, never the current visible rank. */
function seriesPaint(color: string): Pick<SeriesInfo, 'color' | 'lineColor' | 'lineType'> {
  const index = (CHART_PALETTE as readonly string[]).indexOf(color);
  return {
    color,
    lineColor:
      color.startsWith('var(') && !color.endsWith('-line)') ? `${color.slice(0, -1)}-line)` : color,
    lineType: [4, 6, 7, 8, 9].includes(index) ? 'dashed' : 'solid'
  };
}

function unquoteGroupSeriesName(name: string): string {
  if (!name.startsWith('"')) return name;
  try {
    const parsed: unknown = JSON.parse(name);
    return typeof parsed === 'string' ? parsed : name;
  } catch {
    return name;
  }
}

function seriesSampleValues(
  sums: ReadonlyMap<string, number>,
  colorOverrides: ReadonlyMap<string, string> | undefined
): (string | null)[] {
  const samples: (string | null)[] = [];
  for (const name of sums.keys()) {
    if (colorOverrides?.has(name)) continue;
    samples.push(name === 'NULL' ? null : unquoteGroupSeriesName(name));
  }
  return samples;
}

function seriesInfoFromSums(
  sums: Map<string, number>,
  colorOverrides: ReadonlyMap<string, string> | undefined,
  identity: (name: string) => string,
  strategy: ChartColorStrategy,
  field: string | undefined,
  singleMetric: boolean,
  precomputedAutoFamily?: SemanticFamily | null,
  orderSemantic = false
): SeriesInfo[] {
  const autoFamily =
    strategy === 'auto'
      ? precomputedAutoFamily !== undefined
        ? precomputedAutoFamily
        : resolveAutoSemanticFamily(field, seriesSampleValues(sums, colorOverrides))
      : null;
  const mode =
    strategy === 'auto'
      ? autoFamily
        ? 'semantic'
        : !field && singleMetric
          ? 'theme'
          : 'consistent'
      : effectiveColorStrategy(strategy, field, singleMetric);
  const paintFamily = strategy === 'auto' ? autoFamily : semanticFamily(field);
  const byId = (a: string, b: string) =>
    identity(a) < identity(b) ? -1 : identity(a) > identity(b) ? 1 : 0;
  const slots =
    mode === 'ranked'
      ? new Map(
          [...sums]
            .sort(([a, av], [b, bv]) => bv - av || byId(a, b))
            .map(([name], index) => [name, index % CHART_PALETTE.length])
        )
      : mode === 'consistent'
        ? assignConsistentSlots(sums, colorOverrides, identity, byId)
        : undefined;
  const items = [...sums].map(([name, sum]) => ({
    name,
    sum,
    ...(colorOverrides?.has(name)
      ? seriesPaint(colorOverrides.get(name)!)
      : mode === 'semantic'
        ? semanticPaint(unquoteGroupSeriesName(name), paintFamily)
        : seriesPaint(CHART_PALETTE[mode === 'theme' ? 0 : slots!.get(name)!]))
  }));
  if (orderSemantic && mode === 'semantic') {
    const rankOf = (name: string) =>
      semanticSortRank(name === 'NULL' ? null : unquoteGroupSeriesName(name), paintFamily);
    items.sort((left, right) => rankOf(left.name) - rankOf(right.name));
  }
  return items;
}

/** The explicitly mapped category, including categorical axes with one measure. */
function chartColorField(dataset: ChartDataset, mapping: ChartMapping): ChartColumn | undefined {
  const id =
    mapping.kind === 'axis'
      ? (mapping.groupBy ??
        (mapping.y.length === 1 && chartColumn(dataset, mapping.x)?.kind === 'categorical'
          ? mapping.x
          : undefined))
      : mapping.kind === 'scatter'
        ? mapping.color
        : mapping.kind === 'distribution'
          ? mapping.category
          : undefined;
  return id ? chartColumn(dataset, id) : undefined;
}

function seriesContext(
  dataset: ChartDataset,
  mapping: ChartMapping,
  colorOverrides?: ReadonlyMap<string, string>,
  strategy: ChartColorStrategy = 'auto'
) {
  const dimension =
    mapping.kind === 'axis'
      ? mapping.groupBy
      : mapping.kind === 'scatter'
        ? mapping.color
        : mapping.kind === 'distribution'
          ? mapping.category
          : undefined;
  const identity = (name: string) =>
    dimension
      ? JSON.stringify(['dimension', colorField(dataset, dimension), name])
      : JSON.stringify([
          'metric',
          colorField(dataset, dataset.columns.find((column) => column.label === name)!.id)
        ]);
  const singleGroup = Boolean(dimension) && !(mapping.kind === 'axis' && mapping.y.length > 1);
  const fromSums = (sums: Map<string, number>) =>
    seriesInfoFromSums(
      sums,
      colorOverrides,
      identity,
      strategy,
      singleGroup ? chartColumn(dataset, dimension!)?.field.name : undefined,
      mapping.kind === 'axis'
        ? mapping.y.length === 1
        : mapping.kind === 'scatter' ||
            (mapping.kind === 'aggregate' && mapping.values.length === 1),
      undefined,
      singleGroup && mapping.kind === 'axis'
    );
  return { dimension, fromSums };
}

export function buildAxisSeriesInfo(
  dataset: ChartDataset,
  mapping: ChartMapping,
  colorOverrides?: ReadonlyMap<string, string>,
  strategy: ChartColorStrategy = 'auto'
): SeriesInfo[] {
  if (mapping.kind !== 'axis') throw new TypeError('Axis series require axis mappings.');
  const { dimension, fromSums } = seriesContext(dataset, mapping, colorOverrides, strategy);
  const prepared = prepareAxisData(dataset, mapping);
  const sums = new Map<string, number>();
  for (const row of prepared.rows) sums.set(row.series, (sums.get(row.series) ?? 0) + row.y);
  // A returned NULL is still a series and a source reading, even with no painted values.
  if (prepared.kind === 'temporal')
    for (const row of dataset.rows)
      for (const id of mapping.y) {
        const label = chartColumn(dataset, id)!.label;
        const name = dimension
          ? groupSeriesName(
              chartValue(row, chartColumn(dataset, dimension)!),
              mapping.y.length > 1 ? label : undefined
            )
          : label;
        if (!sums.has(name)) sums.set(name, 0);
      }
  const series = fromSums(sums);
  const category = !dimension ? chartColorField(dataset, mapping) : undefined;
  if (category) {
    const values = new Map<string, number>();
    for (const row of prepared.rows) {
      const name = groupSeriesName(row.x);
      values.set(name, (values.get(name) ?? 0) + row.y);
    }
    const metricOverride =
      series.length === 1 && colorOverrides?.has(series[0].name)
        ? colorOverrides.get(series[0].name)
        : undefined;
    let categoryOverrides: Map<string, string> | undefined;
    if (colorOverrides?.size) {
      for (const name of values.keys()) {
        if (colorOverrides.has(name) && !(metricOverride && name === series[0].name)) {
          if (!categoryOverrides) categoryOverrides = new Map();
          categoryOverrides.set(name, colorOverrides.get(name)!);
        }
      }
    }
    const sparseOverrides = () =>
      categoryOverrides
        ? [...categoryOverrides].map(([name, override]) => ({
            name,
            sum: values.get(name) ?? 0,
            ...seriesPaint(override)
          }))
        : undefined;
    if (metricOverride) {
      const categories = sparseOverrides();
      return categories ? series.map((item) => ({ ...item, categories })) : series;
    }
    const autoFamily =
      strategy === 'auto'
        ? resolveAutoSemanticFamily(
            category.field.name,
            seriesSampleValues(values, categoryOverrides)
          )
        : null;
    if (strategy !== 'auto' || autoFamily) {
      const categories = seriesInfoFromSums(
        values,
        categoryOverrides,
        (name) => JSON.stringify(['dimension', colorField(dataset, category.id), name]),
        strategy,
        category.field.name,
        false,
        autoFamily
      );
      return series.map((item) => ({ ...item, categories }));
    }
    if (categoryOverrides) {
      const categories = sparseOverrides();
      return series.map((item) => ({ ...item, categories }));
    }
  }
  return series;
}

export function buildSeriesInfo(
  dataset: ChartDataset,
  mapping: ChartMapping,
  colorOverrides?: ReadonlyMap<string, string>,
  strategy: ChartColorStrategy = 'auto',
  retainCategories = false
): SeriesInfo[] {
  if (mapping.kind === 'axis')
    return buildAxisSeriesInfo(dataset, mapping, colorOverrides, strategy);
  if (mapping.kind === 'heatmap' || mapping.kind === 'waterfall') {
    if (!dataset.rows.length) return [];
    const column = chartColumn(dataset, mapping.value)!;
    let sum = 0;
    for (const row of dataset.rows) {
      const value = chartValue(row, column);
      if (typeof value === 'number') sum += value;
    }
    return [
      {
        name: column.label,
        sum,
        ...seriesPaint(CHART_PALETTE[0])
      }
    ];
  }
  const { fromSums } = seriesContext(dataset, mapping, colorOverrides, strategy);
  if (mapping.kind === 'scatter') {
    const prepared = prepareScatterData(dataset, mapping);
    const sums = new Map<string, number>();
    for (const row of prepared) sums.set(row.series, (sums.get(row.series) ?? 0) + 1);
    return fromSums(sums);
  }
  if (mapping.kind === 'distribution') {
    if (retainCategories) {
      const c = chartColumn(dataset, mapping.category)!,
        v = chartColumn(dataset, mapping.value)!;
      const sums = new Map<string, number>();
      for (const row of dataset.rows) {
        const name = groupSeriesName(row.source[c.columnIndex]),
          value = chartValue(row, v);
        sums.set(name, (sums.get(name) ?? 0) + (typeof value === 'number' ? value : 0));
      }
      return fromSums(sums);
    }
    const sums = new Map(
      prepareDistributionData(dataset, mapping).map((row) => [row.category, row.value])
    );
    return fromSums(sums);
  }
  return fromSums(
    new Map(
      prepareAggregateValues(dataset, mapping).flatMap((item) =>
        item.value === null ? [] : [[item.label, item.value] as const]
      )
    )
  );
}

export interface SeriesArrangement {
  order?: readonly string[];
  limit?: { max: number; otherLabel?: string };
}

/**
 * Apply an explicit series order, then keep the `max` largest grouped series by absolute
 * total and fold the rest into a residual series pinned last. Kept series are recolored
 * among themselves so folding never leaves visible palette collisions.
 */
export function arrangeAxisSeries(
  dataset: ChartDataset,
  mapping: ChartMapping,
  series: SeriesInfo[],
  { order = [], limit }: SeriesArrangement,
  colorOverrides?: ReadonlyMap<string, string>,
  strategy: ChartColorStrategy = 'auto'
): { series: SeriesInfo[]; folded?: { names: ReadonlySet<string>; label: string } } {
  const ranks = new Map<string, number>();
  for (const name of order) if (!ranks.has(name)) ranks.set(name, ranks.size);
  const rank = (item: SeriesInfo) => ranks.get(item.name) ?? ranks.size;
  const arrange = (items: SeriesInfo[]) =>
    items
      .map((item, index) => ({ item, index }))
      .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
      .map(({ item }) => item);
  if (!limit || mapping.kind !== 'axis' || !mapping.groupBy || series.length <= limit.max)
    return { series: arrange(series) };
  const label = limit.otherLabel ?? 'Other';
  const magnitude = new Map<string, number>();
  for (const row of prepareAxisData(dataset, mapping).rows)
    magnitude.set(row.series, (magnitude.get(row.series) ?? 0) + Math.abs(row.y));
  const size = (item: SeriesInfo) => magnitude.get(item.name) ?? 0;
  const kept = new Set(
    series
      .filter((item) => item.name !== label)
      .sort((a, b) => rank(a) - rank(b) || size(b) - size(a))
      .slice(0, limit.max)
      .map((item) => item.name)
  );
  const sums = new Map<string, number>();
  let other = 0;
  for (const item of series)
    if (kept.has(item.name)) sums.set(item.name, item.sum);
    else other += item.sum;
  sums.set(label, other);
  const overrides = new Map(colorOverrides);
  if (!overrides.has(label)) overrides.set(label, 'var(--color-chart-semantic-unknown)');
  const recolored = seriesContext(dataset, mapping, overrides, strategy).fromSums(sums);
  const residual = recolored.find((item) => item.name === label)!;
  return {
    series: [...arrange(recolored.filter((item) => item !== residual)), residual],
    folded: { names: new Set(series.flatMap((s) => (kept.has(s.name) ? [] : [s.name]))), label }
  };
}
