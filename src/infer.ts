import type { ChartDataType, ChartFieldRef, ResultSet } from './data/result.js';
import { parseResultTimestamp } from './data/time.js';
import {
  buildChartDataset,
  type ChartColumn,
  type ChartDataset
} from './families/metrics/dataset.js';
import {
  type ChartConfig,
  type ChartDisplayType,
  type ChartMapping,
  type ChartSpec,
  createChartSpec,
  resolveField
} from './families/metrics/spec.js';
import { validateChartConfig, validateMapping } from './families/metrics/validation.js';

/** DOM-free query-result normalization and deterministic chart inference. */

const NUMERIC_TYPES = new Set([
  'number',
  'int',
  'integer',
  'int8',
  'int16',
  'int32',
  'int64',
  'int128',
  'uint',
  'uint8',
  'uint16',
  'uint32',
  'uint64',
  'bigint',
  'smallint',
  'tinyint',
  'float',
  'float32',
  'float64',
  'double',
  'real',
  'decimal',
  'numeric'
]);
const TEMPORAL_TYPES = new Set([
  'timestamp',
  'timestamptz',
  'timestamp_tz',
  'timestamp_ntz',
  'datetime',
  'datetime64',
  'date'
]);
const PARAMETERIZED = new Set(['decimal', 'numeric', 'timestamp', 'datetime64']);

/** Map a SQL/ScopeDB column type to one of the three ScopeView authoring types. */
export function normalizeDataType(rawType: string): ChartDataType {
  let type = String(rawType ?? '')
    .trim()
    .toLowerCase();
  // Nullable markers: `int64?`, `int64 null`, `int64 not null`, `nullable(int64)`.
  for (let previous = ''; previous !== type; ) {
    previous = type;
    type = type
      .replace(/\?$/, '')
      .replace(/\s+(?:not\s+)?null$/, '')
      .trim();
    const wrapped = /^nullable\((.*)\)$/.exec(type);
    if (wrapped) type = wrapped[1].trim();
  }
  const parameters = /^([a-z0-9_]+)\s*\(.*\)$/.exec(type);
  if (parameters && PARAMETERIZED.has(parameters[1])) type = parameters[1];
  if (NUMERIC_TYPES.has(type)) return 'number';
  if (TEMPORAL_TYPES.has(type)) return 'timestamp';
  return 'string';
}

export interface RawQueryColumn {
  name: string;
  data_type?: string;
  type?: string;
}
export interface RawQueryResult {
  fields?: readonly RawQueryColumn[];
  columns?: readonly RawQueryColumn[];
  rows: readonly (readonly unknown[])[];
}

function cellText(cell: unknown): string | null {
  if (cell === null || cell === undefined) return null;
  switch (typeof cell) {
    case 'bigint':
      return cell.toString();
    case 'number':
      return Number.isFinite(cell) ? String(cell) : null;
    case 'string':
    case 'boolean':
      return String(cell);
    case 'object': {
      if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? null : cell.toISOString();
      try {
        return JSON.stringify(cell, (_, value) =>
          typeof value === 'bigint' ? value.toString() : value
        );
      } catch {
        return String(cell);
      }
    }
    default:
      return String(cell);
  }
}

function typedCell(cell: unknown, type: ChartDataType): string | null {
  if (type === 'string') {
    // Text columns keep non-finite numbers as their readable spelling.
    return typeof cell === 'number' && !Number.isFinite(cell) ? String(cell) : cellText(cell);
  }
  if (type === 'timestamp' && typeof cell === 'number') {
    // Numeric timestamps are epoch milliseconds.
    const date = new Date(cell);
    return Number.isFinite(cell) && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
  }
  const text = cellText(cell);
  if (text === null) return null;
  if (type === 'number') return text.trim() && Number.isFinite(Number(text)) ? text : null;
  return parseResultTimestamp(text) === null ? null : text;
}

