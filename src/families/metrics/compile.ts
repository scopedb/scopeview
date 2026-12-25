import type { ResultRow } from '../../data/result.js';
import type { QuantityDisplay } from '../../data/semantics.js';
import { fail } from '../../data/validation.js';
import { buildChartDataset, type ChartDataset, chartColumn } from './dataset.js';
import { type AxisChartModel, compileAxisChartModel, type TimeSeriesSource } from './model.js';
import type { ChartDocument } from './parse.js';
import { axisPositionKey, type CategoricalAxisDatum, type TemporalAxisDatum } from './prepared.js';
import { arrangeAxisSeries, type buildSeriesInfo } from './series.js';
import { type AxisMapping, type ChartConfig, resolveChartSpec, resolveField } from './spec.js';
import type { ValidationResult } from './validation.js';

/** A residual datum keeps the exact summed reading and every original source row. */
export type FoldedAxisDatum = (TemporalAxisDatum | CategoricalAxisDatum) & {
  foldedSources?: readonly ResultRow[];
};

/** Sum folded series per position and metric into one residual series. */
function foldAxisModel(
  model: AxisChartModel,
  dataset: ChartDataset,
  mapping: AxisMapping,
  { names, label }: { names: ReadonlySet<string>; label: string }
): AxisChartModel {
  const group = chartColumn(dataset, mapping.groupBy!)!;
  const rows: FoldedAxisDatum[] = [];
  const residual = new Map<string, FoldedAxisDatum & { foldedSources: ResultRow[] }>();
  for (const row of model.rows as FoldedAxisDatum[]) {
    if (!names.has(row.series)) {
      rows.push(row);
      continue;
    }
    const key = `${axisPositionKey(row.x)}\u0000${row.metric}`;
    let item = residual.get(key);
    if (!item) {
      item = { ...row, id: `fold:${key}`, series: label, y: 0, foldedSources: [] };
      residual.set(key, item);
      rows.push(item);
    }
    item.y += row.y;
    item.foldedSources.push(row.source);
  }
  for (const item of residual.values()) {
    const index = dataset.columns.find((c) => c.label === item.metric)!.columnIndex;
    const raw = item.foldedSources.map((source) => source[index]!);
    const source = [...item.source];
    source[index] = raw.every((v) => /^[+-]?\d+$/.test(v))
      ? String(raw.reduce((sum, v) => sum + BigInt(v), 0n))
      : String(Number(raw.reduce((sum, v) => sum + Number(v), 0).toPrecision(15)));
    source[group.columnIndex] = label;
    item.source = source;
  }
  if (model.kind === 'categorical') return { ...model, rows: rows as CategoricalAxisDatum[] };
  return {
    ...model,
    rows: rows as TemporalAxisDatum[],
    samples: model.samples.map((sample) =>
      names.has(sample.series) ? { ...sample, series: label } : sample
    )
  };
}

