import type { BoundView, Reading, ViewNode } from './composition/types.js';
import { planOf, type Leaf } from './composition/store.js';
import { defineTheme, type ChartTheme } from './theme/config.js';
import { ViewHost } from './views/host.js';
import { interactionHosts } from './views/interactions.js';
import { createMetric } from './views/metric.js';
import { aggregateView } from './views/scalar.js';
import { layoutChart } from './families/metrics/layout.js';
import { node, actionButton } from './ui/dom.js';
import tokens from './theme/composition-tokens.css?inline';
import styles from './theme/composition.css?inline';

export interface MountOptions {
  theme?: ChartTheme;
  onSelect?: (reading: Reading | null) => void;
}
export interface MountedView {
  readonly current: BoundView;
  update(next: BoundView): Promise<boolean>;
  clearSelection(): void;
  theme: ChartTheme;
  dispose(): void;
}

function describe(leaf: Leaf, r: Reading) {
  const stamp = r.interval
    ? new Date(r.interval.start)
        .toISOString()
        .replace('T', ' ')
        .replace(/(:00)?\.000Z$/, ' UTC')
        .replace(/Z$/, ' UTC')
    : '';
  const parts = [stamp];
  if (r.status === 'gap') parts.push('Missing data');
  if (r.status === 'unknown') parts.push('Unknown coverage');
  if (r.status === 'partial') parts.push('Partial data');
  if ('rows' in r && r.rows.length) {
    r.rows[0].forEach((value, i) => {
      const { field, label } = leaf.columns[i];
      if (!stamp || field !== leaf.timeField) parts.push(`${label} ${value ?? 'NULL'}`);
    });
    if (r.rows.length > 1) parts.push(`+${r.rows.length - 1}`);
  }
  return parts.filter(Boolean).join(' · ');
}

function table(
  host: HTMLElement,
  leaf: Leaf,
  select: (reading: Reading, at: number | null) => void
) {
  const table = node('table'),
    header = table.createTHead().insertRow(),
    body = table.createTBody();
  for (const { label, field } of leaf.columns) {
    const th = node('th', field.data_type, label);
    th.scope = 'col';
    header.append(th);
  }
  host.append(table);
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
  if (leaf.rows.length > pageSize) host.before(controls);
  function highlight() {
    for (const [i, tr] of Array.from(body.rows).entries()) {
      tr.toggleAttribute(
        'data-active',
        selected !== undefined && leaf.at(leaf.rows[offset + i]) === selected
      );
    }
  }
  function draw(start: number) {
    offset = start;
    body.replaceChildren();
    const end = Math.min(offset + pageSize, leaf.rows.length);
    for (const row of leaf.rows.slice(offset, end)) {
      const tr = body.insertRow();
      const choose = () => select(leaf.reading([row]), leaf.at(row));
      // One keyboard stop per row. Cell padding and numeric cells also accept taps.
      tr.addEventListener('click', (event) => {
        if (event.target instanceof Element && !event.target.closest('button')) choose();
      });
      leaf.columns.forEach(({ index, field }, i) => {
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
        } else target.textContent = label || '""';
      });
    }
    prev.disabled = !offset;
    next.disabled = end === leaf.rows.length;
    counter.textContent = `${offset + 1}–${end} / ${leaf.rows.length}`;
    host.scrollTop = 0;
    highlight();
  }
  draw(0);
  return (reading: Reading | null) => {
    selected = reading?.interval?.start;
    if (selected !== undefined) {
      const i = leaf.rows.findIndex((r) => leaf.at(r) === selected);
      if (i >= 0 && (i < offset || i >= offset + pageSize))
        draw(Math.floor(i / pageSize) * pageSize);
    }
    highlight();
  };
}

// A partial edge bucket can begin before the query window.
function bucket(view: BoundView, leaf: Leaf, start: number) {
  const at = Math.max(start, leaf.window?.start ?? start);
  if (!leaf.step || at >= start + leaf.step) return null;
  return view.readTime(leaf.node.id, at);
}

