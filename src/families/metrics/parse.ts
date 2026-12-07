import {
  fail,
  object,
  text as string,
  choice,
  boolean,
  TEXT_LIMIT
} from '../../data/validation.js';
import type { ChartColorStrategy } from '../../theme/colors.js';
import type { ChartSpec } from './spec.js';
import type { ChartFieldInput, ChartFieldRef, ResultField, ResultSet } from '../../data/result.js';
import { CHART_DATA_TYPES } from '../../data/result.js';
import {
  normalizeGapIntervals,
  type ChartPresentation,
  type QuantityDisplay,
  type ResultSemantics,
  type TimeGapInterval
} from '../../data/semantics.js';

import { parseResultTimestamp } from '../../data/time.js';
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
  /** Short label drawn next to the marker and as the hover heading. */
  label?: string;
  /** Optional hover explanation shown in the tooltip. */
  description?: string;
  /** Visual marker style: vertical line (default) or point marker. */
  kind?: 'line' | 'point';
  /** Optional finite numeric string y-value for point markers. */
  value?: string;
  /** Optional hex color or ScopeDB palette/annotation token. */
  color?: string;
}
export interface ChartOptions<F = ChartFieldRef> {
  interactive?: boolean;
  colorStrategy?: ChartColorStrategy;
  labels?: 'auto' | 'none';
  presentation?: ChartPresentation;
  orientation?: 'vertical' | 'horizontal';
  values?: QuantityDisplay<F>[];
  colors?: Record<string, string>;
  stack?: boolean;
  annotations?: readonly ChartAnnotation[];
  rowSparklines?: Record<string, readonly (string | null)[]>;
  rowLinks?: Record<string, string>;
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
    ['line', 'area', 'bar', 'scatter', 'pie', 'big-number', 'top-list', 'treemap'],
    'spec.visualization'
  );
  const expected =
    visualization === 'scatter'
      ? 'scatter'
      : ['pie', 'top-list', 'treemap'].includes(visualization)
        ? 'distribution'
        : visualization === 'big-number'
          ? 'aggregate'
          : 'axis';
  const kind = expected;
  const roles = {
    axis: ['x', 'y', 'series'],
    scatter: ['x', 'y', 'size', 'color'],
    distribution: ['category', 'value'],
    aggregate: ['values']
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
      'labels',
      'presentation',
      'orientation',
      'values',
      'colors',
      'stack',
      'annotations',
      'rowSparklines',
      'rowLinks'
    ]);
    result.options = {};
    if (options.interactive !== undefined)
      result.options.interactive = boolean(options.interactive, 'options.interactive');
    if (options.colorStrategy !== undefined)
      result.options.colorStrategy = choice(
        options.colorStrategy,
        ['auto', 'consistent', 'ranked', 'semantic'],
        'options.colorStrategy'
      );
    if (options.presentation !== undefined)
      result.options.presentation = choice(
        options.presentation,
        ['full', 'sparkline'],
        'options.presentation'
      );
    if (options.labels !== undefined)
      result.options.labels = choice(options.labels, ['auto', 'none'], 'options.labels');
    if (options.stack !== undefined) result.options.stack = boolean(options.stack, 'options.stack');
    if (options.orientation !== undefined)
      result.options.orientation = choice(
        options.orientation,
        ['vertical', 'horizontal'],
        'options.orientation'
      );
    if (options.values !== undefined) {
      if (!Array.isArray(options.values) || options.values.length > fields.length)
        fail('options.values', 'Expected a bounded display list.');
      result.options.values = options.values.map((value, i) => {
        const path = `options.values[${i}]`,
          item = object(value, path, ['field', 'divisor', 'unit', 'decimals']),
          divisor = string(item.divisor, `${path}.divisor`);
        if (!/^[1-9]\d*$/.test(divisor) || !Number.isFinite(Number(divisor)))
          fail(`${path}.divisor`, 'Expected a finite positive integer string.');
        if (
          item.decimals !== undefined &&
          (!Number.isInteger(item.decimals) ||
            Number(item.decimals) < 0 ||
            Number(item.decimals) > 8)
        )
          fail(`${path}.decimals`, 'Expected an integer between 0 and 8.');
        return {
          field: ref(item.field, `${path}.field`, fields),
          divisor,
          ...(item.unit === undefined ? {} : { unit: string(item.unit, `${path}.unit`) }),
          ...(item.decimals === undefined ? {} : { decimals: Number(item.decimals) })
        };
      });
    }
    if (options.colors !== undefined) {
      const colors = object(options.colors, 'options.colors');
      if (Object.keys(colors).length > DOCUMENT_LIMITS.rows)
        fail('options.colors', 'Too many colors.');
      result.options.colors = Object.fromEntries(
        Object.entries(colors).map(([name, value]) => {
          string(name, 'options.colors');
          const paint = string(value, `options.colors.${name}`);
          // JSON paints are colors, never URLs or arbitrary CSS fragments.
          const hex = /^#[\da-f]{3,8}$/i.test(paint) && [4, 5, 7, 9].includes(paint.length);
          const token =
            /^var\(--color-chart-(?:series-(?:[1-9]|10)|semantic-(?:info|success|warning|error|critical|debug|trace|unknown))(?:-line)?\)$/.test(
              paint
            );
          if (!hex && !token)
            fail(`options.colors.${name}`, 'Expected a hex color or a ScopeDB palette token.');
          return [name, paint];
        })
      );
    }
    if (options.annotations !== undefined) {
      if (!Array.isArray(options.annotations) || options.annotations.length > 500)
        fail('options.annotations', 'Expected an array of at most 500 annotations.');
      result.options.annotations = options.annotations.map((entry, i) => {
        const path = `options.annotations[${i}]`;
        const a = object(entry, path, ['time', 'label', 'description', 'kind', 'value', 'color']);
        let time: string | number;
        if (typeof a.time === 'number') {
          if (!Number.isSafeInteger(a.time) || Math.abs(a.time) > 8.64e15)
            fail(`${path}.time`, 'Expected a valid timestamp string or epoch milliseconds.');
          time = a.time;
        } else if (typeof a.time === 'string') {
          const text = string(a.time, `${path}.time`, true);
          if (parseResultTimestamp(text) === null)
            fail(`${path}.time`, 'Expected a valid timestamp string or epoch milliseconds.');
          time = text;
        } else {
          fail(`${path}.time`, 'Expected a valid timestamp string or epoch milliseconds.');
        }
        let value: string | undefined;
        if (a.value !== undefined) {
          value = string(a.value, `${path}.value`, true);
          if (!value.trim() || !Number.isFinite(Number(value)))
            fail(`${path}.value`, 'Expected a finite numeric string.');
        }
        let color: string | undefined;
        if (a.color !== undefined) {
          color = string(a.color, `${path}.color`, true);
          const hex = /^#[\da-f]{3,8}$/i.test(color) && [4, 5, 7, 9].includes(color.length);
          const token =
            /^var\(--(?:color-chart-(?:series-(?:[1-9]|10)|semantic-(?:info|success|warning|error|critical|debug|trace|unknown))(?:-line)?|color-chart-(?:annotation|warning)|color-text-(?:brand|danger))\)$/.test(
              color
            );
          if (!hex && !token)
            fail(`${path}.color`, 'Expected a hex color or a ScopeDB palette token.');
        }
        return {
          time,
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
      const sparklines = object(options.rowSparklines, 'options.rowSparklines');
      if (Object.keys(sparklines).length > DOCUMENT_LIMITS.rows)
        fail('options.rowSparklines', 'Too many row sparklines.');
      result.options.rowSparklines = Object.fromEntries(
        Object.entries(sparklines).map(([name, list]) => {
          string(name, 'options.rowSparklines');
          const path = `options.rowSparklines.${name}`;
          if (!Array.isArray(list) || list.length > 500)
            fail(path, 'Expected an array of at most 500 sparkline values.');
          return [
            name,
            list.map((cell, i) => {
              if (cell === null) return null;
              const cellPath = `${path}[${i}]`;
              const val = string(cell, cellPath, true);
              if (!val.trim() || !Number.isFinite(Number(val)))
                fail(cellPath, 'Expected a finite numeric string or null.');
              return val;
            })
          ];
        })
      );
    }
    if (options.rowLinks !== undefined) {
      const links = object(options.rowLinks, 'options.rowLinks');
      if (Object.keys(links).length > DOCUMENT_LIMITS.rows)
        fail('options.rowLinks', 'Too many row links.');
      result.options.rowLinks = Object.fromEntries(
        Object.entries(links).map(([name, value]) => {
          string(name, 'options.rowLinks');
          const path = `options.rowLinks.${name}`;
          const href = string(value, path, true);
          if (!isSafeRowHref(href))
            fail(
              path,
              'Expected an http(s) URL or a same-origin site-relative path starting with /.'
            );
          return [name, href];
        })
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
      let window: { start: number; end: number } | undefined;
      if (t.window !== undefined) {
        const w = object(t.window, 'semantics.time.window', ['start', 'end']);
        if (
          !Number.isSafeInteger(w.start) ||
          !Number.isSafeInteger(w.end) ||
          Number(w.start) >= Number(w.end) ||
          Math.abs(Number(w.start)) > 8.64e15 ||
          Math.abs(Number(w.end)) > 8.64e15
        )
          fail('semantics.time.window', 'Expected an ordered epoch-millisecond window.');
        window = { start: Number(w.start), end: Number(w.end) };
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
          const g = object(item, path, ['start', 'end', 'label']);
          if (
            !Number.isSafeInteger(g.start) ||
            !Number.isSafeInteger(g.end) ||
            Number(g.start) >= Number(g.end) ||
            Math.abs(Number(g.start)) > 8.64e15 ||
            Math.abs(Number(g.end)) > 8.64e15
          )
            fail(path, 'Expected an ordered epoch-millisecond interval.');
          return {
            start: Number(g.start),
            end: Number(g.end),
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
          (!Number.isSafeInteger(t.completeThrough) ||
            Math.abs(Number(t.completeThrough)) > 8.64e15 ||
            (window &&
              (Number(t.completeThrough) < window.start || Number(t.completeThrough) > window.end)))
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
