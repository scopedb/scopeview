import { type Leaf, planOf } from './composition/store.js';
import type { BoundView, Reading, ViewLegendOption, ViewNode } from './composition/types.js';
import { ChartLinkGroup } from './core/link-group.js';
import type { ChartScene } from './core/scene.js';
import type { TimeWindow } from './data/time.js';
import { formatUnitReading } from './data/unit-format.js';
import type { LegendColumn } from './families/component-options.js';
import { layoutChart } from './families/metrics/layout.js';
import { formatMetricQuantity as formatQuantity } from './families/metrics/quantity.js';
import {
  enableChartLinks,
  enableRangeSelection,
  getSeriesSummaries,
  setHiddenSeries,
  toggleSeriesVisibility
} from './interactions.js';
import styles from './theme/composition.css?inline';
import tokens from './theme/composition-tokens.css?inline';
import { type ChartTheme, defineTheme } from './theme/config.js';
import { actionButton, node } from './ui/dom.js';
import { ViewHost } from './views/host.js';
import { interactionHosts } from './views/interactions.js';
import { createMetric } from './views/metric.js';
import { aggregateView } from './views/scalar.js';

export interface ComposedRangeSelection {
  readonly range: TimeWindow;
  readonly node: string;
  readonly source: string;
  readonly linkTime?: string;
  readonly scope: string;
  readonly revision: string;
}

export interface ComposedCursor {
  readonly timeMs: number | null;
  readonly linkTime: string;
}

export interface MountOptions {
  theme?: ChartTheme;
  /** Quiet bordered card framing for multi-panel dashboard layouts. Defaults to `'plain'`. */
  surface?: 'plain' | 'cards';
  /** Initial non-blocking background refresh indicator. */
  refreshing?: boolean;
  onSelect?: (reading: Reading | null) => void;
  /** Called when the user brushes a snapped time range across any bucketed chart. */
  onRangeSelect?: (selection: ComposedRangeSelection) => void;
  /** Called as the synchronized hover cursor moves across linked temporal charts. */
  onCursorChange?: (cursor: ComposedCursor) => void;
  /** Called when a deferred background update enters or leaves the reading-protection queue. */
  onPendingChange?: (pending: boolean) => void;
}

export interface UpdateOptions {
  /** Hold incoming background updates while the user hovers a plot or drags a brush range. */
  deferWhileInspecting?: boolean;
}

export interface MountedView {
  readonly current: BoundView;
  update(next: BoundView, options?: UpdateOptions): Promise<boolean>;
  clearSelection(): void;
  theme: ChartTheme;
  refreshing: boolean;
  readonly pendingUpdate: boolean;
  flushPending(): boolean;
  dispose(): void;
}

const DEFAULT_LEGEND_COLUMNS: readonly LegendColumn[] = ['last', 'avg', 'max'];

function legendColumns(option: ViewLegendOption | undefined): readonly LegendColumn[] | null {
  if (!option) return null;
  return option === true ? DEFAULT_LEGEND_COLUMNS : option;
}

// A bucket at the leading edge can begin before the visible window.
function visibleStart(leaf: Leaf, start: number) {
  return Math.max(start, leaf.window?.start ?? start);
}

