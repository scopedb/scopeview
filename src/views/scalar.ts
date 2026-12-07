import type { QuantityDisplay } from '../data/semantics.js';
import { DEFAULT_LOCALE, formatQuantity, resolveLocale } from '../data/number-format.js';
import { formatScalarDelta } from '../data/scalar-delta-format.js';
import type { CompiledChart } from '../families/metrics/document.js';
import { node } from '../ui/dom.js';
import { ViewHost, type ChartTheme, type ChartView } from './host.js';
import styles from '../theme/scalar.css?inline';
import tokens from '../theme/scalar-tokens.css?inline';
import { choice, object, text } from '../data/validation.js';
import {
  buildSparklineGeometry,
  deltaGlyph,
  inferDeltaDirection,
  isSafeSparklineColor,
  isScalarNumberString,
  resolveDeltaOutcome,
  sparklineAriaLabel,
  validateSparklineValues,
  type ScalarDelta,
  type ScalarDeltaDirection,
  type ScalarDeltaOutcome,
  type ScalarDeltaPolarity,
  type ScalarSparkline
} from './scalar-sparkline.js';

export type {
  ScalarDelta,
  ScalarDeltaDirection,
  ScalarDeltaOutcome,
  ScalarDeltaPolarity,
  ScalarSparkline
};

export interface ScalarValue {
  value: string | null;
  label?: string;
  display?: Omit<QuantityDisplay, 'field'>;
  delta?: ScalarDelta;
  sparkline?: ScalarSparkline;
}
export type ScalarInput = ScalarValue | readonly ScalarValue[];

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

function parseDisplay(display: unknown, path: string): Omit<QuantityDisplay, 'field'> {
  const format = object(display, path, ['divisor', 'unit', 'decimals']);
  if (
    typeof format.divisor !== 'string' ||
    !Number.isFinite(Number(format.divisor)) ||
    ('unit' in format && typeof format.unit !== 'string') ||
    ('decimals' in format && typeof format.decimals !== 'number')
  )
    throw new TypeError('Invalid scalar display.');
  formatQuantity('0', display as Omit<QuantityDisplay, 'field'>);
  return display as Omit<QuantityDisplay, 'field'>;
}

function parseValues(input: unknown): readonly ScalarValue[] {
  const values = Array.isArray(input) ? input : [input];
  return values.map((value) => {
    const record = object(value, 'value', ['value', 'label', 'display', 'delta', 'sparkline']);
    const raw = record.value;
    if (raw !== null && !isScalarNumberString(raw))
      throw new TypeError('A scalar must be a numeric string or null.');
    if ('label' in record && typeof record.label !== 'string')
      throw new TypeError('A scalar label must be a string.');
    const display =
      record.display === undefined ? undefined : parseDisplay(record.display, 'display');
    let delta: ScalarDelta | undefined;
    if (record.delta !== undefined) {
      const d = object(record.delta, 'value.delta', [
        'value',
        'format',
        'display',
        'label',
        'direction',
        'polarity'
      ]);
      if (d.value !== null && !isScalarNumberString(d.value))
        throw new TypeError('A scalar delta value must be a numeric string or null.');
      const deltaValue = d.value as string | null;
      const deltaFormat =
        d.format === undefined
          ? undefined
          : choice(d.format, ['number', 'percent'], 'value.delta.format');
      const deltaDisplay =
        d.display === undefined ? undefined : parseDisplay(d.display, 'value.delta.display');
      if (deltaFormat === 'percent' && deltaDisplay !== undefined)
        throw new TypeError('A percent scalar delta cannot also specify display.');
      delta = {
        value: deltaValue,
        ...(deltaFormat === undefined ? {} : { format: deltaFormat }),
        ...(deltaDisplay === undefined ? {} : { display: deltaDisplay }),
        ...(d.label === undefined ? {} : { label: text(d.label, 'value.delta.label') }),
        ...(d.direction === undefined
          ? {}
          : { direction: choice(d.direction, ['up', 'down', 'flat'], 'value.delta.direction') }),
        ...(d.polarity === undefined
          ? {}
          : {
              polarity: choice(
                d.polarity,
                ['higher-is-better', 'lower-is-better', 'neutral'],
                'value.delta.polarity'
              )
            })
      };
    }
    let sparkline: ScalarSparkline | undefined;
    if (record.sparkline !== undefined) {
      const s = object(record.sparkline, 'value.sparkline', ['values', 'color', 'label']);
      const sparkValues = [...validateSparklineValues(s.values)];
      let color: string | undefined;
      if (s.color !== undefined) {
        color = text(s.color, 'value.sparkline.color', true);
        if (!isSafeSparklineColor(color))
          throw new TypeError(
            'A sparkline color must be a hex color or a ScopeView palette token.'
          );
      }
      sparkline = {
        values: sparkValues,
        ...(color === undefined ? {} : { color }),
        ...(s.label === undefined ? {} : { label: text(s.label, 'value.sparkline.label') })
      };
    }
    return {
      value: raw as string | null,
      ...(record.label === undefined ? {} : { label: record.label as string }),
      ...(display === undefined ? {} : { display: display as ScalarValue['display'] }),
      ...(delta === undefined ? {} : { delta }),
      ...(sparkline === undefined ? {} : { sparkline })
    };
  });
}

