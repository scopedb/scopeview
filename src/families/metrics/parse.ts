import { resolveLocale } from '../../data/number-format.js';
import type { ChartFieldInput, ChartFieldRef, ResultField, ResultSet } from '../../data/result.js';
import { CHART_DATA_TYPES } from '../../data/result.js';
import {
  type ChartPresentation,
  normalizeGapIntervals,
  type QuantityDisplay,
  type ResultSemantics,
  type TimeGapInterval
} from '../../data/semantics.js';
import { parseSafeColor, parseSparklineInput, type SparklineInput } from '../../data/sparkline.js';
import { parseResultTimestamp } from '../../data/time.js';
import { resolveTimeZone } from '../../data/date-time.js';
import { resolveUnitFamily } from '../../data/unit-format.js';
import type { ScaleKind } from './scale.js';
import {
  boolean,
  choice,
  fail,
  object,
  text as string,
  TEXT_LIMIT
} from '../../data/validation.js';
import type { ChartColorStrategy } from '../../theme/colors.js';
import type { AxisBand, ChartSpec, ChartType } from './spec.js';
/**
 * Data and presentation travel together; queries, credentials and network access do not.
 * Parsed documents always contain full field references. Author with ChartDocumentInput to
 * refer to uniquely named fields by name.
 */
export interface ChartDocument<F = ChartFieldRef> {
  version: 1;
  /** Optional family discriminator shared with trace and profile documents. */
  kind?: 'metric';
  title?: string;
  description?: string;
  data: ResultSet;
  spec: ChartSpec<F>;
  semantics?: ResultSemantics<F>;
  options?: ChartOptions<F>;
}
/** Author with unique field names or unambiguous full references. */
export type ChartDocumentInput = ChartDocument<ChartFieldInput>;
export interface ChartAnnotation {
  /** Timestamp as an ISO/date string or epoch milliseconds. */
  time: string | number;
  /** Optional range end after `time`; draws a shaded interval instead of a single rule. */
  endTime?: string | number;
  /** Short label drawn next to the marker and as the hover heading. */
  label?: string;
  /** Optional hover explanation shown in the tooltip. */
  description?: string;
  /** Visual marker style: vertical line (default) or point marker. */
  kind?: 'line' | 'point';
  /** Optional finite numeric string y-value for point markers. */
  value?: string;
  /** Optional hex color or ScopeView palette token. */
  color?: string;
}

/** Horizontal reference value, or a band when `to` is set, on the primary value axis. */
export interface ChartThreshold {
  /** Finite numeric string. */
  value: string;
  /** Optional finite numeric band end greater than `value`. */
  to?: string;
  label?: string;
  tone?: 'info' | 'warning' | 'danger' | 'success' | 'neutral';
}

/** Pairs a plotted measure with a time-shifted baseline column drawn as a quiet ghost line. */
export interface ChartCompare<F = ChartFieldRef> {
  field: F;
  baseline: F;
  label?: string;
}

/** Value-axis scale and optional explicit domain bounds. */
export interface ChartYAxisOptions {
  scale?: ScaleKind;
  min?: string;
  max?: string;
  softMax?: string;
}

export interface ChartOptions<F = ChartFieldRef> {
  interactive?: boolean;
  colorStrategy?: ChartColorStrategy;
  colorScale?: 'sequential' | 'diverging';
  midpoint?: number;
  lowSampleThreshold?: number;
  labels?: 'auto' | 'none';
  presentation?: ChartPresentation;
  orientation?: 'vertical' | 'horizontal';
  values?: QuantityDisplay<F>[];
  colors?: Record<string, string>;
  stack?: boolean | 'percent';
  annotations?: readonly ChartAnnotation[];
  /** Explicit display and stack order; unlisted series keep their natural order. */
  seriesOrder?: readonly string[];
  /** Keep the largest grouped series and fold the rest into one residual series. */
  seriesLimit?: { max: number; otherLabel?: string };
  thresholds?: readonly ChartThreshold[];
  /** Per-series mark override on axis charts. */
  seriesMarks?: Record<string, ChartType>;
  compare?: readonly ChartCompare<F>[];
  yAxis?: ChartYAxisOptions;
  timeZone?: string;
  rowSparklines?: Record<string, SparklineInput>;
  rowLinks?: Record<string, string>;
  /** Step category names anchored to zero as subtotal/total pillars on `waterfall` charts. */
  waterfallTotals?: readonly string[];
  /** Semantic color polarity for positive/negative deltas on `waterfall` charts. */
  waterfallPolarity?: 'higher-is-better' | 'lower-is-better' | 'neutral';
  locale?: string;
}