function describe(leaf: Leaf, r: Reading, scene: ChartScene<unknown> | null) {
  const stamp = r.interval
    ? new Date(r.interval.start)
        .toISOString()
        .replace('T', ' ')
        .replace(/(:00)?\.000Z$/, ' UTC')
        .replace(/Z$/, ' UTC')
    : '';
  const parts = [stamp];
  if (r.interval)
    parts.push(formatUnitReading(String(r.interval.end - r.interval.start), 'duration-ms'));
  if (r.status === 'gap') parts.push('Missing data');
  if (r.status === 'unknown') parts.push('Unknown coverage');
  if (r.status === 'partial') parts.push('Partial data');
  if (r.interval && leaf.chart && 'rows' in r) {
    // Reuse the chart's visible, formatted series, including NULLs, comparisons and folded rows.
    const start = visibleStart(leaf, r.interval.start);
    const target = scene?.interactions.find(
      (t) => t.time?.start === start && t.time.end !== undefined
    );
    for (const row of target?.tooltip.rows ?? []) parts.push(`${row.label} ${row.value}`);
  } else if ('rows' in r && r.rows.length) {
    r.rows[0].forEach((value, i) => {
      const { field, label, display } = leaf.columns[i];
      if (!stamp || field !== leaf.timeField)
        parts.push(`${label} ${display ? formatQuantity(value, display) : (value ?? 'NULL')}`);
    });
    if (r.rows.length > 1) parts.push(`+${r.rows.length - 1}`);
  }
  return parts.filter(Boolean).join(' · ');
}

function sameTopology(a: ViewNode, b: ViewNode): boolean {
  if (a.id !== b.id || a.kind !== b.kind || a.span !== b.span) return false;
  if (a.kind === 'group' && b.kind === 'group') {
    return (
      a.direction === b.direction &&
      a.children.length === b.children.length &&
      a.children.every((child, i) => sameTopology(child, b.children[i]))
    );
  }
  if (a.kind === 'grid' && b.kind === 'grid') {
    return (
      (a.columns ?? 12) === (b.columns ?? 12) &&
      a.children.length === b.children.length &&
      a.children.every((child, i) => sameTopology(child, b.children[i]))
    );
  }
  if (a.kind === 'text' && b.kind === 'text') return a.text === b.text;
  if (a.kind === 'chart' && b.kind === 'chart') {
    return (
      a.source === b.source &&
      a.linkTime === b.linkTime &&
      a.spec.visualization === b.spec.visualization &&
      a.title === b.title &&
      a.description === b.description &&
      a.height === b.height &&
      JSON.stringify(a.legend ?? false) === JSON.stringify(b.legend ?? false)
    );
  }
  if (a.kind === 'table' && b.kind === 'table') {
    return (
      a.source === b.source &&
      a.linkTime === b.linkTime &&
      a.title === b.title &&
      a.description === b.description &&
      JSON.stringify(a.fields) === JSON.stringify(b.fields) &&
      JSON.stringify(a.barFields ?? null) === JSON.stringify(b.barFields ?? null)
    );
  }
  return false;
}

interface TableHandle {
  show(reading: Reading | null): void;
  update(leaf: Leaf): void;
}

