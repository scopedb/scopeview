import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTable } from '../../../src/chart-table.js';
import {
  buildTableModel,
  sortTableRows,
  type TableDocumentInput,
  type TableView
} from '../../../src/views/table.js';

/** Minimal DOM: the table view needs elements, attributes, events and focus only. */
type Listener = (event: FakeEvent) => void;
interface FakeEvent {
  type: string;
  key?: string;
  relatedTarget?: unknown;
  defaultPrevented?: boolean;
  preventDefault(): void;
}
class FakeElement {
  children: (FakeElement | string)[] = [];
  parent: FakeElement | null = null;
  className = '';
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  listeners = new Map<string, { fn: Listener; signal?: AbortSignal }[]>();
  hidden = false;
  title = '';
  type = '';
  scope = '';
  tabIndex = -1;
  #vars = new Map<string, string>();
  style = {
    colorScheme: '',
    setProperty: (name: string, value: string) => this.#vars.set(name, value),
    removeProperty: (name: string) => this.#vars.delete(name),
    getPropertyValue: (name: string) => this.#vars.get(name) ?? ''
  };
  classList = { add: (name: string) => (this.className += ` ${name}`) };
  constructor(readonly tagName: string) {}
  get textContent(): string {
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(value: string) {
    this.children = value ? [value] : [];
  }
  append(...nodes: (FakeElement | string)[]) {
    for (const n of nodes) {
      if (typeof n !== 'string') {
        n.remove();
        n.parent = this;
      }
      this.children.push(n);
    }
  }
  replaceChildren(...nodes: (FakeElement | string)[]) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  toggleAttribute(name: string, force: boolean) {
    if (force) this.attributes.set(name, '');
    else this.attributes.delete(name);
    return force;
  }
  attachShadow() {
    const root = new FakeElement('#shadow');
    root.parent = this;
    this.shadow = root;
    return root;
  }
  shadow?: FakeElement;
  addEventListener(type: string, fn: Listener, options?: { signal?: AbortSignal }) {
    this.listeners.set(type, [
      ...(this.listeners.get(type) ?? []),
      { fn, signal: options?.signal }
    ]);
  }
  dispatch(type: string, init: Partial<FakeEvent> = {}) {
    const event: FakeEvent = {
      type,
      ...init,
      preventDefault() {
        event.defaultPrevented = true;
      }
    };
    for (const { fn, signal } of this.listeners.get(type) ?? []) if (!signal?.aborted) fn(event);
    return event;
  }
  focus() {
    const previous = fakeDocument.activeElement;
    if (previous === this) return;
    fakeDocument.activeElement = this;
    previous?.dispatch('blur', { relatedTarget: this });
    this.dispatch('focus');
  }
  click() {
    this.dispatch('click');
  }
  all(tag: string): FakeElement[] {
    const own = this.shadow ? [this.shadow] : [];
    return [...this.children, ...own].flatMap((c) =>
      typeof c === 'string' ? [] : [...(c.tagName === tag ? [c] : []), ...c.all(tag)]
    );
  }
}
const fakeDocument = {
  activeElement: null as FakeElement | null,
  createElement: (tag: string) => new FakeElement(tag),
  createElementNS: (_ns: string, tag: string) => new FakeElement(tag)
};

const navigation = { assign: vi.fn(), open: vi.fn() };
beforeEach(() => {
  fakeDocument.activeElement = null;
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('window', {
    matchMedia: () => ({ addEventListener() {} }),
    location: { assign: navigation.assign },
    open: navigation.open
  });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  navigation.assign.mockReset();
  navigation.open.mockReset();
});

const services: TableDocumentInput = {
  visualization: 'table',
  title: 'Services',
  data: {
    fields: [
      { name: 'service', data_type: 'string' },
      { name: 'status', data_type: 'string' },
      { name: 'requests', data_type: 'number' },
      { name: 'error_pct', data_type: 'number' },
      { name: 'p95_ns', data_type: 'number' },
      { name: 'deployed_at', data_type: 'timestamp' }
    ],
    rows: [
      ['checkout', 'ok', '1200', '0.5', '182000000', '2026-09-15T14:00:00Z'],
      ['search', 'error', '9007199254740993', '0', null, null],
      ['auth', 'warn', null, '-1.25', '41000000', '2026-09-14T08:30:00Z'],
      ['billing', 'ok', '9007199254740992', '2', '2500000', '2026-09-16T00:00:00Z']
    ]
  },
  encoding: { barFields: ['requests'] }
};

function mount(document: TableDocumentInput = services, options = {}) {
  const host = new FakeElement('div');
  const view = createTable(host as unknown as HTMLElement, document, {
    timeZone: 'UTC',
    values: [{ field: 'p95_ns', divisor: '1000000', unit: 'ms', decimals: 1 }],
    ...options
  }) as TableView;
  const element = host.children[0] as FakeElement;
  const root = element.shadow!;
  const rows = () => root.all('tbody')[0].all('tr');
  const cells = (row: FakeElement) => row.all('td').map((cell) => cell.textContent);
  const status = root.children.find(
    (c) => typeof c !== 'string' && c.className.startsWith('status')
  ) as FakeElement;
  return { host, view, element, root, rows, cells, status };
}

describe('table model', () => {
  it('defaults visible columns, the key field and semantic families', () => {
    const model = buildTableModel(services);
    expect(model.columns.map((c) => c.field.name)).toEqual([
      'service',
      'status',
      'requests',
      'error_pct',
      'p95_ns',
      'deployed_at'
    ]);
    expect(model.key).toBe(0);
    expect(model.columns[1].semantic).toBe('status');
    expect(model.columns[0].semantic).toBeNull();
    expect(model.columns[2]).toMatchObject({ bar: true, max: 2 ** 53 });
    expect(model.interactive).toBe(true);
  });

  it('resolves ordered columns, references and an explicit key field', () => {
    const model = buildTableModel({
      ...services,
      encoding: {
        columns: ['requests', { name: 'service', data_type: 'string', occurrence: 0 }],
        keyField: 'status'
      }
    });
    expect(model.columns.map((c) => c.index)).toEqual([2, 0]);
    expect(model.key).toBe(1);
  });

  it('rejects invalid cells, bindings and unsafe links before rendering', () => {
    const bad =
      (patch: object, options = {}) =>
      () =>
        buildTableModel({ ...services, ...patch } as TableDocumentInput, options);
    expect(
      bad({ data: { fields: [{ name: 'n', data_type: 'number' }], rows: [['abc']] } })
    ).toThrow('data.rows[0][0]');
    expect(bad({ encoding: { columns: ['missing'] } })).toThrow('encoding.columns[0]');
    expect(bad({ encoding: { barFields: ['service'] } })).toThrow('encoding.barFields');
    expect(bad({}, { rowLinks: { checkout: 'javascript:alert(1)' } })).toThrow(
      'options.rowLinks.checkout'
    );
    expect(bad({}, { rowLinks: { checkout: '//evil.example' } })).toThrow('options.rowLinks');
    expect(bad({}, { colors: { checkout: 'red' } })).toThrow('options.colors.checkout');
    expect(bad({ visualization: 'bar' })).toThrow('visualization');
  });
});

describe('table sorting', () => {
  const model = buildTableModel(services);
  const column = (name: string) => model.columns.find((c) => c.field.name === name)!;

  it('compares integers exactly and keeps NULL last in both directions', () => {
    expect(sortTableRows(model.rows, column('requests'), 'descending')).toEqual([1, 3, 0, 2]);
    expect(sortTableRows(model.rows, column('requests'), 'ascending')).toEqual([0, 3, 1, 2]);
  });

  it('sorts decimals numerically, timestamps chronologically and strings by locale', () => {
    expect(sortTableRows(model.rows, column('error_pct'), 'ascending')).toEqual([2, 1, 0, 3]);
    expect(sortTableRows(model.rows, column('deployed_at'), 'ascending')).toEqual([2, 0, 3, 1]);
    expect(sortTableRows(model.rows, column('deployed_at'), 'descending')).toEqual([3, 0, 2, 1]);
    expect(sortTableRows(model.rows, column('service'), 'ascending')).toEqual([2, 3, 0, 1]);
  });

  it('restores source order and keeps ties stable', () => {
    expect(sortTableRows(model.rows, column('requests'), 'none')).toEqual([0, 1, 2, 3]);
    expect(sortTableRows(model.rows, column('status'), 'descending')).toEqual([2, 0, 3, 1]);
    const rows = [['NaN'], ['1'], [null], ['inf'], ['-2']];
    const numeric = { index: 0, field: { name: 'v', data_type: 'number' as const } };
    expect(sortTableRows(rows, numeric, 'descending')).toEqual([1, 4, 0, 2, 3]);
  });
});

describe('table view', () => {
  it('renders exact readings with the absence grammar', () => {
    const { rows, cells, element, root } = mount();
    expect(element.dataset.state).toBe('ready');
    expect(root.all('table')[0].getAttribute('aria-label')).toBe('Services');
    expect(root.all('th').map((th) => th.textContent)).toEqual([
      'service',
      'status',
      'requests',
      'error_pct',
      'p95_ns',
      'deployed_at'
    ]);
    expect(cells(rows()[0])).toEqual([
      'checkout',
      'ok',
      '1,200',
      '0.5',
      '182.0 ms',
      'Sep 15, 2026, 14:00:00 UTC'
    ]);
    expect(cells(rows()[1]).slice(2)).toEqual(['9,007,199,254,740,993', '0', 'NULL', 'NULL']);
    expect(cells(rows()[2])[3]).toBe('−1.25');
    const nullCell = rows()[2].all('td')[2].all('span')[0];
    expect(nullCell.className).toBe('null');
    expect(nullCell.getAttribute('aria-label')).toBe('SQL NULL');
  });

  it('pairs semantic tones with visible text and draws proportional bars', () => {
    const { rows } = mount();
    const status = rows()[1].all('td')[1];
    const dot = status.all('span')[0];
    expect(dot.className).toBe('dot');
    expect(dot.style.getPropertyValue('--tone')).toBe('var(--color-chart-semantic-error-line)');
    expect(status.textContent).toBe('error');
    const requests = rows()[1].all('td')[2];
    expect(requests.className).toBe('num bar');
    expect(requests.style.getPropertyValue('--bar')).toBe('100%');
    expect(rows()[2].all('td')[2].className).toBe('num');
  });

  it('appends a trend column and link affordances keyed by the key field', () => {
    const onNavigate = vi.fn();
    const { root, rows, cells } = mount(services, {
      rowSparklines: { checkout: ['1', '3', '2'], auth: { values: [], label: 'auth trend' } },
      rowLinks: { checkout: '/services/checkout', search: 'https://example.com/search' },
      colors: { checkout: 'var(--color-chart-series-3)' },
      onNavigate
    });
    expect(root.all('th').at(-1)!.textContent).toBe('Trend');
    const checkout = rows()[0];
    const svg = checkout.all('svg')[0];
    expect(svg.all('path')[0].getAttribute('stroke')).toBe('var(--color-chart-series-3-line)');
    expect(cells(rows()[1]).at(-1)).toBe('—');
    expect(rows()[2].all('svg')[0].getAttribute('aria-label')).toBe('auth trend');
    expect(cells(checkout)[0]).toBe('checkout ↗');
    expect(checkout.all('span')[0].className).toBe('swatch');
    checkout.click();
    expect(onNavigate).toHaveBeenCalledWith(
      '/services/checkout',
      expect.objectContaining({ index: 0, key: 'checkout' })
    );
  });

  it('falls back to safe default navigation', () => {
    const { rows } = mount(services, {
      rowLinks: { checkout: '/services/checkout', search: 'https://example.com/search' }
    });
    rows()[0].dispatch('keydown', { key: 'Enter' });
    expect(navigation.assign).toHaveBeenCalledWith('/services/checkout');
    rows()[1].dispatch('keydown', { key: ' ' });
    expect(navigation.open).toHaveBeenCalledWith(
      'https://example.com/search',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('cycles header sorting through descending, ascending and source order', () => {
    const { root, rows } = mount();
    const header = () => root.all('th')[2];
    const order = () => rows().map((row) => row.dataset.row);
    expect(header().getAttribute('aria-sort')).toBe('none');
    header().all('button')[0].click();
    expect(header().getAttribute('aria-sort')).toBe('descending');
    expect(order()).toEqual(['1', '3', '0', '2']);
    expect(fakeDocument.activeElement).toBe(header().all('button')[0]);
    header().all('button')[0].click();
    expect(header().getAttribute('aria-sort')).toBe('ascending');
    expect(order()).toEqual(['0', '3', '1', '2']);
    header().all('button')[0].click();
    expect(header().getAttribute('aria-sort')).toBe('none');
    expect(order()).toEqual(['0', '1', '2', '3']);
  });

  it('moves a roving tab stop and reports inspection and selection', () => {
    const onInspect = vi.fn();
    const onSelect = vi.fn();
    const { rows } = mount(services, { onInspect, onSelect });
    expect(rows().map((row) => row.tabIndex)).toEqual([0, -1, -1, -1]);
    rows()[0].focus();
    expect(onInspect).toHaveBeenLastCalledWith(expect.objectContaining({ index: 0 }));
    rows()[0].dispatch('keydown', { key: 'ArrowDown' });
    expect(fakeDocument.activeElement).toBe(rows()[1]);
    expect(rows().map((row) => row.tabIndex)).toEqual([-1, 0, -1, -1]);
    rows()[1].dispatch('keydown', { key: 'End' });
    expect(fakeDocument.activeElement).toBe(rows()[3]);
    rows()[3].dispatch('keydown', { key: 'ArrowDown' });
    expect(fakeDocument.activeElement).toBe(rows()[3]);
    rows()[3].dispatch('keydown', { key: 'Home' });
    expect(fakeDocument.activeElement).toBe(rows()[0]);
    expect(onInspect).toHaveBeenCalledTimes(4);
    const enter = rows()[0].dispatch('keydown', { key: 'Enter' });
    expect(enter.defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenLastCalledWith(
      expect.objectContaining({ index: 0, key: 'checkout', row: services.data.rows[0] })
    );
    expect(rows()[0].hasAttribute('data-selected')).toBe(true);
    rows()[0].click();
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(rows()[0].hasAttribute('data-selected')).toBe(false);
    rows()[2].dispatch('pointerenter');
    expect(onInspect).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'auth' }));
    rows()[2].dispatch('pointerleave');
    expect(onInspect).toHaveBeenLastCalledWith(null);
  });

  it('omits controls and focus stops when not interactive', () => {
    const { root, rows, cells } = mount(services, {
      interactive: false,
      rowLinks: { checkout: '/services/checkout' }
    });
    expect(root.all('button')).toHaveLength(0);
    expect(root.all('th')[0].hasAttribute('aria-sort')).toBe(false);
    expect(rows()[0].tabIndex).toBe(-1);
    expect(cells(rows()[0])[0]).toBe('checkout');
  });

  it('shares loading, error and empty states with headless views', () => {
    const { view, element, status } = mount(services, { loading: true });
    expect(element.dataset.state).toBe('loading');
    expect(status.textContent).toBe('Loading chart…');
    expect(status.className).toBe('status loading');
    expect(status.getAttribute('role')).toBe('status');
    view.error = 'Query timed out';
    expect(element.dataset.state).toBe('error');
    expect(status.textContent).toBe('Query timed out');
    expect(status.getAttribute('role')).toBe('alert');
    view.error = null;
    view.loading = false;
    expect(element.dataset.state).toBe('ready');
    expect(status.hidden).toBe(true);
    view.update({ ...services, data: { ...services.data, rows: [] } });
    expect(status.hidden).toBe(false);
    expect(status.textContent).toBe('No data');
  });

  it('validates updates before replacing the table and keeps a visible sort', () => {
    const { view, root, rows } = mount();
    root.all('th')[2].all('button')[0].click();
    expect(() => view.update({ ...services, encoding: { columns: ['nope'] } })).toThrow();
    expect(rows()).toHaveLength(4);
    view.update({ ...services, data: { ...services.data, rows: services.data.rows.slice(0, 2) } });
    expect(view.sort).toEqual({ index: 2, direction: 'descending' });
    expect(rows().map((row) => row.dataset.row)).toEqual(['1', '0']);
    view.dispose();
    expect(() => view.update(services)).toThrow('disposed');
  });
});