/** Convert a raw database result to a ScopeView `ResultSet` with exact `string | null` cells. */
export function fromQueryResult(raw: RawQueryResult): ResultSet {
  if (!raw || typeof raw !== 'object') throw new TypeError('Expected a query result object.');
  const columns = raw.fields ?? raw.columns;
  if (!Array.isArray(columns)) throw new TypeError('Expected query result fields or columns.');
  if (!Array.isArray(raw.rows)) throw new TypeError('Expected query result rows.');
  const fields = columns.map((column, index) => {
    if (!column || typeof column !== 'object')
      throw new TypeError(`Expected a column description at index ${index}.`);
    return {
      name: String(column.name ?? ''),
      data_type: normalizeDataType(String(column.data_type ?? column.type ?? 'string'))
    };
  });
  const rows = raw.rows.map((row, rowIndex) => {
    if (!Array.isArray(row)) throw new TypeError(`Expected row ${rowIndex} to be an array.`);
    return fields.map((field, index) => typedCell(row[index], field.data_type));
  });
  return { fields, rows };
}

export type ChartScenario =
  | 'timeseries'
  | 'relationship'
  | 'heatmap'
  | 'distribution'
  | 'categorical'
  | 'single-aggregate'
  | 'table-only';
export type ChartInferenceConfidence = 'high' | 'medium' | 'low';
export interface ChartInference {
  scenario: ChartScenario;
  spec: ChartSpec | null;
  confidence: ChartInferenceConfidence;
  reason: string;
}

const IDENTIFIER = /(^|[^a-z0-9])(id|uuid|guid)$/;
function snakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}
function isIdentifier(column: ChartColumn): boolean {
  return IDENTIFIER.test(snakeCase(column.field.name));
}

interface Profile {
  column: ChartColumn;
  distinct: number;
  nonNegative: boolean;
  identifier: boolean;
}
interface Analysis {
  dataset: ChartDataset;
  rowCount: number;
  all: { temporal: Profile[]; numeric: Profile[]; categorical: Profile[] };
  /** Auto-selected roles, in preference order. */
  temporal: Profile[];
  numeric: Profile[];
  categorical: Profile[];
}

const analyses = new WeakMap<ResultSet, Analysis>();
function analyze(data: ResultSet): Analysis {
  const cached = analyses.get(data);
  if (cached) return cached;
  const dataset = buildChartDataset(data);
  const all: Analysis['all'] = { temporal: [], numeric: [], categorical: [] };
  for (const column of dataset.columns) {
    const seen = new Set<string>();
    let nonNegative = true;
    for (const row of dataset.rows) {
      const raw = row.source[column.columnIndex];
      if (raw === null || raw === undefined) continue;
      const value = row.values[column.columnIndex];
      if (column.kind === 'temporal') {
        if (value instanceof Date) seen.add(String(value.getTime()));
      } else if (column.kind === 'numeric') {
        if (typeof value === 'number') {
          seen.add(String(value));
          if (value < 0) nonNegative = false;
        }
      } else seen.add(raw);
    }
    all[column.kind].push({
      column,
      distinct: seen.size,
      nonNegative,
      identifier: isIdentifier(column)
    });
  }
  const rowCount = dataset.rows.length;
  const varying = all.temporal.filter((profile) => profile.distinct > 1);
  const temporal = varying.length ? varying : rowCount <= 1 ? all.temporal : [];
  const numeric = all.numeric.filter(
    (profile) =>
      !profile.identifier && (profile.distinct > 1 || temporal.length > 0 || rowCount <= 1)
  );
  const categorical = all.categorical.filter((profile) => !profile.identifier);
  const analysis = { dataset, rowCount, all, temporal, numeric, categorical };
  analyses.set(data, analysis);
  return analysis;
}

function valid(dataset: ChartDataset, config: ChartConfig): boolean {
  try {
    const result = dataset.rows.length
      ? validateChartConfig(dataset, config)
      : validateMapping(dataset, config.mapping);
    return result.valid;
  } catch {
    return false;
  }
}

/** Field references are exact `{ name, occurrence, data_type }` triples; omitted roles are absent. */
function toSpec(dataset: ChartDataset, config: ChartConfig): ChartSpec {
  const spec = createChartSpec(dataset, {
    displayType: config.displayType,
    mapping: config.mapping
  });
  const encoding = spec.encoding as unknown as Record<string, ChartFieldRef | undefined>;
  for (const key of Object.keys(encoding)) if (encoding[key] === undefined) delete encoding[key];
  return spec;
}

function firstValid(dataset: ChartDataset, configs: Iterable<ChartConfig>): ChartConfig | null {
  for (const config of configs) if (valid(dataset, config)) return config;
  return null;
}

const ids = (profiles: readonly Profile[]) => profiles.map((profile) => profile.column.id);
const between = (profile: Profile, low: number, high: number) =>
  profile.distinct >= low && profile.distinct <= high;