function table(
  host: HTMLElement,
  initialLeaf: Leaf,
  select: (reading: Reading) => void
): TableHandle {
  let leaf = initialLeaf;
  const tableEl = node('table'),
    thead = tableEl.createTHead(),
    body = tableEl.createTBody();
  host.append(tableEl);
  // Bound the live DOM even when an agent requests several full tables.
  const pageSize = 100;
  let offset = 0;
  let selected: number | undefined;
  const controls = node('div', 'pages');
  const counter = node('span');
  const prev = actionButton('Previous', () => draw(offset - pageSize));
  const next = actionButton('Next', () => draw(offset + pageSize));
  prev.type = next.type = 'button';
  controls.append(prev, counter, next);
  host.before(controls);

  let maxByColumn = new Map<number, number>();
  function syncHeaderAndMetrics() {
    thead.replaceChildren();
    const header = thead.insertRow();
    for (const { label, field } of leaf.columns) {
      const th = node('th', field.data_type, label);
      th.scope = 'col';
      header.append(th);
    }
    maxByColumn = new Map();
    if (leaf.barIndices?.size) {
      for (const index of leaf.barIndices) {
        let max = 0;
        for (const row of leaf.rows) {
          const raw = row[index];
          if (raw === null) continue;
          const mag = Math.abs(Number(raw));
          if (Number.isFinite(mag) && mag > max) max = mag;
        }
        maxByColumn.set(index, max);
      }
    }
    controls.hidden = leaf.rows.length <= pageSize;
  }

  function highlight() {
    for (const [i, tr] of Array.from(body.rows).entries()) {
      const row = leaf.rows[offset + i];
      tr.toggleAttribute(
        'data-active',
        selected !== undefined && !!row && leaf.at(row) === selected
      );
    }
  }

  function draw(start: number) {
    offset = Math.max(0, Math.min(start, Math.max(0, leaf.rows.length - 1)));
    if (offset % pageSize !== 0) offset = Math.floor(offset / pageSize) * pageSize;
    body.replaceChildren();
    const end = Math.min(offset + pageSize, leaf.rows.length);
    for (const row of leaf.rows.slice(offset, end)) {
      const tr = body.insertRow();
      const choose = () => select(leaf.reading([row]));
      // One keyboard stop per row. Cell padding and numeric cells also accept taps.
      tr.addEventListener('click', (event) => {
        if (event.target instanceof Element && !event.target.closest('button')) choose();
      });
      leaf.columns.forEach((col, i) => {
        const { index, field } = col;
        const td = tr.insertCell();
        td.className = field.data_type;
        const cell = row[index];
        const label = cell ?? 'NULL';
        const target = i ? td : actionButton('', choose);
        if (target instanceof HTMLButtonElement) {
          target.type = 'button';
          td.append(target);
        }
        if (cell === null) td.classList.add('null');
        // Keep offsets and fractional seconds verbatim. Only shorten whole UTC minutes.
        if (
          field.data_type === 'timestamp' &&
          /^\d{4}-\d\d-\d\dT\d\d:\d\d:00(?:\.000)?Z$/.test(label)
        ) {
          const time = node('time');
          time.dateTime = time.title = label;
          time.append(node('span', 'date', label.slice(0, 10)), ' ', label.slice(11, 16), ' UTC');
          target.append(time);
        } else if (field.data_type === 'number' && cell !== null) {
          target.textContent = col.display ? formatQuantity(cell, col.display) : cell;
          if (col.display) target.title = cell;
          const max = maxByColumn.get(index);
          const mag = Math.abs(Number(cell));
          if (max && max > 0 && Number.isFinite(mag) && mag > 0) {
            td.classList.add('bar');
            td.style.setProperty('--bar', `${+((mag / max) * 100).toFixed(2)}%`);
          }
        } else {
          target.textContent = label || '""';
        }
      });
    }
    prev.disabled = !offset;
    next.disabled = end === leaf.rows.length;
    counter.textContent = leaf.rows.length ? `${offset + 1}–${end} / ${leaf.rows.length}` : '0 / 0';
    host.scrollTop = 0;
    highlight();
  }

  syncHeaderAndMetrics();
  draw(0);
  return {
    show(reading: Reading | null) {
      selected = reading?.interval?.start;
      if (selected !== undefined) {
        const i = leaf.rows.findIndex((r) => leaf.at(r) === selected);
        if (i >= 0 && (i < offset || i >= offset + pageSize))
          draw(Math.floor(i / pageSize) * pageSize);
      }
      highlight();
    },
    update(nextLeaf: Leaf) {
      leaf = nextLeaf;
      syncHeaderAndMetrics();
      draw(offset);
    }
  };
}

interface ChartLeafSlot {
  chart: ReturnType<typeof createMetric>['view'];
  replace: ReturnType<typeof createMetric>['replace'];
  renderLegend(): void;
  bindRange(leaf: Leaf): void;
  disposeExtras(): void;
}