function renderSparkline(
  sparkline: ScalarSparkline,
  display?: Omit<QuantityDisplay, 'field'>,
  locale = DEFAULT_LOCALE
) {
  const geometry = buildSparklineGeometry(sparkline.values);
  const stroke = sparkline.color ?? 'var(--color-chart-series-1-line)';
  const svg = svgNode('svg', {
    class: 'value-sparkline',
    viewBox: `0 0 ${geometry.width} ${geometry.height}`,
    role: 'img',
    'aria-label': sparklineAriaLabel(sparkline, geometry, display, locale)
  });
  if (geometry.empty) {
    svg.dataset.empty = 'true';
    svg.append(
      svgNode('line', {
        class: 'value-sparkline-empty',
        x1: '2.5',
        y1: String(geometry.height / 2),
        x2: String(geometry.width - 2.5),
        y2: String(geometry.height / 2)
      })
    );
    return svg;
  }
  if (geometry.path) {
    svg.append(
      svgNode('path', {
        d: geometry.path,
        fill: 'none',
        stroke,
        'stroke-width': '1.5',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      })
    );
  }
  for (const dot of geometry.dots) {
    svg.append(
      svgNode('circle', {
        cx: String(dot.x),
        cy: String(dot.y),
        r: '2',
        fill: stroke
      })
    );
  }
  return svg;
}

function content(values: readonly ScalarValue[], locale = DEFAULT_LOCALE) {
  if (!values.length) {
    const empty = node('span', 'value-label', 'No data');
    empty.setAttribute('role', 'status');
    return [empty];
  }
  return values.map(({ value, label, display, delta, sparkline }) => {
    const group = node('div', 'value');
    if (label) group.append(node('span', 'value-label', label));
    const number = node('span', 'value-number', formatQuantity(value, display, locale));
    if (value !== null) number.title = value;
    group.append(number);
    if (delta) {
      const direction =
        delta.value === null ? null : (delta.direction ?? inferDeltaDirection(delta.value));
      const outcome = resolveDeltaOutcome(direction, delta.polarity ?? 'neutral');
      const row = node('div', 'value-delta');
      const formattedDelta = formatScalarDelta(delta.value, {
        format: delta.format,
        display: delta.format === 'percent' ? undefined : (delta.display ?? display),
        locale
      });
      row.dataset.outcome = outcome;
      if (direction) row.dataset.direction = direction;
      const valueEl = node('span', 'value-delta-value');
      if (delta.value !== null) valueEl.title = delta.value;
      const glyph = deltaGlyph(direction);
      if (glyph) {
        const glyphEl = node('span', 'value-delta-glyph', glyph);
        glyphEl.ariaHidden = 'true';
        valueEl.append(glyphEl);
        row.role = 'group';
        row.ariaLabel = `${formattedDelta}${delta.label ? ` ${delta.label}` : ''} (${outcome === 'neutral' ? direction : `${direction}, ${outcome}`})`;
      }
      valueEl.append(formattedDelta);
      row.append(valueEl);
      if (delta.label) row.append(node('span', 'value-delta-label', delta.label));
      group.append(row);
    }
    if (sparkline) group.append(renderSparkline(sparkline, display, locale));
    return group;
  });
}

function scalarView<T>(
  host: HTMLElement,
  value: T,
  options: { theme?: ChartTheme; locale?: string },
  valuesFor: (value: T) => readonly ScalarValue[],
  localeFor: (value: T) => string = () => options.locale ?? DEFAULT_LOCALE
) {
  const children = content(valuesFor(value), localeFor(value));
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
      values.replaceChildren(...content(next, localeFor(value)));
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
  return scalarView(
    host,
    compiled,
    options,
    (chart) => {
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
    },
    (chart) => chart.document.options?.locale ?? DEFAULT_LOCALE
  );
}

/** Intrinsic-size HTML readings. No Canvas, layout compiler, observer or pointer runtime. */
export function createScalar(
  host: HTMLElement,
  value: ScalarInput,
  options: { theme?: ChartTheme; locale?: string } = {}
): ChartView {
  object(options, 'options', ['theme', 'locale']);
  const locale = resolveLocale(options.locale, 'options.locale');
  return scalarView(host, value, { ...options, locale }, parseValues);
}
export type { ChartView, ChartTheme, ThemeConfig, ThemeMode } from './host.js';
