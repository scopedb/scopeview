import {
  ABSENCE_ARIA_MISSING,
  ABSENCE_ARIA_NULL,
  ABSENCE_EMPTY,
  ABSENCE_LOADING,
  ABSENCE_MISSING,
  ABSENCE_NULL
} from '../data/absence.js';
import { formatDateTime, resolveTimeZone } from '../data/date-time.js';
import { NON_FINITE_TEXT, resolveLocale } from '../data/number-format.js';
import { resolveUnitFamily } from '../data/unit-format.js';
import { formatMetricQuantity as formatQuantity } from '../families/metrics/quantity.js';
import {
  CHART_DATA_TYPES,
  type ChartDataType,
  type ChartFieldInput,
  type ResultField,
  type ResultRow,
  type ResultSet
} from '../data/result.js';
import type { QuantityDisplay } from '../data/semantics.js';
import {
  isScalarNumberString,
  normalizeSparklineSpec,
  parseSafeColor,
  parseSparklineInput,
  type SparklineInput,
  type SparklineSpec,
  toSparklineLineColor
} from '../data/sparkline.js';
import { parseResultTimestamp } from '../data/time.js';
import { boolean, choice, fail, object, text } from '../data/validation.js';
import { resolveAutoSemanticFamily, type SemanticFamily, semanticPaint } from '../theme/colors.js';
import baseTokens from '../theme/headless-tokens.css?inline';
import scalarTokens from '../theme/scalar-tokens.css?inline';
import styles from '../theme/table.css?inline';
import { node } from '../ui/dom.js';
import { renderSparklineSvg } from '../ui/sparkline.js';
import { type ChartTheme, type ChartView, ViewHost } from './host.js';

export type { ChartTheme, ChartView, ThemeConfig, ThemeMode } from './host.js';

/** Column bindings. Field names must be unique; use references for duplicate names. */
export interface TableEncoding<F = ChartFieldInput> {
  /** Ordered visible columns; all result fields when omitted. */
  columns?: readonly F[];
  /** Numeric columns drawn with a proportional meter behind the exact reading. */
  barFields?: readonly F[];
  /** Entity column matching row sparklines, links and colors; the first string column by default. */
  keyField?: F;
}
/** Data-bound presentation, accepted on the document or the view options. */
export interface TableOptions {
  values?: readonly QuantityDisplay<ChartFieldInput>[];
  /** Key value → hex color or ScopeView palette token. */
  colors?: Readonly<Record<string, string>>;
  /** Key value → inline trend. */
  rowSparklines?: Readonly<Record<string, SparklineInput>>;
  /** Key value → http(s) URL or same-origin path starting with `/`. */
  rowLinks?: Readonly<Record<string, string>>;
  locale?: string;
  timeZone?: string;
  /** Sorting, row focus, selection and links. Default true. */
  interactive?: boolean;
}
export interface TableDocumentInput {
  version?: 1;
  visualization?: 'table';
  /** Accessible table name. Visible titles belong to the host. */
  title?: string;
  data: ResultSet;
  encoding?: TableEncoding;
  options?: TableOptions;
}
export type TableViewInput = TableDocumentInput;
export interface TableRowTarget {
  /** Source row position, independent of the current sort. */
  index: number;
  key: string | null;
  row: ResultRow;
  href?: string;
}
export interface TableViewOptions extends TableOptions {
  theme?: ChartTheme;
  loading?: boolean;
  refreshing?: boolean;
  error?: string | null;
  onInspect?(target: TableRowTarget | null): void;
  onSelect?(target: TableRowTarget | null): void;
  /** Replaces default navigation: same-origin paths assign, URLs open a new tab. */
  onNavigate?(href: string, target: TableRowTarget): void;
}
export type TableSortDirection = 'descending' | 'ascending' | 'none';
export interface TableColumn {
  /** Source column position. */
  index: number;
  field: ResultField;
  bar: boolean;
  /** Largest finite magnitude, scaling bar meters. */
  max: number;
  display?: Omit<QuantityDisplay, 'field'>;
  semantic: SemanticFamily | null;
}
/** A validated table. Build it with `buildTableModel`. */
export interface TableViewModel {
  title?: string;
  rows: readonly ResultRow[];
  columns: readonly TableColumn[];
  /** Source key column position, or -1. */
  key: number;
  locale: string;
  timeZone?: string;
  interactive: boolean;
  colors: Readonly<Record<string, string>>;
  sparklines: Readonly<Record<string, SparklineSpec>>;
  links: Readonly<Record<string, string>>;
}