function renderLegendDom(
  host: HTMLElement,
  chart: ReturnType<typeof createMetric>['view'],
  columns: readonly LegendColumn[]
) {
  const driver = interactionHosts.get(chart);
  if (!driver?.hidden) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  const summaries = getSeriesSummaries(chart);
  if (!summaries.length) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  const list = node('div', 'legend-list');
  const anyHidden = summaries.some((item) => item.hidden);
  for (const item of summaries) {
    const button = node('button', 'legend-item');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(!item.hidden));
    button.title = 'Click to solo; Cmd/Ctrl/Shift-click to toggle';
    const swatch = node('span', 'legend-swatch');
    const paint = item.lineColor ?? item.color;
    swatch.style.background =
      item.lineType === 'dashed'
        ? `repeating-linear-gradient(90deg, ${paint} 0 4px, transparent 4px 6px)`
        : paint;
    const name = node('span', 'legend-name', item.name);
    button.append(swatch, name);
    for (const col of columns) {
      const reading = node('span', 'legend-reading');
      if (col === columns[0]) {
        reading.textContent = item.readings[col];
      } else {
        reading.append(node('span', 'legend-stat-key', col), item.readings[col]);
      }
      button.append(reading);
    }
    button.addEventListener('click', (event) => {
      const mode = event.metaKey || event.ctrlKey || event.shiftKey ? 'toggle' : 'isolate';
      toggleSeriesVisibility(chart, item.name, mode);
      renderLegendDom(host, chart, columns);
    });
    list.append(button);
  }
  host.replaceChildren(list);
  if (anyHidden) {
    const reset = actionButton('Show all', () => {
      setHiddenSeries(chart, []);
      renderLegendDom(host, chart, columns);
    });
    reset.type = 'button';
    reset.className = 'legend-reset';
    host.append(reset);
  }
}