function axis(
  displayType: ChartDisplayType,
  x: ChartColumn['id'],
  y: ChartColumn['id'][],
  groupBy?: ChartColumn['id']
): ChartConfig {
  const mapping: ChartMapping = groupBy ? { kind: 'axis', x, y, groupBy } : { kind: 'axis', x, y };
  return { displayType, mapping };
}

function inference(
  analysis: Analysis,
  scenario: ChartScenario,
  config: ChartConfig,
  confidence: ChartInferenceConfidence,
  reason: string
): ChartInference {
  return { scenario, spec: toSpec(analysis.dataset, config), confidence, reason };
}

/** Choose the most informative chart for a result, falling back to a table when nothing fits. */
export function inferChartSpec(data: ResultSet): ChartInference {
  const analysis = analyze(data);
  const { dataset, rowCount, all, temporal, numeric, categorical } = analysis;
  if (!dataset.columns.length)
    return {
      scenario: 'table-only',
      spec: null,
      confidence: 'low',
      reason: 'The result has no columns.'
    };

  // 1. One row of numbers reads best as a KPI.
  if (
    rowCount === 1 &&
    all.numeric.length > 0 &&
    all.temporal.length === 0 &&
    all.categorical.length === 0
  ) {
    const values = numeric.length ? ids(numeric) : ids(all.numeric);
    const config: ChartConfig = {
      displayType: 'big-number',
      mapping: { kind: 'aggregate', values: values.slice(0, 4) }
    };
    if (valid(dataset, config))
      return inference(
        analysis,
        'single-aggregate',
        config,
        'high',
        'A single row of numeric values reads as key figures.'
      );
  }

  // 2. Varying time plus at least one measure.
  if (temporal.length && numeric.length) {
    const x = temporal[0].column.id;
    const seriesCandidates = categorical.filter((profile) => between(profile, 2, 12));
    const split = seriesCandidates.map((profile) =>
      axis('line', x, [numeric[0].column.id], profile.column.id)
    );
    const plain = axis('line', x, ids(numeric).slice(0, 4));
    const configs = numeric.length === 1 ? [...split, plain] : [plain, ...split];
    const config = firstValid(dataset, configs);
    if (config) {
      const groupBy = config.mapping.kind === 'axis' ? config.mapping.groupBy : undefined;
      const expected = numeric.length === 1 || !groupBy;
      const series = dataset.columns.find((column) => column.id === groupBy);
      return inference(
        analysis,
        'timeseries',
        config,
        expected && temporal.length === 1 ? 'high' : 'medium',
        series
          ? `Time series of ${numeric[0].column.label} split by ${series.label}.`
          : `Time series over ${temporal[0].column.label}.`
      );
    }
  }

  // 3. Two low-cardinality dimensions with unique cells form a matrix.
  if (!temporal.length && numeric.length && rowCount >= 4) {
    const dimensions = categorical.filter((profile) => between(profile, 2, 24));
    for (let i = 0; i < dimensions.length; i++)
      for (let j = i + 1; j < dimensions.length; j++) {
        const config: ChartConfig = {
          displayType: 'heatmap',
          mapping: {
            kind: 'heatmap',
            x: dimensions[i].column.id,
            y: dimensions[j].column.id,
            value: numeric[0].column.id
          }
        };
        if (valid(dataset, config))
          return inference(
            analysis,
            'heatmap',
            config,
            'high',
            `Each (${dimensions[i].column.label}, ${dimensions[j].column.label}) pair is unique.`
          );
      }
  }

  // 4. Two measures without time compare as a relationship.
  if (!temporal.length && rowCount > 1 && numeric.length >= 2) {
    const size = numeric[2]?.nonNegative ? numeric[2].column.id : undefined;
    const color = categorical.find((profile) => between(profile, 2, 12))?.column.id;
    const config: ChartConfig = {
      displayType: 'scatter',
      mapping: {
        kind: 'scatter',
        x: numeric[0].column.id,
        y: numeric[1].column.id,
        ...(size ? { size } : {}),
        ...(color ? { color } : {})
      }
    };
    if (valid(dataset, config))
      return inference(
        analysis,
        'relationship',
        config,
        'medium',
        `Compares ${numeric[0].column.label} with ${numeric[1].column.label}.`
      );
  }

  // 5. A short non-negative ranking.
  if (
    categorical.length &&
    numeric.length === 1 &&
    rowCount >= 1 &&
    rowCount <= 12 &&
    numeric[0].nonNegative
  ) {
    const config: ChartConfig = {
      displayType: 'top-list',
      mapping: {
        kind: 'distribution',
        category: categorical[0].column.id,
        value: numeric[0].column.id
      }
    };
    if (valid(dataset, config))
      return inference(
        analysis,
        'distribution',
        config,
        'high',
        `Ranks ${categorical[0].column.label} by ${numeric[0].column.label}.`
      );
  }

  // 6. Categories with measures.
  if (categorical.length && numeric.length) {
    const configs: ChartConfig[] = [];
    for (const x of categorical) {
      configs.push(axis('bar', x.column.id, ids(numeric).slice(0, 3)));
      for (const series of categorical)
        if (series !== x && between(series, 2, 12))
          configs.push(axis('bar', x.column.id, [numeric[0].column.id], series.column.id));
    }
    const config = firstValid(dataset, configs);
    if (config?.mapping.kind === 'axis') {
      const { mapping } = config;
      const x = dataset.columns.find((column) => column.id === mapping.x);
      return inference(
        analysis,
        'categorical',
        config,
        mapping.x === categorical[0].column.id && !mapping.groupBy ? 'medium' : 'low',
        `Compares measures across ${x?.label}.`
      );
    }
  }

  return {
    scenario: 'table-only',
    spec: null,
    confidence: 'low',
    reason: rowCount
      ? 'No chart encodes this result without losing information; show a table.'
      : 'The result has no rows; show a table.'
  };
}