const DATA_KEYS = [
  'values',
  'colors',
  'rowSparklines',
  'rowLinks',
  'locale',
  'timeZone',
  'interactive'
] as const;
const VIEW_KEYS = [
  ...DATA_KEYS,
  'theme',
  'loading',
  'refreshing',
  'error',
  'onInspect',
  'onSelect',
  'onNavigate'
];
const ORIGIN = 'https://scopeview.invalid';

function safeHref(href: string): boolean {
  // Reject whitespace, quotes, backslashes and control characters before URL parsing.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are rejected.
  if (/[\s"'<>\\\u0000-\u001f\u007f]/.test(href) || href.startsWith('//')) return false;
  try {
    const url = new URL(href, ORIGIN);
    return href.startsWith('/')
      ? url.origin === ORIGIN
      : /^https?:\/\//i.test(href) && /^https?:$/.test(url.protocol);
  } catch {
    return false;
  }
}

function fieldIndex(fields: readonly ResultField[], value: unknown, path: string): number {
  let name: string,
    type: ChartDataType | undefined,
    occurrence = 0;
  if (typeof value === 'string') name = value;
  else {
    const r = object(value, path, ['name', 'data_type', 'occurrence'], 'a field name or reference');
    name = text(r.name, `${path}.name`);
    type = choice(r.data_type, CHART_DATA_TYPES, `${path}.data_type`);
    occurrence = r.occurrence as number;
    if (!Number.isSafeInteger(occurrence) || occurrence < 0)
      fail(`${path}.occurrence`, 'Expected a non-negative integer.');
  }
  const matches = fields.flatMap((field, i) =>
    field.name === name && (!type || field.data_type === type) ? [i] : []
  );
  if (!type && matches.length > 1)
    fail(path, `Several fields are named “${name}”. Use a field reference.`);
  if (matches[occurrence] === undefined) fail(path, `The field “${name}” is not available.`);
  return matches[occurrence];
}

function record<T>(value: unknown, path: string, parse: (entry: unknown, path: string) => T) {
  const out: Record<string, T> = Object.create(null);
  if (value !== undefined)
    for (const [key, entry] of Object.entries(object(value, path)))
      out[key] = parse(entry, `${path}.${key}`);
  return out;
}

/** Validate a table document plus data-bound view options; view options win. */
export function buildTableModel(input: unknown, viewOptions: TableOptions = {}): TableViewModel {
  const doc = object(input, 'document', [
    'version',
    'visualization',
    'title',
    'data',
    'encoding',
    'options'
  ]);
  if (doc.version !== undefined && doc.version !== 1)
    fail('version', 'Only document version 1 is supported.');
  if (doc.visualization !== undefined) choice(doc.visualization, ['table'], 'visualization');
  const data = object(doc.data, 'data', ['fields', 'rows']);
  if (!Array.isArray(data.fields) || !data.fields.length || data.fields.length > 64)
    fail('data.fields', 'Expected 1–64 columns.');
  const fields: ResultField[] = data.fields.map((value, i) => {
    const field = object(value, `data.fields[${i}]`, ['name', 'data_type']);
    return {
      name: text(field.name, `data.fields[${i}].name`),
      data_type: choice(field.data_type, CHART_DATA_TYPES, `data.fields[${i}].data_type`)
    };
  });
  if (!Array.isArray(data.rows) || data.rows.length > 10_000)
    fail('data.rows', 'Expected at most 10000 rows.');
  const rows: ResultRow[] = data.rows.map((row, r) => {
    if (!Array.isArray(row) || row.length !== fields.length)
      fail(`data.rows[${r}]`, `Expected ${fields.length} cells.`);
    return row.map((cell, c) => {
      const path = `data.rows[${r}][${c}]`,
        type = fields[c].data_type;
      if (cell === null) return null;
      text(cell, path);
      if (type === 'number' && !isScalarNumberString(cell) && !NON_FINITE_TEXT.test(cell))
        fail(path, 'Expected a numeric string or null.');
      if (type === 'timestamp' && parseResultTimestamp(cell) === null)
        fail(path, 'Expected a timestamp or null.');
      return cell as string;
    });
  });

  const encoding = object(doc.encoding ?? {}, 'encoding', ['columns', 'barFields', 'keyField']);
  const list = (value: unknown, path: string) => {
    if (!Array.isArray(value)) fail(path, 'Expected a field list.');
    return value.map((entry, i) => fieldIndex(fields, entry, `${path}[${i}]`));
  };
  const visible =
    encoding.columns === undefined
      ? fields.map((_, i) => i)
      : list(encoding.columns, 'encoding.columns');
  if (!visible.length) fail('encoding.columns', 'Expected a nonempty field list.');
  const bars = new Set(
    encoding.barFields === undefined ? [] : list(encoding.barFields, 'encoding.barFields')
  );
  for (const i of bars)
    if (fields[i].data_type !== 'number') fail('encoding.barFields', 'Expected numeric fields.');
  const key =
    encoding.keyField === undefined
      ? fields.findIndex((field) => field.data_type === 'string')
      : fieldIndex(fields, encoding.keyField, 'encoding.keyField');

  const options: Record<string, unknown> =
    doc.options === undefined ? {} : { ...object(doc.options, 'options', DATA_KEYS) };
  for (const name of DATA_KEYS)
    if (viewOptions[name] !== undefined) options[name] = viewOptions[name];
  const displays = new Map<number, Omit<QuantityDisplay, 'field'>>();
  if (options.values !== undefined) {
    if (!Array.isArray(options.values)) fail('options.values', 'Expected a list.');
    options.values.forEach((value, i) => {
      const path = `options.values[${i}]`;
      const { field, ...display } = object(value, path, [
        'field',
        'divisor',
        'unit',
        'decimals',
        'unitFamily'
      ]);
      if (display.divisor === undefined && display.unitFamily === undefined)
        fail(path, 'Expected divisor or unitFamily.');
      if (display.divisor !== undefined && display.unitFamily !== undefined)
        fail(path, 'Specify either divisor or unitFamily, not both.');
      if (display.divisor !== undefined && typeof display.divisor !== 'string')
        fail(path, 'Invalid quantity display.');
      if (display.unitFamily !== undefined) {
        resolveUnitFamily(display.unitFamily, `${path}.unitFamily`);
        if (display.unit !== undefined)
          fail(`${path}.unit`, 'unitFamily selects units automatically.');
      }
      if (
        (display.unit !== undefined && typeof display.unit !== 'string') ||
        (display.decimals !== undefined && typeof display.decimals !== 'number')
      )
        fail(path, 'Invalid quantity display.');
      formatQuantity('0', display as Omit<QuantityDisplay, 'field'>);
      displays.set(
        fieldIndex(fields, field, `${path}.field`),
        display as unknown as QuantityDisplay
      );
    });
  }
  const timeZone = resolveTimeZone(options.timeZone, 'options.timeZone');

  return {
    ...(doc.title === undefined ? {} : { title: text(doc.title, 'title') }),
    rows,
    columns: visible.map((index) => {
      const field = fields[index],
        bar = bars.has(index);
      const values = rows.map((row) => row[index]);
      let max = 0;
      for (const value of bar ? values : []) {
        const size = Math.abs(Number(value));
        if (value !== null && Number.isFinite(size) && size > max) max = size;
      }
      return {
        index,
        field,
        bar,
        max,
        display: displays.get(index),
        semantic:
          field.data_type === 'string' ? resolveAutoSemanticFamily(field.name, values) : null
      };
    }),
    key,
    locale: resolveLocale(options.locale, 'options.locale'),
    ...(timeZone ? { timeZone } : {}),
    interactive:
      options.interactive === undefined
        ? true
        : boolean(options.interactive, 'options.interactive'),
    colors: record(options.colors, 'options.colors', (value, path) => parseSafeColor(value, path)),
    sparklines: record(options.rowSparklines, 'options.rowSparklines', (value, path) =>
      normalizeSparklineSpec(parseSparklineInput(value, path))
    ),
    links: record(options.rowLinks, 'options.rowLinks', (value, path) => {
      const href = text(value, path, true);
      if (!safeHref(href))
        fail(path, 'Expected an http(s) URL or a same-origin path starting with /.');
      return href;
    })
  };
}

const INTEGER = /^[+-]?\d+$/;
/** Exact integers stay BigInt; NULL and non-finite readings return null. */
function sortValue(type: ChartDataType, raw: string | null): string | number | bigint | null {
  if (raw === null || type === 'string') return raw;
  if (type === 'timestamp') return parseResultTimestamp(raw);
  if (INTEGER.test(raw)) return BigInt(raw);
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Source row positions in display order. NULLs stay last; ties keep source order. */
export function sortTableRows(
  rows: readonly ResultRow[],
  column: Pick<TableColumn, 'index' | 'field'>,
  direction: TableSortDirection,
  locale?: string
): number[] {
  const order = rows.map((_, i) => i);
  if (direction === 'none') return order;
  const sign = direction === 'ascending' ? 1 : -1;
  const keys = rows.map((row) => sortValue(column.field.data_type, row[column.index]));
  return order.sort((i, j) => {
    const a = keys[i],
      b = keys[j];
    if (a === null || b === null) return a === b ? i - j : a === null ? 1 : -1;
    const order =
      typeof a === 'string'
        ? a.localeCompare(b as string, locale)
        : a < (b as number)
          ? -1
          : a > (b as number)
            ? 1
            : 0;
    return order * sign || i - j;
  });
}

function muted(value: string, label: string) {
  const span = node('span', 'null', value);
  span.setAttribute('aria-label', label);
  return span;
}
function tone(className: string, color: string) {
  const span = node('span', className);
  span.style.setProperty('--tone', color);
  span.setAttribute('aria-hidden', 'true');
  return span;
}
const NEXT: Record<TableSortDirection, TableSortDirection> = {
  none: 'descending',
  descending: 'ascending',
  ascending: 'none'
};

/** Semantic HTML table with exact readings. No Canvas, observer or layout runtime. */
export class TableView extends ViewHost implements ChartView {
  #model: TableViewModel;
  #options: TableViewOptions;
  #wrap = node('div', 'wrap');
  #table = node('table');
  #status = node('div', 'status');
  #rows: HTMLTableRowElement[] = [];
  #buttons: HTMLButtonElement[] = [];
  #sort: { index: number; direction: TableSortDirection } | null = null;
  #selected: number | null = null;
  #inspected: number | null = null;
  #focus = 0;
  #loading: boolean;
  #refreshing: boolean;
  #error: string | null;

  constructor(host: HTMLElement, model: TableViewModel, options: TableViewOptions = {}) {
    object(options, 'options', VIEW_KEYS);
    for (const name of ['onInspect', 'onSelect', 'onNavigate'] as const)
      if (options[name] !== undefined && typeof options[name] !== 'function')
        fail(`options.${name}`, 'Expected a callback.');
    super(host, styles, baseTokens + scalarTokens, options.theme);
    this.element.classList.add('scopeview-table');
    this.#model = model;
    this.#options = options;
    this.#loading = options.loading === true;
    this.#refreshing = options.refreshing === true;
    this.#error = options.error ? String(options.error) : null;
    this.#wrap.append(this.#table);
    this.root.append(this.#wrap, this.#status);
    this.#render();
  }
  /** Validate and replace the table document. Sort survives while its column stays visible. */
  update(document: unknown) {
    const next = buildTableModel(document, this.#options);
    this.assertActive();
    this.#model = next;
    if (this.#sort && !next.columns.some((column) => column.index === this.#sort!.index))
      this.#sort = null;
    this.#selected = null;
    this.#inspect(null);
    this.#render();
  }
  get sort() {
    return this.#sort;
  }
  get loading() {
    return this.#loading;
  }
  set loading(value: boolean) {
    this.#loading = Boolean(value);
    this.#sync();
  }
  get refreshing() {
    return this.#refreshing;
  }
  set refreshing(value: boolean) {
    this.#refreshing = Boolean(value);
    this.#sync();
  }
  get error() {
    return this.#error;
  }
  set error(value: string | null) {
    this.#error = value ? String(value) : null;
    this.#sync();
  }
  #target(index: number): TableRowTarget {
    const { rows, key, links } = this.#model,
      row = rows[index],
      name = key < 0 ? null : row[key];
    const href = name === null || !this.#model.interactive ? undefined : links[name];
    return { index, key: name, row, ...(href ? { href } : {}) };
  }
  #inspect(index: number | null) {
    if (index === this.#inspected) return;
    this.#inspected = index;
    this.#options.onInspect?.(index === null ? null : this.#target(index));
  }
  #activate(index: number) {
    const target = this.#target(index);
    if (target.href) {
      if (this.#options.onNavigate) this.#options.onNavigate(target.href, target);
      else if (target.href.startsWith('/')) window.location.assign(target.href);
      else window.open(target.href, '_blank', 'noopener,noreferrer');
      return;
    }
    this.#selected = this.#selected === index ? null : index;
    for (const row of this.#rows)
      row.toggleAttribute('data-selected', Number(row.dataset.row) === this.#selected);
    this.#options.onSelect?.(this.#selected === null ? null : target);
  }
  #move(position: number) {
    const rows = this.#rows;
    if (!rows.length) return;
    this.#focus = Math.max(0, Math.min(rows.length - 1, position));
    rows.forEach((row, i) => {
      row.tabIndex = i === this.#focus ? 0 : -1;
    });
    rows[this.#focus].focus();
  }
  #render() {
    const m = this.#model,
      interactive = m.interactive,
      sort = this.#sort;
    const trend =
      m.key >= 0 && m.rows.some((row) => row[m.key] !== null && row[m.key]! in m.sparklines);
    const head = node('tr'),
      buttons: HTMLButtonElement[] = [];
    for (const column of m.columns) {
      const th = node('th', column.field.data_type === 'number' ? 'num' : '');
      th.scope = 'col';
      if (!interactive) th.textContent = column.field.name;
      else {
        const direction = sort?.index === column.index ? sort.direction : 'none';
        const button = node('button', '', column.field.name);
        button.type = 'button';
        button.append(
          node('span', 'glyph', direction === 'none' ? '' : direction === 'ascending' ? '↑' : '↓')
        );
        button.addEventListener('click', () => {
          const next = NEXT[direction];
          this.#sort = next === 'none' ? null : { index: column.index, direction: next };
          this.#render();
          this.#buttons[buttons.indexOf(button)]?.focus();
        });
        th.setAttribute('aria-sort', direction);
        th.append(button);
        buttons.push(button);
      }
      head.append(th);
    }
    if (trend) head.append(node('th', '', 'Trend'));
    this.#buttons = buttons;
    const order = sort
      ? sortTableRows(
          m.rows,
          m.columns.find((c) => c.index === sort.index)!,
          sort.direction,
          m.locale
        )
      : m.rows.map((_, i) => i);
    this.#focus = Math.min(this.#focus, Math.max(0, order.length - 1));
    this.#rows = order.map((index, position) => this.#row(index, position, trend));
    const thead = node('thead'),
      tbody = node('tbody');
    thead.append(head);
    tbody.append(...this.#rows);
    this.#table.replaceChildren(thead, tbody);
    if (m.title) this.#table.setAttribute('aria-label', m.title);
    else this.#table.removeAttribute('aria-label');
    this.#sync();
  }
  #row(index: number, position: number, trend: boolean) {
    const m = this.#model,
      tr = node('tr'),
      target = this.#target(index),
      key = target.key;
    tr.dataset.row = String(index);
    if (this.#selected === index) tr.toggleAttribute('data-selected', true);
    for (const column of m.columns) {
      const raw = target.row[column.index],
        type = column.field.data_type;
      const td = node('td', type === 'number' ? 'num' : type === 'timestamp' ? 'time' : '');
      if (raw === null) td.append(muted(ABSENCE_NULL, ABSENCE_ARIA_NULL));
      else if (type === 'number') {
        const size = Math.abs(Number(raw));
        if (!Number.isFinite(size)) td.append(muted(ABSENCE_MISSING, ABSENCE_ARIA_MISSING));
        else td.textContent = formatQuantity(raw, column.display, m.locale);
        td.title = raw;
        if (column.bar && column.max > 0 && size > 0 && Number.isFinite(size)) {
          td.className += ' bar';
          td.style.setProperty('--bar', `${+((size / column.max) * 100).toFixed(2)}%`);
        }
      } else if (type === 'timestamp') {
        td.textContent = formatDateTime(parseResultTimestamp(raw)!, m.timeZone);
        td.title = raw;
      } else {
        if (column.index === m.key && m.colors[raw]) td.append(tone('swatch', m.colors[raw]));
        if (column.semantic) td.append(tone('dot', semanticPaint(raw, column.semantic).lineColor));
        td.append(raw);
      }
      if (column.index === m.key && target.href) {
        const glyph = node('span', 'link', ' ↗');
        glyph.setAttribute('aria-label', 'link');
        td.append(glyph);
      }
      tr.append(td);
    }
    if (trend) {
      const td = node('td'),
        spec = key === null ? undefined : m.sparklines[key];
      if (!spec) td.append(muted(ABSENCE_MISSING, ABSENCE_ARIA_MISSING));
      else {
        const color = spec.color ?? (m.colors[key!] && toSparklineLineColor(m.colors[key!]));
        td.append(renderSparklineSvg(color ? { ...spec, color } : spec, undefined, m.locale));
      }
      tr.append(td);
    }
    if (m.interactive) {
      const signal = this.events.signal;
      if (target.href) tr.dataset.href = target.href;
      tr.tabIndex = position === this.#focus ? 0 : -1;
      tr.addEventListener('click', () => this.#activate(index), { signal });
      tr.addEventListener('pointerenter', () => this.#inspect(index), { signal });
      tr.addEventListener('pointerleave', () => this.#inspect(null), { signal });
      tr.addEventListener(
        'focus',
        () => {
          this.#focus = this.#rows.indexOf(tr);
          this.#inspect(index);
        },
        { signal }
      );
      tr.addEventListener(
        'blur',
        (event) => {
          if (!this.#rows.includes((event as FocusEvent).relatedTarget as HTMLTableRowElement))
            this.#inspect(null);
        },
        { signal }
      );
      tr.addEventListener(
        'keydown',
        (event) => {
          const at = this.#rows.indexOf(tr),
            key = event.key;
          if (key === 'Enter' || key === ' ') this.#activate(index);
          else if (key === 'ArrowDown') this.#move(at + 1);
          else if (key === 'ArrowUp') this.#move(at - 1);
          else if (key === 'Home') this.#move(0);
          else if (key === 'End') this.#move(this.#rows.length - 1);
          else return;
          event.preventDefault();
        },
        { signal }
      );
    }
    return tr;
  }
  #sync() {
    const error = this.#error,
      loading = !error && this.#loading,
      refreshing = !error && !loading && this.#refreshing;
    const message =
      error ?? (loading ? ABSENCE_LOADING : this.#model.rows.length ? null : ABSENCE_EMPTY);
    this.element.dataset.state = error ? 'error' : loading ? 'loading' : 'ready';
    this.element.toggleAttribute('data-refreshing', refreshing);
    this.#wrap.setAttribute('aria-busy', String(loading || refreshing));
    this.#wrap.hidden = message !== null;
    this.#status.hidden = message === null;
    this.#status.textContent = message ?? '';
    this.#status.className = `status ${error ? 'error' : loading ? 'loading' : 'empty'}`;
    this.#status.setAttribute('role', error ? 'alert' : 'status');
    if (message) this.#inspect(null);
  }
}

/** Render a validated model; `update()` accepts a new table document. */
export function renderTableView(
  host: HTMLElement,
  model: TableViewModel,
  options: TableViewOptions = {}
): TableView {
  return new TableView(host, model, options);
}
