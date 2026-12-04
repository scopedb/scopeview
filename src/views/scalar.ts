import { formatQuantity, type QuantityDisplay } from '../data/semantics.js';
import type { CompiledChart } from '../families/metrics/document.js';
import { node } from '../ui/dom.js';
import { ViewHost, type ChartTheme, type ChartView } from './host.js';
import styles from '../theme/scalar.css?inline';
import tokens from '../theme/scalar-tokens.css?inline';
import { object } from '../data/validation.js';

export interface ScalarValue {
  value: string | null;
  label?: string;
  display?: Omit<QuantityDisplay, 'field'>;
}
export type ScalarInput = ScalarValue | readonly ScalarValue[];

function parseValues(input: unknown): readonly ScalarValue[] {
  const values = Array.isArray(input) ? input : [input];
  for (const value of values) {
    const record = object(value, 'value', ['value', 'label', 'display']);
    const raw = record.value;
    if (
      raw !== null &&
      (typeof raw !== 'string' ||
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ||
        (!/^[+-]?\d+$/.test(raw) && !Number.isFinite(Number(raw))))
    )
      throw new TypeError('A scalar must be a numeric string or null.');
    if ('label' in record && typeof record.label !== 'string')
      throw new TypeError('A scalar label must be a string.');
    const display = record.display;
    if (display !== undefined) {
      const format = object(display, 'display', ['divisor', 'unit', 'decimals']);
      if (
        typeof format.divisor !== 'string' ||
        !Number.isFinite(Number(format.divisor)) ||
        ('unit' in format && typeof format.unit !== 'string') ||
        ('decimals' in format && typeof format.decimals !== 'number')
      )
        throw new TypeError('Invalid scalar display.');
      formatQuantity('0', display as ScalarValue['display']);
    }
  }
  return values as ScalarValue[];
}

function content(values: readonly ScalarValue[]) {
  if (!values.length) {
    const empty = node('span', 'value-label', 'No data');
    empty.setAttribute('role', 'status');
    return [empty];
  }
  return values.map(({ value, label, display }) => {
    const group = node('div', 'value');
    if (label) group.append(node('span', 'value-label', label));
    const number = node('span', 'value-number', formatQuantity(value, display));
    if (value !== null) number.title = value;
    group.append(number);
    return group;
  });
}

function scalarView<T>(
  host: HTMLElement,
  value: T,
  options: { theme?: ChartTheme },
  valuesFor: (value: T) => readonly ScalarValue[]
) {
  const children = content(valuesFor(value));
  const frame = new ViewHost(host, styles, tokens, options.theme);
  frame.element.classList.add('scopeview-scalar');
  frame.element.dataset.state = 'ready';
  const values = node('div', 'values');
  values.append(...children);
  frame.root.append(values);
  return {
    update(value: T) {
      const next = valuesFor(value);
      frame.assertActive();
      values.replaceChildren(...content(next));
    },
    get theme() {
      return frame.theme;
    },
    set theme(value: ChartTheme) {
      frame.theme = value;
    },
    refresh: () => frame.refresh(),
    dispose: () => frame.dispose()
  };
}

/** The full chart and report entries can render compiled aggregate documents as HTML. */
export function aggregateView(
  host: HTMLElement,
  compiled: CompiledChart,
  options: { theme?: ChartTheme }
) {
  return scalarView(host, compiled, options, (chart) => {
    const mapping = chart.config.mapping;
    if (mapping.kind !== 'aggregate' || !chart.document.data.rows.length) return [];
    return mapping.values.map((id) => {
      const column = chart.dataset.columns.find((column) => column.id === id)!;
      return {
        value: chart.document.data.rows[0][column.columnIndex],
        label: column.label,
        display: chart.displays.get(id)
      };
    });
  });
}

/** Intrinsic-size HTML readings. No Canvas, layout compiler, observer or pointer runtime. */
export function createScalar(
  host: HTMLElement,
  value: ScalarInput,
  options: { theme?: ChartTheme } = {}
): ChartView {
  object(options, 'options', ['theme']);
  return scalarView(host, value, options, parseValues);
}
export type { ChartView, ChartTheme, ThemeConfig, ThemeMode } from './host.js';