function stage(
  host: HTMLElement,
  initialView: BoundView,
  theme: ChartTheme,
  options: MountOptions,
  callbacks: {
    select: (reading: Reading | null) => void;
    onHoverNode: (id: string, active: boolean) => void;
    onBrushNode: (id: string, active: boolean) => void;
  }
) {
  let boundView = initialView;
  let plan = planOf(boundView);
  const frame = new ViewHost(host, styles, tokens, theme);
  if (options.surface === 'cards') frame.element.dataset.surface = 'cards';
  const chartSlots = new Map<string, ChartLeafSlot>();
  const tableSlots = new Map<string, TableHandle>();
  const outputs = new Map<string, (reading: Reading | null) => void>();
  const linkGroups = new Map<string, ChartLinkGroup>();
  const groupSubscriptions: (() => void)[] = [];

  function groupFor(name: string): ChartLinkGroup {
    let group = linkGroups.get(name);
    if (!group) {
      group = new ChartLinkGroup();
      linkGroups.set(name, group);
      if (options.onCursorChange) {
        let lastTimeMs: number | null = null;
        const observer = group.connect('__scopeview-cursor__', ({ changed, state }) => {
          if (changed !== 'cursor' && changed !== 'restore') return;
          const nextMs =
            state.cursorTimeNs === null
              ? null
              : Number(BigInt(state.cursorTimeNs) / 1_000_000n) +
                Number(BigInt(state.cursorTimeNs) % 1_000_000n) / 1e6;
          if (nextMs === lastTimeMs) return;
          lastTimeMs = nextMs;
          options.onCursorChange?.({ timeMs: nextMs, linkTime: name });
        });
        groupSubscriptions.push(() => observer.disconnect());
      }
    }
    return group;
  }

  const dispose = () => {
    for (const unsub of groupSubscriptions) unsub();
    for (const slot of chartSlots.values()) {
      slot.disposeExtras();
      slot.chart.dispose();
    }
    chartSlots.clear();
    tableSlots.clear();
    frame.dispose();
  };

  function build(n: ViewNode): HTMLElement {
    const cls = n.kind === 'group' ? n.direction : n.kind;
    const el = node('div', cls);
    el.dataset.node = n.id;
    if (n.span !== undefined) el.style.setProperty('--scope-grid-span', String(n.span));
    if (n.kind === 'group') {
      for (const child of n.children) el.append(build(child));
    } else if (n.kind === 'grid') {
      el.style.setProperty('--scope-grid-cols', String(n.columns ?? 12));
      for (const child of n.children) el.append(build(child));
    } else if (n.kind === 'text') {
      el.textContent = n.text;
    } else {
      const currentLeaf = () => plan.leaves.get(n.id)!;
      const leaf = currentLeaf();
      if (n.title !== undefined || n.description !== undefined) {
        const head = node('header', 'panel-head');
        if (n.title !== undefined) head.append(node('div', 'panel-title', n.title));
        if (n.description !== undefined) head.append(node('p', 'panel-desc', n.description));
        el.append(head);
      }
      const content = node('div', n.kind),
        output = node('output');
      output.hidden = true;
      if (n.kind === 'chart' && n.height !== undefined)
        content.style.setProperty('--scope-chart-height', `${n.height}px`);
      el.append(content);
      let mark: (r: Reading | null) => void;
      let pinned: Reading | null = null;
      let scene: ChartScene<unknown> | null = null;
      function renderReading() {
        output.textContent = pinned ? describe(currentLeaf(), pinned, scene) : '';
        output.title = output.textContent;
      }
      if (n.kind === 'chart' && leaf.chart) {
        const metric = createMetric(
          content,
          leaf.chart,
          layoutChart,
          () => currentLeaf().chart!,
          {
            theme,
            onInspect(target) {
              callbacks.onHoverNode(n.id, target !== null);
            },
            onSelect(target) {
              // Focus leaving a plot dismisses its local pin. A composed selection
              // belongs to the whole mount and survives host controls until Escape.
              if (target) callbacks.select(currentLeaf().reading(target.sources));
            }
          },
          aggregateView
        );
        const chart = metric.view;
        const driver = interactionHosts.get(chart);
        driver?.select(true);

        const disposers: (() => void)[] = [];
        let rangeDisposer: (() => void) | null = null;
        if (driver?.watch) {
          disposers.push(
            driver.watch(() => {
              const next = driver.scene?.() ?? null;
              if (scene === next) return;
              scene = next;
              if (pinned) renderReading();
            })
          );
        }
        if (n.linkTime && driver?.canvas) {
          disposers.push(
            enableChartLinks(chart, groupFor(n.linkTime), {
              syncCursor: true,
              syncWindow: false
            })
          );
        }

        const bindRange = (targetLeaf: Leaf) => {
          const activeDriver = interactionHosts.get(chart);
          if (
            !activeDriver?.canvas ||
            !options.onRangeSelect ||
            !targetLeaf.step ||
            !targetLeaf.window
          ) {
            rangeDisposer?.();
            rangeDisposer = null;
            return;
          }
          rangeDisposer = enableRangeSelection(chart, {
            snapshot: targetLeaf.snapshot,
            value: null,
            enabled: true,
            onPreview(preview) {
              callbacks.onBrushNode(n.id, preview !== null);
            },
            onCommit(range) {
              options.onRangeSelect?.({
                range,
                node: n.id,
                source: n.source,
                ...(n.linkTime === undefined ? {} : { linkTime: n.linkTime }),
                scope: targetLeaf.snapshot.scope,
                revision: targetLeaf.snapshot.revision
              });
            }
          });
        };
        bindRange(leaf);

        const cols = legendColumns(n.legend);
        let legendHost: HTMLElement | null = null;
        if (cols) {
          legendHost = node('div', 'legend');
          el.append(legendHost);
        }
        const renderLegend = () => {
          if (legendHost && cols) renderLegendDom(legendHost, chart, cols);
        };
        renderLegend();

        chartSlots.set(n.id, {
          chart,
          replace: metric.replace,
          renderLegend,
          bindRange,
          disposeExtras: () => {
            rangeDisposer?.();
            for (const d of disposers) d();
          }
        });

        mark = (reading) => {
          const range = reading?.interval;
          driver?.paint?.({ range: range ?? null });
        };
      } else {
        const handle = table(content, leaf, callbacks.select);
        tableSlots.set(n.id, handle);
        mark = (reading) => handle.show(reading);
      }
      el.append(output);
      outputs.set(n.id, (reading) => {
        pinned = reading;
        // A selected table row already contains its exact cells.
        output.hidden =
          !reading || (n.kind === 'table' && !!reading.interval && reading.status === 'observed');
        renderReading();
        mark(reading);
      });
    }
    return el;
  }

  try {
    frame.element.style.visibility = 'hidden';
    frame.root.append(build(plan.root));
    // Chart hosts were detached while building the tree. Read inherited tokens now.
    for (const slot of chartSlots.values()) {
      slot.chart.refresh();
      interactionHosts.get(slot.chart)?.flush?.();
    }
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    frame,
    dispose,
    setTheme(value: ChartTheme) {
      frame.theme = value;
      for (const slot of chartSlots.values()) slot.chart.theme = value;
    },
    setRefreshing(active: boolean) {
      frame.element.toggleAttribute('data-refreshing', active);
      frame.element.setAttribute('aria-busy', String(active));
    },
    updateInPlace(nextView: BoundView) {
      boundView = nextView;
      plan = planOf(nextView);
      for (const [id, slot] of chartSlots) {
        const nextLeaf = plan.leaves.get(id)!;
        if (nextLeaf.chart) {
          slot.replace(nextLeaf.chart, layoutChart, true);
          slot.bindRange(nextLeaf);
          slot.renderLegend();
        }
      }
      for (const [id, handle] of tableSlots) {
        handle.update(plan.leaves.get(id)!);
      }
    },
    show(r: Reading | null) {
      const origin = r && plan.leaves.get(r.node);
      const group = origin?.node.linkTime;
      // Only clip the origin. Peers outside their window must stay blank.
      const at = r?.interval && origin ? visibleStart(origin, r.interval.start) : null;
      for (const [id, update] of outputs) {
        const peer = group && plan.leaves.get(id)?.node.linkTime === group;
        update(r?.node === id ? r : peer && at !== null ? boundView.readTime(id, at) : null);
      }
    }
  };
}