/** Shared semantic checks and exact source snapshots, independent of supported chart types. */
export function compileMetric(
  document: ChartDocument,
  validate: (dataset: ChartDataset, config: ChartConfig) => ValidationResult,
  buildSeries: typeof buildSeriesInfo
) {
  const original = buildChartDataset(document.data);
  const displays = new Map<string, QuantityDisplay>();
  for (const display of document.options?.values ?? []) {
    const id = resolveField(original, display.field);
    if (!id || display.field.data_type !== 'number')
      fail('options.values', 'Display quantities must match numeric fields.');
    if (displays.has(id)) fail('options.values', 'A field can have only one display policy.');
    displays.set(id, display);
  }
  const dataset = displays.size
    ? {
        ...original,
        rows: original.rows.map((row) => ({
          ...row,
          values: row.values.map((value, index) => {
            const display = displays.get(original.columns[index].id);
            return display?.divisor !== undefined && typeof value === 'number'
              ? value / Number(display.divisor)
              : value;
          })
        }))
      }
    : original;
  const resolved = resolveChartSpec(dataset, document.spec);
  if (!resolved.config) fail('spec.encoding', resolved.error);
  const options = document.options;
  const config = { ...resolved.config, stack: options?.stack };
  const axisMapping = config.mapping.kind === 'axis' ? config.mapping : null;
  if (axisMapping?.y2 && options?.stack === 'percent')
    fail('options.stack', 'Percent stacks require a single value axis.');
  const numericRef = (ref: { data_type: string }, path: string) => {
    if (ref.data_type !== 'number') fail(path, 'Expected a numeric field.');
  };
  if ('bands' in document.spec.encoding)
    document.spec.encoding.bands?.forEach((band, i) => {
      numericRef(band.low, `spec.encoding.bands[${i}].low`);
      numericRef(band.high, `spec.encoding.bands[${i}].high`);
    });
  options?.compare?.forEach((item, i) => {
    const path = `options.compare[${i}]`;
    if (!axisMapping || axisMapping.groupBy)
      fail(path, 'Comparison baselines require an ungrouped axis chart.');
    const id = resolveField(dataset, item.field);
    if (!id || !axisMapping.y.includes(id)) fail(`${path}.field`, 'Expected a plotted measure.');
    numericRef(item.baseline, `${path}.baseline`);
  });
  const xId = config.mapping.kind === 'axis' ? config.mapping.x : null;
  if (
    document.options?.orientation === 'horizontal' &&
    (config.displayType !== 'bar' ||
      config.mapping.kind !== 'axis' ||
      config.mapping.y.length !== 1 ||
      config.mapping.groupBy ||
      dataset.columns.find((c) => c.id === xId)?.kind !== 'categorical')
  )
    fail(
      'options.orientation',
      'Horizontal frequency bars require one categorical axis and one measure.'
    );
  if (document.options?.midpoint !== undefined && document.options?.colorScale === 'sequential')
    fail('options.midpoint', 'Midpoint requires a diverging color scale.');
  const validation = validate(dataset, config);
  if (!validation.valid) fail('spec', validation.error ?? 'Invalid mapping.');
  let timeSource: TimeSeriesSource | undefined;
  if (document.semantics?.time) {
    const time = document.semantics.time,
      field = resolveField(dataset, time.field);
    if (
      config.mapping.kind !== 'axis' ||
      field !== config.mapping.x ||
      time.field.data_type !== 'timestamp'
    )
      fail('semantics.time.field', 'Time semantics must match the time axis.');
    timeSource = { ...time, field: field! };
    if (time.kind === 'buckets') {
      const column = dataset.columns.find((column) => column.id === field)!;
      for (const row of dataset.rows) {
        const value = row.values[column.columnIndex];
        const fraction = row.source[column.columnIndex]?.match(/\.(\d+)/)?.[1];
        if (fraction && /[1-9]/.test(fraction.slice(3)))
          fail('semantics.time', 'Bucket starts cannot contain sub-millisecond offsets.');
        if (value instanceof Date && Number(value) % time.intervalMs !== 0)
          fail('semantics.time', 'Bucket starts must align to the epoch interval.');
        if (
          value instanceof Date &&
          time.window &&
          (Number(value) + time.intervalMs <= time.window.start || Number(value) >= time.window.end)
        )
          fail('semantics.time', 'A bucket is outside the executed window.');
      }
      if (
        time.valueKind === 'count' &&
        config.mapping.y.some((id) =>
          dataset.rows.some((row) => {
            const c = dataset.columns.find((c) => c.id === id)!;
            const raw = row.source[c.columnIndex];
            return raw !== null && (!/^\d+$/.test(raw) || BigInt(raw) < 0n);
          })
        )
      )
        fail('semantics.time.valueKind', 'Counts require non-negative integer source values.');
    }
  }
  let axisModel = axisMapping ? compileAxisChartModel(dataset, axisMapping, timeSource) : undefined;
  const colors = options?.colors ? new Map(Object.entries(options.colors)) : undefined;
  let series = buildSeries(
    dataset,
    config.mapping,
    colors,
    options?.colorStrategy,
    ['top-list', 'treemap'].includes(config.displayType)
  );
  if (axisMapping && (options?.seriesOrder || options?.seriesLimit)) {
    if (axisMapping.groupBy && axisMapping.y.length > 1 && options.seriesLimit)
      fail('options.seriesLimit', 'Series limits require one measure.');
    const arranged = arrangeAxisSeries(
      dataset,
      axisMapping,
      series,
      { order: options.seriesOrder, limit: options.seriesLimit },
      colors,
      options.colorStrategy
    );
    series = arranged.series;
    if (arranged.folded && axisModel)
      axisModel = foldAxisModel(axisModel, dataset, axisMapping, arranged.folded);
  }
  return { document, dataset, config, series, axisModel, displays };
}
export type CompiledChart = ReturnType<typeof compileMetric> & {
  readonly scatterKeys?: readonly string[];
};