function stage(
  host: HTMLElement,
  view: BoundView,
  theme: ChartTheme,
  select: (reading: Reading | null) => void
) {
  const { root, leaves } = planOf(view);
  const frame = new ViewHost(host, styles, tokens, theme);
  const charts: ReturnType<typeof createMetric>['view'][] = [];
  const outputs = new Map<string, (reading: Reading | null) => void>();
  const dispose = () => {
    for (const chart of charts) chart.dispose();
    frame.dispose();
  };
  function build(n: ViewNode): HTMLElement {
    const el = node('div', n.kind === 'group' ? n.direction : n.kind);
    el.dataset.node = n.id;
    if (n.kind === 'group') for (const child of n.children) el.append(build(child));
    else if (n.kind === 'text') el.textContent = n.text;
    else {
      const leaf = leaves.get(n.id)!;
      const content = node('div', n.kind),
        output = node('output');
      output.hidden = true;
      el.append(content, output);
      let mark: (r: Reading | null) => void;
      if (leaf.chart) {
        // Leaves receive only precompiled documents. Updates replace the whole bound view.
        const compiled = leaf.chart;
        const chart = createMetric(
          content,
          leaf.chart,
          layoutChart,
          () => compiled,
          {
            theme,
            onSelect(target) {
              // Focus leaving a plot dismisses its local pin. A composed selection
              // belongs to the whole mount and survives host controls until Escape.
              if (!target) return;
              const t = target.sources[0] && leaf.at(target.sources[0]);
              if (t != null) select(bucket(view, leaf, t));
              else select(leaf.reading(target.sources));
            }
          },
          aggregateView
        ).view;
        charts.push(chart);
        const driver = interactionHosts.get(chart);
        driver?.select(true);
        mark = (reading) => {
          const bucket = reading?.interval;
          driver?.paint?.({ range: bucket ?? null });
        };
      } else
        mark = table(content, leaf, (r, at) => select(at === null ? r : bucket(view, leaf, at)));
      outputs.set(n.id, (reading) => {
        // A selected table row already contains its exact cells.
        output.hidden =
          !reading || (n.kind === 'table' && !!reading.interval && reading.status === 'observed');
        output.textContent = reading ? describe(leaf, reading) : '';
        output.title = output.textContent;
        mark(reading);
      });
    }
    return el;
  }
  try {
    frame.element.style.visibility = 'hidden';
    frame.root.append(build(root));
    // Chart hosts were detached while building the tree. Read inherited tokens now.
    for (const chart of charts) {
      chart.refresh();
      interactionHosts.get(chart)?.flush?.();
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
      for (const chart of charts) chart.theme = value;
    },
    show(r: Reading | null) {
      const group = r && leaves.get(r.node)?.node.linkTime;
      for (const [id, update] of outputs) {
        const peer = group && leaves.get(id)?.node.linkTime === group;
        update(
          r?.node === id
            ? r
            : peer && r?.interval
              ? bucket(view, leaves.get(id)!, r.interval.start)
              : null
        );
      }
    }
  };
}

/** One owned surface per mount. A failed or superseded replacement never becomes current. */
export function mount(host: HTMLElement, view: BoundView, options: MountOptions = {}): MountedView {
  let current = view,
    theme = defineTheme(options.theme ?? 'light');
  let selection: Reading | null = null,
    revision = 0,
    disposed = false;
  let active: ReturnType<typeof stage>;
  function select(reading: Reading | null) {
    if (disposed || (!selection && !reading)) return;
    selection = reading;
    active.show(selection);
    options.onSelect?.(
      reading && { ...reading, ...(reading.interval ? { interval: { ...reading.interval } } : {}) }
    );
  }
  function prepare(next: BoundView) {
    let ready = false;
    const candidate = stage(host, next, theme, (r) => {
      if (ready && active === candidate) select(r);
    });
    ready = true;
    candidate.frame.root.addEventListener('keydown', (e) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape' && active === candidate) select(null);
    });
    return candidate;
  }
  active = prepare(current);
  active.frame.element.style.visibility = '';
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
    clearSelection() {
      select(null);
    },
    async update(next) {
      const ticket = ++revision;
      await Promise.resolve();
      if (disposed || ticket !== revision) return false;
      const plan = planOf(next);
      if (next === current) return true;
      let keep: Reading | null = null;
      if (selection?.interval) {
        const { node, interval, scope } = selection;
        const leaf = plan.leaves.get(node);
        const before = planOf(current).leaves.get(node);
        if (
          leaf?.step === interval.end - interval.start &&
          leaf.snapshot.scope === scope &&
          before?.node.kind === leaf.node.kind &&
          JSON.stringify(before.timeField) === JSON.stringify(leaf.timeField)
        )
          keep = bucket(next, leaf, interval.start);
      }
      const candidate = prepare(next);
      const previous = active;
      const focus =
        previous.frame.root.activeElement?.closest<HTMLElement>('[data-node]')?.dataset.node;
      const cleared = selection && !keep;
      current = next;
      active = candidate;
      selection = keep;
      previous.dispose();
      active.frame.element.style.visibility = '';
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
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        active.dispose();
      }
    }
  };
}