/** One owned surface per mount. A failed or superseded replacement never becomes current. */
export function mount(host: HTMLElement, view: BoundView, options: MountOptions = {}): MountedView {
  let current = view,
    theme = defineTheme(options.theme ?? 'light');
  let refreshing = options.refreshing === true;
  let selection: Reading | null = null,
    revision = 0,
    disposed = false;
  const hovered = new Set<string>();
  const brushing = new Set<string>();
  let deferred: {
    next: BoundView;
    ticket: number;
    resolve: (committed: boolean) => void;
  } | null = null;
  let active: ReturnType<typeof stage>;

  function isInspecting() {
    return hovered.size > 0 || brushing.size > 0;
  }

  function clearDeferred(committed = false) {
    if (!deferred) return;
    const prev = deferred;
    deferred = null;
    options.onPendingChange?.(false);
    prev.resolve(committed);
  }

  function select(reading: Reading | null) {
    if (disposed || (!selection && !reading)) return;
    selection = reading;
    active.show(selection);
    options.onSelect?.(
      reading && { ...reading, ...(reading.interval ? { interval: { ...reading.interval } } : {}) }
    );
  }

  function commitNow(next: BoundView, ticket: number): boolean {
    if (disposed || ticket !== revision) return false;
    if (next === current) return true;
    const prevPlan = planOf(current);
    const nextPlan = planOf(next);
    let keep: Reading | null = null;
    if (selection?.interval) {
      const { node: nodeId, interval, scope } = selection;
      const leaf = nextPlan.leaves.get(nodeId);
      const before = prevPlan.leaves.get(nodeId);
      if (
        leaf?.step === interval.end - interval.start &&
        leaf.snapshot.scope === scope &&
        before?.node.kind === leaf.node.kind &&
        JSON.stringify(before.timeField) === JSON.stringify(leaf.timeField)
      ) {
        const at = visibleStart(leaf, interval.start);
        if (at < interval.end) keep = next.readTime(nodeId, at);
      }
    }
    const cleared = selection && !keep;

    if (sameTopology(prevPlan.root, nextPlan.root)) {
      current = next;
      selection = keep;
      active.updateInPlace(next);
      active.show(keep);
      if (cleared) options.onSelect?.(null);
      return true;
    }

    const candidate = prepare(next);
    const previous = active;
    const focus =
      previous.frame.root.activeElement?.closest<HTMLElement>('[data-node]')?.dataset.node;
    current = next;
    hovered.clear();
    brushing.clear();
    active = candidate;
    selection = keep;
    previous.dispose();
    active.frame.element.style.visibility = '';
    active.setRefreshing(refreshing);
    active.show(keep);
    if (focus) {
      const el = Array.from(active.frame.root.querySelectorAll<HTMLElement>('[data-node]')).find(
        (e) => e.dataset.node === focus
      );
      el?.querySelector('.scopeview-view')
        ?.shadowRoot?.querySelector<HTMLElement>('.canvas')
        ?.focus({ preventScroll: true });
    }
    if (cleared) options.onSelect?.(null);
    return true;
  }

  function inspect(nodes: Set<string>, id: string, on: boolean) {
    if (on) {
      nodes.add(id);
      return;
    }
    nodes.delete(id);
    // The same gesture may start a brush after hover ends, or commit after preview clears.
    if (deferred && !isInspecting()) queueMicrotask(maybeFlushDeferred);
  }

  function maybeFlushDeferred() {
    if (!deferred || isInspecting() || disposed) return;
    const item = deferred;
    deferred = null;
    options.onPendingChange?.(false);
    item.resolve(commitNow(item.next, item.ticket));
  }

  function prepare(next: BoundView) {
    let ready = false;
    const candidate = stage(host, next, theme, options, {
      select: (r) => {
        if (ready && active === candidate) select(r);
      },
      onHoverNode: (id, on) => {
        if (active === candidate) inspect(hovered, id, on);
      },
      onBrushNode: (id, on) => {
        if (active === candidate) inspect(brushing, id, on);
      }
    });
    ready = true;
    candidate.frame.root.addEventListener('keydown', (e) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape' && active === candidate) select(null);
    });
    return candidate;
  }

  active = prepare(current);
  active.frame.element.style.visibility = '';
  active.setRefreshing(refreshing);

  return {
    get current() {
      return current;
    },
    get theme() {
      return theme;
    },
    set theme(value) {
      if (disposed) throw new Error('Disposed view.');
      theme = defineTheme(value);
      active.setTheme(theme);
    },
    get refreshing() {
      return refreshing;
    },
    set refreshing(value: boolean) {
      if (disposed) throw new Error('Disposed view.');
      const next = Boolean(value);
      if (refreshing === next) return;
      refreshing = next;
      active.setRefreshing(refreshing);
    },
    get pendingUpdate() {
      return deferred !== null;
    },
    flushPending() {
      if (!deferred || disposed) return false;
      const item = deferred;
      deferred = null;
      options.onPendingChange?.(false);
      const ok = commitNow(item.next, item.ticket);
      item.resolve(ok);
      return ok;
    },
    clearSelection() {
      select(null);
    },
    async update(next, updateOptions?: UpdateOptions) {
      // Validate synchronously so invalid input throws without clearing any active view.
      planOf(next);
      const ticket = ++revision;
      await Promise.resolve();
      if (disposed || ticket !== revision) return false;
      if (updateOptions?.deferWhileInspecting && isInspecting()) {
        clearDeferred(false);
        return new Promise<boolean>((resolve) => {
          deferred = { next, ticket, resolve };
          options.onPendingChange?.(true);
        });
      }
      clearDeferred(false);
      return commitNow(next, ticket);
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        revision++;
        hovered.clear();
        brushing.clear();
        clearDeferred(false);
        active.dispose();
      }
    }
  };
}
