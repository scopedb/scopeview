import { ChartValidationError, choice, fail, object, text } from '../data/validation.js';
import type { LegendColumn } from '../families/component-options.js';
import {
  DOCUMENT_LIMITS,
  parseChartOptions,
  parseMetricSpec,
  ref
} from '../families/metrics/parse.js';
import type { ViewChartOptions, ViewLegendOption, ViewNode, ViewSpec } from './types.js';

const VIEW_CHART_OPTION_KEYS = [
  'colorStrategy',
  'colorScale',
  'midpoint',
  'lowSampleThreshold',
  'labels',
  'orientation',
  'colors',
  'stack',
  'annotations',
  'seriesOrder',
  'seriesLimit',
  'thresholds',
  'seriesMarks',
  'compare',
  'yAxis',
  'timeZone',
  'waterfallTotals',
  'waterfallPolarity',
  'locale'
] as const;

const LEGEND_COLUMNS: readonly LegendColumn[] = ['last', 'avg', 'sum', 'min', 'max'];

export function within<T>(path: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ChartValidationError)
      fail(`${path}.${error.path}`, error.message.slice(error.path.length + 2));
    throw error;
  }
}

function parseLegend(value: unknown, path: string): ViewLegendOption {
  if (typeof value === 'boolean') return value;
  if (!Array.isArray(value) || !value.length || value.length > LEGEND_COLUMNS.length)
    fail(path, 'Expected a boolean or nonempty legend summary list.');
  const seen = new Set<LegendColumn>();
  return value.map((item, i) => {
    const col = choice(item, LEGEND_COLUMNS, `${path}[${i}]`);
    if (seen.has(col)) fail(`${path}[${i}]`, 'Duplicate legend summary column.');
    seen.add(col);
    return col;
  });
}

function parseSpan(value: unknown, path: string, gridColumns?: number): number {
  if (gridColumns === undefined) fail(path, 'Span requires a direct grid parent.');
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > gridColumns)
    fail(path, `Expected an integer between 1 and ${gridColumns}.`);
  return value as number;
}

/** Validate external input before resolving source aliases. Never retain caller objects. */
export function parseViewSpec(value: unknown): ViewSpec {
  const spec = object(value, 'view', ['version', 'root']);
  if (spec.version !== 1) fail('view.version', 'Expected version 1.');
  const ids = new Set<string>();
  function visit(input: unknown, path: string, depth: number, gridColumns?: number): ViewNode {
    if (depth > 8 || ids.size >= 64) fail(path, 'A view supports at most 64 nodes and 8 levels.');
    const n = object(input, path);
    const kind = choice(n.kind, ['group', 'grid', 'chart', 'table', 'text'], `${path}.kind`);
    const id = text(n.id, `${path}.id`, true);
    if (ids.has(id)) fail(`${path}.id`, 'Duplicate node id.');
    ids.add(id);
    const span = n.span === undefined ? undefined : parseSpan(n.span, `${path}.span`, gridColumns);
    const withSpan = span === undefined ? {} : { span };
    if (kind === 'group') {
      object(n, path, ['kind', 'id', 'direction', 'children', 'span']);
      const direction = choice(n.direction, ['row', 'column'], `${path}.direction`);
      if (!Array.isArray(n.children) || !n.children.length || n.children.length > 64)
        fail(`${path}.children`, 'Expected 1–64 children.');
      return {
        id,
        kind,
        direction,
        ...withSpan,
        children: Array.from(n.children, (child, i) =>
          visit(child, `${path}.children[${i}]`, depth + 1)
        )
      };
    }
    if (kind === 'grid') {
      object(n, path, ['kind', 'id', 'columns', 'children', 'span']);
      const columns = n.columns === undefined ? 12 : n.columns;
      if (!Number.isInteger(columns) || (columns as number) < 1 || (columns as number) > 12)
        fail(`${path}.columns`, 'Expected an integer between 1 and 12.');
      if (!Array.isArray(n.children) || !n.children.length || n.children.length > 64)
        fail(`${path}.children`, 'Expected 1–64 children.');
      return {
        id,
        kind,
        ...(n.columns === undefined ? {} : { columns: columns as number }),
        ...withSpan,
        children: Array.from(n.children, (child, i) =>
          visit(child, `${path}.children[${i}]`, depth + 1, columns as number)
        )
      };
    }
    if (kind === 'text') {
      object(n, path, ['kind', 'id', 'text', 'span']);
      return { id, kind, text: text(n.text, `${path}.text`), ...withSpan };
    }
    object(
      n,
      path,
      kind === 'chart'
        ? [
            'kind',
            'id',
            'source',
            'linkTime',
            'spec',
            'title',
            'description',
            'height',
            'legend',
            'options',
            'span'
          ]
        : [
            'kind',
            'id',
            'source',
            'linkTime',
            'fields',
            'barFields',
            'title',
            'description',
            'span'
          ]
    );
    const source = text(n.source, `${path}.source`, true);
    const common = {
      id,
      source,
      ...withSpan,
      ...(n.linkTime === undefined ? {} : { linkTime: text(n.linkTime, `${path}.linkTime`, true) }),
      ...(n.title === undefined ? {} : { title: text(n.title, `${path}.title`) }),
      ...(n.description === undefined
        ? {}
        : { description: text(n.description, `${path}.description`) })
    };
    if (kind === 'chart') {
      if (
        n.height !== undefined &&
        (!Number.isInteger(n.height) || (n.height as number) < 96 || (n.height as number) > 1200)
      )
        fail(`${path}.height`, 'Expected an integer height between 96 and 1200.');
      const legend = n.legend === undefined ? undefined : parseLegend(n.legend, `${path}.legend`);
      let options: ViewChartOptions | undefined;
      if (n.options !== undefined) {
        object(n.options, `${path}.options`, VIEW_CHART_OPTION_KEYS);
        options = within(path, () => parseChartOptions(n.options)) as ViewChartOptions;
      }
      return {
        ...common,
        kind,
        spec: within(path, () => parseMetricSpec(n.spec)),
        ...(n.height === undefined ? {} : { height: n.height as number }),
        ...(legend === undefined ? {} : { legend }),
        ...(options === undefined ? {} : { options })
      };
    }
    if (!Array.isArray(n.fields) || !n.fields.length || n.fields.length > DOCUMENT_LIMITS.columns)
      fail(`${path}.fields`, 'Expected a nonempty field list.');
    const fields = Array.from(n.fields, (field, i) => ref(field, `${path}.fields[${i}]`));
    let barFields: ReturnType<typeof ref>[] | undefined;
    if (n.barFields !== undefined) {
      if (!Array.isArray(n.barFields) || n.barFields.length > DOCUMENT_LIMITS.columns)
        fail(`${path}.barFields`, 'Expected a bounded field list.');
      barFields = Array.from(n.barFields, (field, i) => ref(field, `${path}.barFields[${i}]`));
    }
    return {
      ...common,
      kind,
      fields,
      ...(barFields === undefined ? {} : { barFields })
    };
  }
  return { version: 1, root: visit(spec.root, 'root', 1) };
}