const SYNTHETIC_ORIGIN = 'https://scopeview.invalid';
function isSafeRowHref(href: string): boolean {
  if (/[\s"'<>\\]/.test(href)) return false;
  for (let i = 0; i < href.length; i++) {
    const code = href.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  if (href.startsWith('/')) {
    if (href.startsWith('//')) return false;
    try {
      const parsed = new URL(href, SYNTHETIC_ORIGIN);
      return parsed.origin === SYNTHETIC_ORIGIN;
    } catch {
      return false;
    }
  }
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const DOCUMENT_LIMITS = Object.freeze({
  rows: 10_000,
  columns: 64,
  cells: 100_000,
  text: TEXT_LIMIT
});

function ref(value: unknown, path: string, fields: readonly ResultField[]): ChartFieldRef {
  if (typeof value === 'string') {
    const name = string(value, path),
      matches = fields.filter((field) => field.name === name);
    if (!matches.length) fail(path, `The chart field “${name}” is not available in this result.`);
    if (matches.length > 1)
      fail(
        path,
        `Several fields are named “${name}”. Use a field reference with data_type and occurrence.`
      );
    const dataType = matches[0].data_type;
    return { name, occurrence: 0, data_type: dataType };
  }
  const r = object(value, path, ['name', 'data_type', 'occurrence'], 'a field name or reference');
  if (!Number.isSafeInteger(r.occurrence) || (r.occurrence as number) < 0)
    fail(`${path}.occurrence`, 'Expected a non-negative integer.');
  return {
    name: string(r.name, `${path}.name`),
    data_type: choice(r.data_type, CHART_DATA_TYPES, `${path}.data_type`),
    occurrence: r.occurrence as number
  };
}
function refs(value: unknown, path: string, fields: readonly ResultField[]): ChartFieldRef[] {
  if (!Array.isArray(value) || !value.length || value.length > DOCUMENT_LIMITS.columns)
    fail(path, 'Expected a nonempty field list.');
  return value.map((v, i) => ref(v, `${path}[${i}]`, fields));
}

const isEpochMs = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Math.abs(value as number) <= 8.64e15;

function timestamp(value: unknown, path: string): number {
  const time = isEpochMs(value)
    ? value
    : typeof value === 'string'
      ? parseResultTimestamp(string(value, path, true))
      : null;
  if (time === null) fail(path, 'Expected a valid timestamp string or epoch milliseconds.');
  return time;
}

function numeric(value: unknown, path: string): string {
  const text = string(value, path, true);
  if (!text.trim() || !Number.isFinite(Number(text)))
    fail(path, 'Expected a finite numeric string.');
  return text;
}

function list(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    fail(path, `Expected an array of at most ${max} items.`);
  return value;
}

function recordMap<T>(
  value: unknown,
  path: string,
  tooMany: string,
  parseEntry: (entry: unknown, entryPath: string) => T
): Record<string, T> {
  const map = object(value, path);
  if (Object.keys(map).length > DOCUMENT_LIMITS.rows) fail(path, tooMany);
  return Object.fromEntries(
    Object.entries(map).map(([name, entry]) => {
      string(name, path);
      return [name, parseEntry(entry, `${path}.${name}`)];
    })
  );
}

/** Decode untrusted JSON into an owned snapshot. No source object is retained. */
export function parseChartDocument(value: unknown): ChartDocument {
  const doc = object(value, 'document', [
    'version',
    'kind',
    'title',
    'description',
    'data',
    'spec',
    'semantics',
    'options'
  ]);
  if (doc.version !== 1) fail('version', 'Only document version 1 is supported.');
  if (doc.kind !== undefined) choice(doc.kind, ['metric'], 'kind');
  const input = object(doc.data, 'data', ['fields', 'rows']);
  if (
    !Array.isArray(input.fields) ||
    !input.fields.length ||
    input.fields.length > DOCUMENT_LIMITS.columns
  )
    fail('data.fields', `Expected 1–${DOCUMENT_LIMITS.columns} columns.`);
  const fields = input.fields.map((value, i) => {
    const path = `data.fields[${i}]`,
      field = object(value, path, ['name', 'data_type']);
    return {
      name: string(field.name, `${path}.name`),
      data_type: choice(field.data_type, CHART_DATA_TYPES, `${path}.data_type`)
    };
  });
  if (!Array.isArray(input.rows)) fail('data.rows', 'Expected an array; use [] for no data.');
  if (
    input.rows.length > DOCUMENT_LIMITS.rows ||
    input.rows.length * fields.length > DOCUMENT_LIMITS.cells
  )
    fail(
      'data.rows',
      `Expected at most ${DOCUMENT_LIMITS.rows} rows and ${DOCUMENT_LIMITS.cells} cells.`
    );
  const fieldCount = fields.length;
  const fieldTypes = fields.map((f) => f.data_type);
  let lastValidTs = '';
  const rowCount = input.rows.length;
  const rows: (string | null)[][] = new Array(rowCount);
  for (let i = 0; i < rowCount; i++) {
    const row = input.rows[i];
    if (!Array.isArray(row) || row.length !== fieldCount)
      fail(`data.rows[${i}]`, 'Row width must match the fields.');
    const copy: (string | null)[] = new Array(fieldCount);
    for (let j = 0; j < fieldCount; j++) {
      const cell = row[j];
      if (cell === null) {
        copy[j] = null;
        continue;
      }
      if (typeof cell !== 'string')
        fail(`data.rows[${i}][${j}]`, 'Expected a string or null; quote numbers.');
      if (cell.length > TEXT_LIMIT)
        fail(`data.rows[${i}][${j}]`, `Expected text of at most ${TEXT_LIMIT} characters.`);
      const type = fieldTypes[j];
      if (type === 'number') {
        if (!cell.trim() || !Number.isFinite(Number(cell)))
          fail(`data.rows[${i}][${j}]`, 'Expected a finite numeric string or null.');
      } else if (type === 'timestamp' && cell !== lastValidTs) {
        if (parseResultTimestamp(cell) === null)
          fail(`data.rows[${i}][${j}]`, 'Expected a valid timestamp/date or null.');
        lastValidTs = cell;
      }
      copy[j] = cell;
    }
    rows[i] = copy;
  }
  const s = object(doc.spec, 'spec', ['visualization', 'encoding']);
  const visualization = choice(
    s.visualization,
    [
      'line',
      'area',
      'bar',
      'scatter',
      'pie',
      'big-number',
      'top-list',
      'treemap',
      'heatmap',
      'waterfall'
    ],
    'spec.visualization'
  );
  const expected =
    visualization === 'scatter'
      ? 'scatter'
      : visualization === 'heatmap'
        ? 'heatmap'
        : visualization === 'waterfall'
          ? 'waterfall'
          : ['pie', 'top-list', 'treemap'].includes(visualization)
            ? 'distribution'
            : visualization === 'big-number'
              ? 'aggregate'
              : 'axis';
  const kind = expected;
  const roles = {
    axis: ['x', 'y', 'series', 'y2', 'bands'],
    scatter: ['x', 'y', 'size', 'color'],
    distribution: ['category', 'value'],
    aggregate: ['values'],
    heatmap: ['x', 'y', 'value', 'sampleSize'],
    waterfall: ['category', 'value', 'kind']
  };
  const e = object(s.encoding, 'spec.encoding', roles[kind]);
  const field = (key: string) => ref(e[key], `spec.encoding.${key}`, fields);
  let encoding: ChartSpec['encoding'];
  switch (kind) {
    case 'axis':
      encoding = {
        x: field('x'),
        y: refs(e.y, 'spec.encoding.y', fields),
        ...(e.series === undefined ? {} : { series: field('series') })
      };
      if (e.y2 !== undefined) {
        if (e.series !== undefined)
          fail('spec.encoding.y2', 'A secondary axis requires an ungrouped encoding.');
        const y2 = refs(e.y2, 'spec.encoding.y2', fields);
        const key = (r: ChartFieldRef) => JSON.stringify([r.name, r.data_type, r.occurrence]);
        const primary = new Set(encoding.y.map(key));
        if (y2.some((r) => primary.has(key(r))) || new Set(y2.map(key)).size !== y2.length)
          fail('spec.encoding.y2', 'Each measure belongs to exactly one value axis.');
        encoding.y2 = y2;
      }
      if (e.bands !== undefined)
        encoding.bands = list(e.bands, 'spec.encoding.bands', 16).map((value, i) => {
          const path = `spec.encoding.bands[${i}]`,
            band = object(value, path, ['low', 'high', 'label', 'series']);
          return {
            low: ref(band.low, `${path}.low`, fields),
            high: ref(band.high, `${path}.high`, fields),
            ...(band.label === undefined ? {} : { label: string(band.label, `${path}.label`) }),
            ...(band.series === undefined ? {} : { series: string(band.series, `${path}.series`) })
          } satisfies AxisBand;
        });
      break;
    case 'scatter':
      encoding = {
        x: field('x'),
        y: field('y'),
        ...(e.size === undefined ? {} : { size: field('size') }),
        ...(e.color === undefined ? {} : { color: field('color') })
      };
      break;
    case 'distribution':
      encoding = { category: field('category'), value: field('value') };
      break;
    case 'aggregate':
      encoding = { values: refs(e.values, 'spec.encoding.values', fields) };
      break;
    case 'heatmap':
      encoding = {
        x: field('x'),
        y: field('y'),
        value: field('value'),
        ...(e.sampleSize === undefined ? {} : { sampleSize: field('sampleSize') })
      };
      break;
    case 'waterfall':
      encoding = {
        category: field('category'),
        value: field('value'),
        ...(e.kind === undefined ? {} : { kind: field('kind') })
      };
      break;
  }
  const result: ChartDocument = {
    version: 1,
    ...(doc.kind === undefined ? {} : { kind: 'metric' as const }),
    data: { fields, rows },
    spec: { visualization, encoding } as ChartSpec
  };
  for (const key of ['title', 'description'] as const)
    if (doc[key] !== undefined) result[key] = string(doc[key], key);
  if (doc.options !== undefined) {
    const options = object(doc.options, 'options', [
      'interactive',
      'colorStrategy',
      'colorScale',
      'midpoint',
      'lowSampleThreshold',
      'labels',
      'presentation',
      'orientation',
      'values',
      'colors',
      'stack',
      'annotations',
      'rowSparklines',
      'rowLinks',
      'locale',
      'seriesOrder',
      'seriesLimit',
      'thresholds',
      'seriesMarks',
      'compare',
      'yAxis',
      'timeZone',
      'waterfallTotals',
      'waterfallPolarity'
    ]);
    const out: ChartOptions = {};
    result.options = out;
    if (options.interactive !== undefined)
      out.interactive = boolean(options.interactive, 'options.interactive');
    if (options.locale !== undefined) out.locale = resolveLocale(options.locale, 'options.locale');
    if (options.timeZone !== undefined)
      out.timeZone = resolveTimeZone(options.timeZone, 'options.timeZone');
    if (options.yAxis !== undefined) {
      const y = object(options.yAxis, 'options.yAxis', ['scale', 'min', 'max', 'softMax']);
      const scale =
        y.scale === undefined
          ? undefined
          : choice(y.scale, ['linear', 'log', 'symlog'], 'options.yAxis.scale');
      const min = y.min === undefined ? undefined : numeric(y.min, 'options.yAxis.min');
      const max = y.max === undefined ? undefined : numeric(y.max, 'options.yAxis.max');
      const softMax =
        y.softMax === undefined ? undefined : numeric(y.softMax, 'options.yAxis.softMax');
      if (min !== undefined && max !== undefined && !(Number(min) < Number(max)))
        fail('options.yAxis.max', 'Expected max greater than min.');
      if (scale === 'log' && min !== undefined && !(Number(min) > 0))
        fail('options.yAxis.min', 'Logarithmic scale requires positive min.');
      if (scale === 'log' && max !== undefined && !(Number(max) > 0))
        fail('options.yAxis.max', 'Logarithmic scale requires positive max.');
      out.yAxis = {
        ...(scale === undefined ? {} : { scale }),
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
        ...(softMax === undefined ? {} : { softMax })
      };
    }
    if (options.colorStrategy !== undefined)
      out.colorStrategy = choice(
        options.colorStrategy,
        ['auto', 'consistent', 'ranked', 'semantic'],
        'options.colorStrategy'
      );
    if (options.colorScale !== undefined)
      out.colorScale = choice(
        options.colorScale,
        ['sequential', 'diverging'],
        'options.colorScale'
      );
    if (options.midpoint !== undefined) {
      if (typeof options.midpoint !== 'number' || !Number.isFinite(options.midpoint))
        fail('options.midpoint', 'Expected a finite number.');
      out.midpoint = options.midpoint;
    }
    if (options.lowSampleThreshold !== undefined) {
      if (
        typeof options.lowSampleThreshold !== 'number' ||
        !Number.isFinite(options.lowSampleThreshold) ||
        options.lowSampleThreshold < 0
      )
        fail('options.lowSampleThreshold', 'Expected a finite non-negative number.');
      out.lowSampleThreshold = options.lowSampleThreshold;
    }
    if (options.presentation !== undefined)
      out.presentation = choice(
        options.presentation,
        ['full', 'sparkline'],
        'options.presentation'
      );
    if (options.labels !== undefined)
      out.labels = choice(options.labels, ['auto', 'none'], 'options.labels');
    if (options.stack !== undefined)
      out.stack = options.stack === 'percent' ? 'percent' : boolean(options.stack, 'options.stack');
    if (options.seriesOrder !== undefined)
      out.seriesOrder = list(options.seriesOrder, 'options.seriesOrder', 64).map((name, i) =>
        string(name, `options.seriesOrder[${i}]`)
      );
    if (options.waterfallTotals !== undefined)
      out.waterfallTotals = list(options.waterfallTotals, 'options.waterfallTotals', 64).map(
        (name, i) => string(name, `options.waterfallTotals[${i}]`, true)
      );
    if (options.waterfallPolarity !== undefined)
      out.waterfallPolarity = choice(
        options.waterfallPolarity,
        ['higher-is-better', 'lower-is-better', 'neutral'],
        'options.waterfallPolarity'
      );
    if (options.seriesLimit !== undefined) {
      const limit = object(options.seriesLimit, 'options.seriesLimit', ['max', 'otherLabel']);
      if (!Number.isInteger(limit.max) || Number(limit.max) < 1 || Number(limit.max) > 50)
        fail('options.seriesLimit.max', 'Expected an integer between 1 and 50.');
      out.seriesLimit = {
        max: Number(limit.max),
        ...(limit.otherLabel === undefined
          ? {}
          : { otherLabel: string(limit.otherLabel, 'options.seriesLimit.otherLabel', true) })
      };
    }
    if (options.thresholds !== undefined)
      out.thresholds = list(options.thresholds, 'options.thresholds', 16).map((entry, i) => {
        const path = `options.thresholds[${i}]`,
          t = object(entry, path, ['value', 'to', 'label', 'tone']),
          value = numeric(t.value, `${path}.value`),
          to = t.to === undefined ? undefined : numeric(t.to, `${path}.to`);
        if (to !== undefined && !(Number(to) > Number(value)))
          fail(`${path}.to`, 'Expected a band end greater than value.');
        return {
          value,
          ...(to === undefined ? {} : { to }),
          ...(t.label === undefined ? {} : { label: string(t.label, `${path}.label`) }),
          ...(t.tone === undefined
            ? {}
            : {
                tone: choice(
                  t.tone,
                  ['info', 'warning', 'danger', 'success', 'neutral'],
                  `${path}.tone`
                )
              })
        };
      });
    if (options.seriesMarks !== undefined)
      out.seriesMarks = recordMap(
        options.seriesMarks,
        'options.seriesMarks',
        'Too many series marks.',
        (value, path) => choice(value, ['bar', 'line', 'area'], path)
      );
    if (options.compare !== undefined)
      out.compare = list(options.compare, 'options.compare', 16).map((entry, i) => {
        const path = `options.compare[${i}]`,
          c = object(entry, path, ['field', 'baseline', 'label']);
        return {
          field: ref(c.field, `${path}.field`, fields),
          baseline: ref(c.baseline, `${path}.baseline`, fields),
          ...(c.label === undefined ? {} : { label: string(c.label, `${path}.label`) })
        };
      });
    if (options.orientation !== undefined)
      out.orientation = choice(
        options.orientation,
        ['vertical', 'horizontal'],
        'options.orientation'
      );
    if (options.values !== undefined) {
      if (!Array.isArray(options.values) || options.values.length > fields.length)
        fail('options.values', 'Expected a bounded display list.');
      out.values = options.values.map((value, i) => {
        const path = `options.values[${i}]`,
          item = object(value, path, ['field', 'divisor', 'unit', 'decimals', 'unitFamily']);
        if (item.divisor === undefined && item.unitFamily === undefined)
          fail(path, 'Expected divisor or unitFamily.');
        if (item.divisor !== undefined && item.unitFamily !== undefined)
          fail(path, 'Specify either divisor or unitFamily, not both.');
        let divisor: string | undefined;
        if (item.divisor !== undefined) {
          divisor = string(item.divisor, `${path}.divisor`);
          if (!/^[1-9]\d*$/.test(divisor) || !Number.isFinite(Number(divisor)))
            fail(`${path}.divisor`, 'Expected a finite positive integer string.');
        }
        const unitFamily =
          item.unitFamily === undefined
            ? undefined
            : resolveUnitFamily(item.unitFamily, `${path}.unitFamily`);
        if (unitFamily !== undefined && item.unit !== undefined)
          fail(`${path}.unit`, 'unitFamily selects units automatically.');
        if (
          item.decimals !== undefined &&
          (!Number.isInteger(item.decimals) ||
            Number(item.decimals) < 0 ||
            Number(item.decimals) > 8)
        )
          fail(`${path}.decimals`, 'Expected an integer between 0 and 8.');
        return {
          field: ref(item.field, `${path}.field`, fields),
          ...(divisor === undefined ? {} : { divisor }),
          ...(unitFamily === undefined ? {} : { unitFamily }),
          ...(item.unit === undefined ? {} : { unit: string(item.unit, `${path}.unit`) }),
          ...(item.decimals === undefined ? {} : { decimals: Number(item.decimals) })
        };
      });
    }
    if (options.colors !== undefined) {
      out.colors = recordMap(options.colors, 'options.colors', 'Too many colors.', parseSafeColor);
    }
    if (options.annotations !== undefined) {
      if (!Array.isArray(options.annotations) || options.annotations.length > 500)
        fail('options.annotations', 'Expected an array of at most 500 annotations.');
      out.annotations = options.annotations.map((entry, i) => {
        const path = `options.annotations[${i}]`;
        const a = object(entry, path, [
          'time',
          'endTime',
          'label',
          'description',
          'kind',
          'value',
          'color'
        ]);
        const start = timestamp(a.time, `${path}.time`);
        const time = a.time as string | number;
        if (a.endTime !== undefined && !(timestamp(a.endTime, `${path}.endTime`) > start))
          fail(`${path}.endTime`, 'Expected a range end after time.');
        const value = a.value === undefined ? undefined : numeric(a.value, `${path}.value`);
        const color = a.color === undefined ? undefined : parseSafeColor(a.color, `${path}.color`);
        return {
          time,
          ...(a.endTime === undefined ? {} : { endTime: a.endTime as string | number }),
          ...(a.label === undefined ? {} : { label: string(a.label, `${path}.label`) }),
          ...(a.description === undefined
            ? {}
            : { description: string(a.description, `${path}.description`) }),
          ...(a.kind === undefined
            ? {}
            : { kind: choice(a.kind, ['line', 'point'], `${path}.kind`) }),
          ...(value === undefined ? {} : { value }),
          ...(color === undefined ? {} : { color })
        };
      });
    }
    if (options.rowSparklines !== undefined) {
      out.rowSparklines = recordMap(
        options.rowSparklines,
        'options.rowSparklines',
        'Too many row sparklines.',
        parseSparklineInput
      );
    }
    if (options.rowLinks !== undefined) {
      out.rowLinks = recordMap(
        options.rowLinks,
        'options.rowLinks',
        'Too many row links.',
        (value, path) => {
          const href = string(value, path, true);
          if (!isSafeRowHref(href))
            fail(
              path,
              'Expected an http(s) URL or a same-origin site-relative path starting with /.'
            );
          return href;
        }
      );
    }
  }
  if (doc.semantics !== undefined) {
    const semantics = object(doc.semantics, 'semantics', ['time', 'provenance']);
    result.semantics = {};
    if (semantics.time !== undefined) {
      const kind = choice(
        object(semantics.time, 'semantics.time').kind,
        ['points', 'buckets'],
        'semantics.time.kind'
      );
      const t = object(
        semantics.time,
        'semantics.time',
        kind === 'points'
          ? ['kind', 'field', 'window', 'gapIntervals']
          : [
              'kind',
              'field',
              'window',
              'intervalMs',
              'coverage',
              'completeThrough',
              'valueKind',
              'gapIntervals'
            ]
      );
      const epochRange = (value: unknown, path: string, keys: readonly string[], msg: string) => {
        const r = object(value, path, keys);
        if (!isEpochMs(r.start) || !isEpochMs(r.end) || r.start >= r.end) fail(path, msg);
        return r as { start: number; end: number; label?: unknown };
      };
      let window: { start: number; end: number } | undefined;
      if (t.window !== undefined) {
        const w = epochRange(
          t.window,
          'semantics.time.window',
          ['start', 'end'],
          'Expected an ordered epoch-millisecond window.'
        );
        window = { start: w.start, end: w.end };
      }
      let gapIntervals: TimeGapInterval[] | undefined;
      if (t.gapIntervals !== undefined) {
        if (!Array.isArray(t.gapIntervals) || t.gapIntervals.length > DOCUMENT_LIMITS.rows)
          fail(
            'semantics.time.gapIntervals',
            `Expected an array of at most ${DOCUMENT_LIMITS.rows} gap intervals.`
          );
        const parsedGaps: TimeGapInterval[] = t.gapIntervals.map((item, i) => {
          const path = `semantics.time.gapIntervals[${i}]`;
          const g = epochRange(
            item,
            path,
            ['start', 'end', 'label'],
            'Expected an ordered epoch-millisecond interval.'
          );
          return {
            start: g.start,
            end: g.end,
            ...(g.label === undefined ? {} : { label: string(g.label, `${path}.label`) })
          };
        });
        gapIntervals = normalizeGapIntervals(parsedGaps, window);
      }
      const field = ref(t.field, 'semantics.time.field', fields);
      if (kind === 'buckets') {
        if (!Number.isSafeInteger(t.intervalMs) || Number(t.intervalMs) < 1)
          fail('semantics.time.intervalMs', 'Expected a positive integer interval.');
        if (
          t.completeThrough !== undefined &&
          (!isEpochMs(t.completeThrough) ||
            (window && (t.completeThrough < window.start || t.completeThrough > window.end)))
        )
          fail('semantics.time.completeThrough', 'Expected a watermark inside the time window.');
        result.semantics.time = {
          kind,
          field,
          intervalMs: Number(t.intervalMs),
          coverage: choice(
            t.coverage,
            ['complete', 'limited', 'unknown'],
            'semantics.time.coverage'
          ),
          ...(t.completeThrough === undefined
            ? {}
            : { completeThrough: Number(t.completeThrough) }),
          ...(window ? { window } : {}),
          ...(t.valueKind === undefined
            ? {}
            : { valueKind: choice(t.valueKind, ['count', 'number'], 'semantics.time.valueKind') }),
          ...(gapIntervals === undefined ? {} : { gapIntervals })
        };
      } else
        result.semantics.time = {
          kind,
          field,
          ...(window ? { window } : {}),
          ...(gapIntervals === undefined ? {} : { gapIntervals })
        };
    }
    if (semantics.provenance !== undefined) {
      const p = object(semantics.provenance, 'semantics.provenance', [
        'kind',
        'scope',
        'approximate',
        'description'
      ]);
      result.semantics.provenance = {
        kind: choice(p.kind, ['rows', 'bins', 'entities'], 'semantics.provenance.kind'),
        scope: choice(p.scope, ['returned', 'sample', 'matching'], 'semantics.provenance.scope'),
        ...(p.approximate === undefined
          ? {}
          : { approximate: boolean(p.approximate, 'semantics.provenance.approximate') }),
        ...(p.description === undefined
          ? {}
          : { description: string(p.description, 'semantics.provenance.description') })
      };
    }
  }
  return result;
}