const VISUALIZATIONS: readonly ChartDisplayType[] = [
  'line',
  'area',
  'bar',
  'scatter',
  'pie',
  'top-list',
  'treemap',
  'heatmap',
  'waterfall',
  'big-number'
];

/** Every visualization that can encode `data` with a valid mapping. */
export function availableVisualizations(data: ResultSet): ChartDisplayType[] {
  return VISUALIZATIONS.filter((visualization) => coerceChartSpec(data, visualization) !== null);
}

type Id = ChartColumn['id'];

function previousColumns(dataset: ChartDataset, previous: ChartSpec | null | undefined) {
  const dimensions: Id[] = [],
    measures: Id[] = [];
  let series: Id | undefined, size: Id | undefined, sampleSize: Id | undefined;
  if (!previous || typeof previous !== 'object' || !previous.encoding)
    return { dimensions, measures };
  const resolve = (ref: ChartFieldRef | undefined): Id | undefined => {
    if (!ref || typeof ref !== 'object') return undefined;
    try {
      return resolveField(dataset, ref) ?? undefined;
    } catch {
      return undefined;
    }
  };
  const push = (list: Id[], ref: ChartFieldRef | undefined) => {
    const id = resolve(ref);
    if (id && !list.includes(id)) list.push(id);
    return id;
  };
  switch (previous.visualization) {
    case 'line':
    case 'area':
    case 'bar':
      push(dimensions, previous.encoding.x);
      for (const ref of previous.encoding.y ?? []) push(measures, ref);
      series = push(dimensions, previous.encoding.series);
      break;
    case 'scatter':
      push(measures, previous.encoding.x);
      push(measures, previous.encoding.y);
      size = resolve(previous.encoding.size);
      series = push(dimensions, previous.encoding.color);
      break;
    case 'pie':
    case 'top-list':
    case 'treemap':
      push(dimensions, previous.encoding.category);
      push(measures, previous.encoding.value);
      break;
    case 'big-number':
      for (const ref of previous.encoding.values ?? []) push(measures, ref);
      break;
    case 'heatmap':
      push(dimensions, previous.encoding.x);
      push(dimensions, previous.encoding.y);
      push(measures, previous.encoding.value);
      sampleSize = resolve(previous.encoding.sampleSize);
      break;
    case 'waterfall':
      push(dimensions, previous.encoding.category);
      push(measures, previous.encoding.value);
      break;
  }
  return { dimensions, measures, series, size, sampleSize };
}

function ordered(preferred: readonly Id[], ...groups: (readonly Profile[])[]): Id[] {
  const allowed = new Set(groups.flat().map((profile) => profile.column.id));
  const result: Id[] = preferred.filter((id) => allowed.has(id));
  for (const group of groups)
    for (const profile of group)
      if (!result.includes(profile.column.id)) result.push(profile.column.id);
  return result;
}

function* coerceCandidates(
  analysis: Analysis,
  visualization: ChartDisplayType,
  previous: ReturnType<typeof previousColumns>
): Generator<ChartConfig> {
  const { all, temporal, numeric, categorical } = analysis;
  const restTemporal = all.temporal.filter((profile) => !temporal.includes(profile));
  const restNumeric = all.numeric.filter((profile) => !numeric.includes(profile));
  const restCategorical = all.categorical.filter((profile) => !categorical.includes(profile));
  const measures = ordered(previous.measures, numeric, restNumeric);
  const categories = ordered(previous.dimensions, categorical, restCategorical);
  const limit = 12;
  switch (visualization) {
    case 'line':
    case 'area':
    case 'bar': {
      if (!measures.length) return;
      const dimensions = ordered(
        previous.dimensions,
        temporal,
        visualization === 'bar' ? categorical : [],
        restTemporal,
        categorical,
        restCategorical
      ).slice(0, limit);
      const ys = previous.measures.length
        ? measures.slice(0, Math.max(1, previous.measures.length))
        : measures.slice(0, 4);
      for (const x of dimensions) {
        if (previous.series && previous.series !== x)
          yield axis(visualization, x, [ys[0]], previous.series);
        yield axis(visualization, x, ys);
        if (ys.length > 1) yield axis(visualization, x, [ys[0]]);
        for (const series of categories.slice(0, limit))
          if (series !== x && series !== previous.series)
            yield axis(visualization, x, [ys[0]], series);
      }
      return;
    }
    case 'scatter': {
      const candidates = measures.slice(0, limit);
      const color =
        previous.series && categories.includes(previous.series) ? previous.series : undefined;
      for (let i = 0; i < candidates.length; i++)
        for (let j = i + 1; j < candidates.length; j++) {
          const x = candidates[i],
            y = candidates[j];
          const size =
            previous.size && previous.size !== x && previous.size !== y ? previous.size : undefined;
          const base = { kind: 'scatter' as const, x, y };
          if (size || color)
            yield {
              displayType: 'scatter',
              mapping: { ...base, ...(size ? { size } : {}), ...(color ? { color } : {}) }
            };
          if (color) yield { displayType: 'scatter', mapping: { ...base, color } };
          yield { displayType: 'scatter', mapping: base };
        }
      return;
    }
    case 'pie':
    case 'top-list':
    case 'treemap':
      for (const category of categories.slice(0, limit))
        for (const value of measures.slice(0, limit))
          yield { displayType: visualization, mapping: { kind: 'distribution', category, value } };
      return;
    case 'waterfall': {
      const stepCols = ordered(
        previous.dimensions,
        categorical,
        temporal,
        restCategorical,
        restTemporal
      ).slice(0, limit);
      for (const category of stepCols)
        for (const value of measures.slice(0, limit))
          yield { displayType: 'waterfall', mapping: { kind: 'waterfall', category, value } };
      return;
    }
    case 'heatmap': {
      const dimensions = categories.slice(0, limit);
      for (const value of measures.slice(0, limit))
        for (let i = 0; i < dimensions.length; i++)
          for (let j = 0; j < dimensions.length; j++) {
            if (i === j) continue;
            const base = { kind: 'heatmap' as const, x: dimensions[i], y: dimensions[j], value };
            const sampleSize = previous.sampleSize;
            if (sampleSize && sampleSize !== value)
              yield { displayType: 'heatmap', mapping: { ...base, sampleSize } };
            yield { displayType: 'heatmap', mapping: base };
          }
      return;
    }
    case 'big-number':
      if (measures.length)
        yield {
          displayType: 'big-number',
          mapping: {
            kind: 'aggregate',
            values: measures.slice(0, Math.max(4, previous.measures.length))
          }
        };
      return;
  }
}

/** Build a valid spec for `visualization`, preserving compatible bindings from `previous`. */
export function coerceChartSpec(
  data: ResultSet,
  visualization: ChartDisplayType,
  previous?: ChartSpec | null
): ChartSpec | null {
  if (!VISUALIZATIONS.includes(visualization)) return null;
  const analysis = analyze(data);
  const preserved = previousColumns(analysis.dataset, previous);
  const config = firstValid(analysis.dataset, coerceCandidates(analysis, visualization, preserved));
  return config ? toSpec(analysis.dataset, config) : null;
}
