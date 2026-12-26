import type { BoundView, ViewNode } from './composition/types.js';
import { planOf } from './composition/store.js';
import { fitLabel } from './core/labels.js';
import type {
  AxisMode,
  ChartScene,
  MeasureText,
  PlotRect,
  SceneAnnotation,
  SceneMark
} from './core/scene.js';
import { ABSENCE_EMPTY, ABSENCE_PARTIAL } from './data/absence.js';
import { DEFAULT_LOCALE } from './data/number-format.js';
import { compileVisualization } from './families/compile.js';
import type { CompiledChart } from './families/metrics/document.js';
import { layoutChart } from './families/metrics/layout.js';
import { formatMetricQuantity as formatQuantity } from './families/metrics/quantity.js';
import { createProfileView, layoutProfile } from './families/profile.js';
import { createTraceView, layoutTrace } from './families/trace.js';
import { contrastingInk } from './renderers/canvas/contrast.js';
import {
  defineTheme,
  type ThemeConfig,
  type ThemeMode,
  themeMode,
  themeProperties
} from './theme/config.js';
import designTokens from './theme/design-tokens.json';
import {
  absenceHatchSpacing as tokenAbsenceHatchSpacing,
  bodySize as tokenBodySize,
  dashAbsence as tokenDashAbsence,
  dashContext as tokenDashContext,
  dashSeries as tokenDashSeries,
  labelSize as tokenLabelSize,
  lineWidth as tokenLineWidth,
  pointStroke as tokenPointStroke,
  ruleWidth as tokenRuleWidth,
  seamWidth as tokenSeamWidth
} from './theme/visual-tokens.js';

/**
 * DOM-free SVG export. Scenes come from the same family layouts as the Canvas painter, and paint
 * follows the painter's layer order; CSS custom properties resolve from the design tokens in JS.
 */

// ---------------------------------------------------------------------------------------------
// Text measurement

const NARROW = new Set("iIl1.,:;|!'");
const WIDE = new Set('mMwW@%');

/** Canvas-free width estimate for Inter with tabular numerals, ASCII and CJK text. */
export function createApproxMeasureText(fontSize = 11): MeasureText {
  if (!(Number.isFinite(fontSize) && fontSize > 0))
    throw new TypeError('fontSize must be a positive number.');
  const measure = (text: string): number => {
    let units = 0;
    for (const char of String(text)) {
      const code = char.codePointAt(0)!;
      if (code >= 48 && code <= 57) units += 0.6;
      else if (NARROW.has(char)) units += 0.3;
      else if (WIDE.has(char)) units += 0.86;
      else if (code >= 65 && code <= 90) units += 0.68;
      else if (
        (code >= 0x2e80 && code <= 0x9fff) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xff00 && code <= 0xffef) ||
        code >= 0x1f000
      )
        units += 1;
      else if (code >= 0x300 && code <= 0x36f) units += 0;
      else units += 0.56;
    }
    return units * fontSize;
  };
  return Object.assign(measure, { fontSize });
}

// ---------------------------------------------------------------------------------------------
// Color resolution

type Rgba = readonly [number, number, number, number];
type Scheme = 'light' | 'dark';

interface TokenNode {
  type?: string;
  value?: unknown;
  css?: string;
}

const REFERENCE = /\{([\w.-]+)\}/g;
let tokenProperties: ReadonlyMap<string, string> | null = null;

/** CSS custom properties exactly as `pnpm tokens:generate` emits them. */
function designProperties(): ReadonlyMap<string, string> {
  if (tokenProperties) return tokenProperties;
  const tokens = new Map<string, TokenNode>();
  const collect = (group: unknown, path: string) => {
    if (!group || typeof group !== 'object' || Array.isArray(group)) return;
    if ('value' in group) tokens.set(path, group as TokenNode);
    else
      for (const [key, value] of Object.entries(group as Record<string, unknown>))
        collect(value, `${path}.${key}`);
  };
  const catalog = designTokens as unknown as Record<string, unknown>;
  for (const layer of ['foundation', 'semantic', 'component']) collect(catalog[layer], layer);
  const resolve = (path: string, stack: readonly string[]): string => {
    const token = tokens.get(path);
    if (!token || stack.includes(path)) return '';
    const value = token.value;
    if (typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.join(' ');
    if (value && typeof value === 'object') {
      const { light, dark } = value as { light?: unknown; dark?: unknown };
      return `light-dark(${String(light)}, ${String(dark)})`;
    }
    if (typeof value !== 'string') return '';
    const alias = /^\{([\w.-]+)\}$/.exec(value)?.[1];
    if (alias && !tokens.get(alias)?.css) return resolve(alias, [...stack, path]);
    return value.replace(REFERENCE, (_, target: string) => {
      const css = tokens.get(target)?.css;
      return css ? `var(${css})` : resolve(target, [...stack, path]);
    });
  };
  const properties = new Map<string, string>();
  for (const [path, token] of tokens) if (token.css) properties.set(token.css, resolve(path, []));
  tokenProperties = properties;
  return properties;
}

const NAMED: Record<string, Rgba> = {
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  transparent: [0, 0, 0, 0],
  red: [255, 0, 0, 1],
  green: [0, 128, 0, 1],
  blue: [0, 0, 255, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1]
};

/** Split top-level comma-separated arguments. */
function splitArguments(value: string): string[] {
  const parts: string[] = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

/** `name(args)` when the outer parentheses enclose the whole expression. */
function functionCall(value: string): { name: string; args: string } | null {
  const match = /^([a-z-]+)\(/i.exec(value);
  if (!match || !value.endsWith(')')) return null;
  let depth = 0;
  for (let i = match[0].length - 1; i < value.length; i++) {
    if (value[i] === '(') depth++;
    else if (value[i] === ')' && --depth === 0 && i !== value.length - 1) return null;
  }
  return { name: match[1].toLowerCase(), args: value.slice(match[0].length, -1) };
}

function channel(value: string, max: number): number {
  const text = value.trim();
  const number = text.endsWith('%') ? (Number.parseFloat(text) / 100) * max : Number(text);
  return Number.isFinite(number) ? Math.max(0, Math.min(max, number)) : Number.NaN;
}

function hexColor(value: string): Rgba | null {
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(value)?.[1];
  if (!hex) return null;
  const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex;
  const n = (i: number) => Number.parseInt(full.slice(i * 2, i * 2 + 2), 16);
  return [n(0), n(1), n(2), full.length === 8 ? n(3) / 255 : 1];
}

class ColorResolver {
  private cache = new Map<string, Rgba | null>();
  constructor(
    readonly scheme: Scheme,
    private properties: ReadonlyMap<string, string>
  ) {}
  property(name: string): string | undefined {
    return this.properties.get(name);
  }
  resolve(value: string): Rgba | null {
    const key = value.trim();
    if (this.cache.has(key)) return this.cache.get(key)!;
    const resolved = this.evaluate(key, 0);
    if (this.cache.size > 1024) this.cache.clear();
    this.cache.set(key, resolved);
    return resolved;
  }
  private evaluate(input: string, depth: number): Rgba | null {
    const value = input.trim();
    if (!value || depth > 24) return null;
    const lower = value.toLowerCase();
    if (lower === 'none') return null;
    if (lower === 'currentcolor') return this.evaluate('var(--color-text-primary)', depth + 1);
    if (lower in NAMED) return NAMED[lower];
    if (value.startsWith('#')) return hexColor(value);
    const call = functionCall(value);
    if (!call) return null;
    const args = splitArguments(call.args);
    switch (call.name) {
      case 'var': {
        const name = args[0];
        const property = this.properties.get(name);
        const resolved = property === undefined ? null : this.evaluate(property, depth + 1);
        if (resolved) return resolved;
        const fallback = call.args.slice(call.args.indexOf(',') + 1);
        return args.length > 1 ? this.evaluate(fallback, depth + 1) : null;
      }
      case 'light-dark':
        return args.length === 2
          ? this.evaluate(this.scheme === 'dark' ? args[1] : args[0], depth + 1)
          : null;
      case 'rgb':
      case 'rgba': {
        const parts =
          args.length >= 3
            ? args
            : call.args
                .trim()
                .split(/\s*\/\s*|\s+/)
                .filter(Boolean);
        if (parts.length < 3) return null;
        const [r, g, b] = parts.slice(0, 3).map((part) => channel(part, 255));
        const a = parts.length > 3 ? channel(parts[3], 1) : 1;
        return [r, g, b, a].every(Number.isFinite) ? [r, g, b, a] : null;
      }
      case 'color': {
        const match = /^srgb\s+(\S+)\s+(\S+)\s+(\S+)(?:\s*\/\s*(\S+))?$/i.exec(call.args.trim());
        if (!match) return null;
        const rgb = match.slice(1, 4).map((part) => channel(part, 1) * 255);
        const a = match[4] === undefined ? 1 : channel(match[4], 1);
        return [rgb[0], rgb[1], rgb[2], a].every(Number.isFinite)
          ? [rgb[0], rgb[1], rgb[2], a]
          : null;
      }
      case 'color-mix':
        return this.mix(args, depth);
      default:
        return null;
    }
  }
  /** CSS Color 5 `color-mix(in srgb, …)` with premultiplied alpha. */
  private mix(args: string[], depth: number): Rgba | null {
    if (args.length !== 3 || !/^in\s+srgb$/i.test(args[0])) return null;
    const parse = (part: string) => {
      const percent = /\s(-?\d*\.?\d+)%$/.exec(part) ?? /^(-?\d*\.?\d+)%\s/.exec(part);
      const color = percent ? part.replace(percent[0], ' ').trim() : part;
      return { color: this.evaluate(color, depth + 1), percent: percent ? +percent[1] : null };
    };
    const a = parse(args[1]),
      b = parse(args[2]);
    if (!a.color || !b.color) return null;
    let p1 = a.percent,
      p2 = b.percent;
    if (p1 === null && p2 === null) p1 = p2 = 50;
    else if (p1 === null) p1 = 100 - p2!;
    else if (p2 === null) p2 = 100 - p1;
    const sum = p1 + p2!;
    if (!(sum > 0)) return null;
    const w1 = p1 / sum,
      w2 = p2! / sum,
      multiplier = Math.min(1, sum / 100);
    const alpha = a.color[3] * w1 + b.color[3] * w2;
    if (alpha <= 0) return [0, 0, 0, 0];
    const mixed = [0, 1, 2].map(
      (i) => (a.color![i] * a.color![3] * w1 + b.color![i] * b.color![3] * w2) / alpha
    );
    return [mixed[0], mixed[1], mixed[2], alpha * multiplier];
  }
}

const css = (color: Rgba) =>
  `rgba(${color
    .slice(0, 3)
    .map((value) => Math.round(value))
    .join(', ')}, ${round(color[3], 4)})`;
const hex = (color: Rgba) =>
  `#${color
    .slice(0, 3)
    .map((value) =>
      Math.round(Math.max(0, Math.min(255, value)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;

// ---------------------------------------------------------------------------------------------
// XML helpers

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;'
};
/** Escape text and attribute values; characters invalid in XML 1.0 are dropped. */
function escapeXml(value: unknown): string {
  let out = '';
  for (const char of String(value)) {
    const code = char.codePointAt(0)!;
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0xfffe)
      continue;
    if (code === 0xffff || (code >= 0xd800 && code <= 0xdfff)) continue;
    out += ESCAPES[char] ?? char;
  }
  return out;
}
function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  const result = Math.round(value * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
}
function num(value: number): string {
  return Number.isFinite(value) ? String(round(value)) : '0';
}
type Attributes = Record<string, string | number | undefined | null | false>;
function attributes(values: Attributes): string {
  let out = '';
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === false) continue;
    out += ` ${key}="${escapeXml(typeof value === 'number' ? num(value) : value)}"`;
  }
  return out;
}
function element(name: string, values: Attributes, content?: string): string {
  return content === undefined
    ? `<${name}${attributes(values)}/>`
    : `<${name}${attributes(values)}>${content}</${name}>`;
}

/** Deterministic id prefix so several inline exports never share `<defs>` ids. */
function hashId(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `sv${(hash >>> 0).toString(36)}`;
}

// ---------------------------------------------------------------------------------------------
// Options and theme

export interface SvgRenderOptions {
  width?: number;
  height?: number;
  axes?: AxisMode;
  theme?: ThemeMode | ThemeConfig;
  includeBackground?: boolean;
  includeHeader?: boolean;
}

interface SvgTheme {
  colors: ColorResolver;
  scale: number;
  fontFamily: string;
  labelSize: number;
}

function svgTheme(theme: ThemeMode | ThemeConfig | undefined): SvgTheme {
  const normalized = defineTheme(theme ?? 'light');
  const scheme: Scheme = themeMode(normalized) === 'dark' ? 'dark' : 'light';
  const properties = new Map(designProperties());
  for (const [name, value] of Object.entries(themeProperties(normalized)))
    properties.set(name, value);
  const fontSize = typeof normalized === 'string' ? undefined : normalized.fontSize;
  const scale = (fontSize ?? tokenBodySize) / tokenBodySize;
  return {
    colors: new ColorResolver(scheme, properties),
    scale,
    fontFamily: properties.get('--font-sans') ?? 'sans-serif',
    labelSize: tokenLabelSize * scale
  };
}

function dimension(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    throw new TypeError(`${name} must be a positive finite number.`);
  return value;
}

// ---------------------------------------------------------------------------------------------
// Painter

class SvgPainter {
  readonly defs: string[] = [];
  private patterns = new Map<string, string>();
  private gradients = 0;
  readonly measure: MeasureText;
  constructor(
    readonly theme: SvgTheme,
    readonly id: string
  ) {
    this.measure = createApproxMeasureText(theme.labelSize);
  }
  color(value: string | undefined): Rgba | null {
    return value === undefined ? null : this.theme.colors.resolve(value);
  }
  /** Paint attributes; translucent paint uses `*-opacity` for SVG 1.1 consumers. */
  paint(kind: 'fill' | 'stroke' | 'stop-color', value: string | undefined): Attributes {
    const color = this.color(value);
    const opacity = kind === 'stop-color' ? 'stop-opacity' : `${kind}-opacity`;
    if (!color || color[3] <= 0)
      return kind === 'stop-color' ? { [kind]: '#000000', [opacity]: 0 } : { [kind]: 'none' };
    return { [kind]: hex(color), [opacity]: color[3] < 1 ? round(color[3], 3) : undefined };
  }
  visible(value: string | undefined): boolean {
    const color = this.color(value);
    return !!color && color[3] > 0;
  }
  /** Readable ink against a resolved background: preferred inks at 4.5:1, then black/white. */
  ink(background: string, fallback: string, preferred: readonly string[] = []): string {
    const surface = this.color('var(--color-surface)') ?? ([255, 255, 255, 1] as Rgba);
    const back = this.color(background);
    const fallbackColor = this.color(fallback);
    if (!back) return fallback;
    const candidates = preferred
      .map((value) => ({ value, color: this.color(value) }))
      .filter((entry): entry is { value: string; color: Rgba } => !!entry.color);
    const chosen = contrastingInk(
      css(back),
      css(surface),
      fallbackColor ? css(fallbackColor) : '#000000',
      candidates.map((entry) => css(entry.color))
    );
    return candidates.find((entry) => css(entry.color) === chosen)?.value ?? chosen;
  }
  hatch(stroke: string, spacing: number): string {
    const key = `${stroke}\0${spacing}`;
    let id = this.patterns.get(key);
    if (id) return id;
    id = `${this.id}-hatch-${this.patterns.size}`;
    this.patterns.set(key, id);
    const s = spacing;
    this.defs.push(
      element(
        'pattern',
        { id, patternUnits: 'userSpaceOnUse', width: s, height: s },
        element('path', {
          d: `M${-s / 4} ${s / 4}L${s / 4} ${-s / 4}M0 ${s}L${s} 0M${(s * 3) / 4} ${(s * 5) / 4}L${(s * 5) / 4} ${(s * 3) / 4}`,
          fill: 'none',
          ...this.paint('stroke', stroke),
          'stroke-width': tokenRuleWidth
        })
      )
    );
    return id;
  }
  gradient(rect: PlotRect, stops: readonly string[]): string {
    const id = `${this.id}-gradient-${this.gradients++}`;
    const count = stops.length;
    this.defs.push(
      element(
        'linearGradient',
        {
          id,
          gradientUnits: 'userSpaceOnUse',
          x1: rect.x,
          y1: rect.y,
          x2: rect.x + rect.width,
          y2: rect.y
        },
        stops
          .map((stop, i) =>
            element('stop', {
              offset: count === 1 ? 0 : round(i / (count - 1), 4),
              ...this.paint('stop-color', stop)
            })
          )
          .join('')
      )
    );
    return id;
  }
  /** One-pixel rule snapped like the Canvas painter at 1× density. */
  rule(x1: number, y1: number, x2: number, y2: number, color: string, dash?: readonly number[]) {
    const vertical = x1 === x2;
    const snap = (value: number) => Math.round(value - 0.5) + 0.5;
    if (vertical) x1 = x2 = snap(x1);
    else y1 = y2 = snap(y1);
    return element('line', {
      x1,
      y1,
      x2,
      y2,
      ...this.paint('stroke', color),
      'stroke-width': Math.max(1, Math.round(tokenRuleWidth)),
      'stroke-dasharray': dash?.length ? dash.join(' ') : undefined
    });
  }
  text(
    text: string,
    x: number,
    y: number,
    fill: string,
    options: {
      anchor?: 'start' | 'middle' | 'end';
      size?: number;
      weight?: number;
      halo?: boolean;
      transform?: string;
      opacity?: number;
    } = {}
  ): string {
    if (!text) return '';
    const size = options.size ?? this.theme.labelSize;
    return element(
      'text',
      {
        x: options.transform ? undefined : x,
        y: options.transform ? undefined : y,
        transform: options.transform,
        'dominant-baseline': 'central',
        'text-anchor': options.anchor && options.anchor !== 'start' ? options.anchor : undefined,
        'font-size': size !== this.theme.labelSize ? round(size) : undefined,
        'font-weight': options.weight && options.weight !== 400 ? options.weight : undefined,
        opacity:
          options.opacity !== undefined && options.opacity !== 1 ? options.opacity : undefined,
        ...this.paint('fill', fill),
        ...(options.halo
          ? {
              ...this.paint('stroke', 'var(--color-surface)'),
              'stroke-width': 3,
              'stroke-linejoin': 'round',
              'paint-order': 'stroke'
            }
          : {})
      },
      escapeXml(text)
    );
  }
  mark(mark: SceneMark): string {
    switch (mark.kind) {
      case 'rect':
        return this.rect(mark);
      case 'circle': {
        const fill = mark.fill === 'none' ? { fill: 'none' } : this.paint('fill', mark.fill);
        const stroke =
          mark.stroke === 'none'
            ? {}
            : {
                ...this.paint('stroke', mark.stroke ?? 'var(--color-surface)'),
                'stroke-width': tokenPointStroke
              };
        return element('circle', {
          cx: mark.x,
          cy: mark.y,
          r: Math.max(0, mark.radius),
          ...fill,
          ...stroke,
          opacity: mark.opacity !== undefined && mark.opacity !== 1 ? mark.opacity : undefined
        });
      }
      case 'path': {
        const stroked = mark.stroke && mark.stroke !== 'none' && this.visible(mark.stroke);
        const dash = mark.dash ?? (mark.dashed ? tokenDashSeries : undefined);
        if (mark.fill === 'none' && !stroked) return '';
        return element('path', {
          d: mark.d,
          ...(mark.fill === 'none' ? { fill: 'none' } : this.paint('fill', mark.fill)),
          ...(stroked
            ? {
                ...this.paint('stroke', mark.stroke),
                'stroke-width':
                  mark.strokeWidth ?? (mark.fill === 'none' ? tokenLineWidth : tokenSeamWidth),
                'stroke-dasharray': dash?.length ? dash.join(' ') : undefined,
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round'
              }
            : {}),
          opacity: mark.opacity !== undefined && mark.opacity !== 1 ? mark.opacity : undefined
        });
      }
      case 'text': {
        const fill = mark.contrastAgainst
          ? this.ink(mark.contrastAgainst, mark.fill, mark.contrastInks)
          : mark.fill;
        return this.text(mark.text, mark.x, mark.y, fill, {
          anchor: mark.align === 'end' ? 'end' : mark.align === 'center' ? 'middle' : 'start',
          size: mark.fontSize ?? this.theme.labelSize,
          weight: mark.fontWeight,
          opacity: mark.opacity
        });
      }
    }
  }
  private rect(mark: Extract<SceneMark, { kind: 'rect' }>): string {
    const opacity = mark.opacity !== undefined && mark.opacity !== 1 ? mark.opacity : undefined;
    const extended =
      !!mark.gradient?.length || !!mark.hatch || !!mark.stroke || (mark.radius ?? 0) > 0;
    if (!extended) {
      if (mark.fill === 'none' || !this.visible(mark.fill)) return '';
      // Snap straight edges like the Canvas painter, keeping sub-pixel marks.
      let { x, y, width, height } = mark;
      if (width >= 1) {
        x = Math.round(mark.x);
        width = Math.round(mark.x + mark.width) - x;
      }
      if (height >= 1) {
        y = Math.round(mark.y);
        height = Math.round(mark.y + mark.height) - y;
      }
      if (!(width > 0 && height > 0)) return '';
      return element('rect', { x, y, width, height, opacity, ...this.paint('fill', mark.fill) });
    }
    if (!(mark.width > 0 && mark.height > 0)) return '';
    const radius = Math.max(0, Math.min(mark.radius ?? 0, mark.width / 2, mark.height / 2));
    const box = { x: mark.x, y: mark.y, width: mark.width, height: mark.height };
    const rx = radius > 0 ? radius : undefined;
    let out = '';
    if (mark.gradient?.length)
      out += element('rect', { ...box, rx, fill: `url(#${this.gradient(mark, mark.gradient)})` });
    else if (mark.fill !== 'none' && this.visible(mark.fill))
      out += element('rect', { ...box, rx, ...this.paint('fill', mark.fill) });
    if (mark.hatch) {
      const light = this.ink(mark.fill, 'var(--color-text-primary)') === '#ffffff';
      const stroke = light ? 'rgba(255, 255, 255, 0.17)' : 'rgba(0, 0, 0, 0.15)';
      out += element('rect', { ...box, rx, fill: `url(#${this.hatch(stroke, 8)})` });
    }
    if (mark.stroke && mark.stroke !== 'none' && this.visible(mark.stroke)) {
      const width = mark.strokeWidth ?? 1;
      const inset = Math.min(width / 2, mark.width / 2, mark.height / 2);
      out += element('rect', {
        x: mark.x + inset,
        y: mark.y + inset,
        width: Math.max(0, mark.width - inset * 2),
        height: Math.max(0, mark.height - inset * 2),
        rx: radius - inset > 0 ? radius - inset : undefined,
        fill: 'none',
        ...this.paint('stroke', mark.stroke),
        'stroke-width': width,
        'stroke-dasharray': mark.dash?.length ? mark.dash.join(' ') : undefined
      });
    }
    return opacity !== undefined && out ? element('g', { opacity }, out) : out;
  }
}

// ---------------------------------------------------------------------------------------------
// Scene layers

function axesLayer(painter: SvgPainter, scene: ChartScene<unknown>): string {
  const r = scene.rect;
  if (!r) return '';
  const label = 'var(--color-chart-label, var(--color-text-tertiary))';
  const baseline = 'var(--color-chart-baseline, var(--color-chart-axis))';
  const grid = 'var(--color-chart-grid, var(--color-border-light))';
  const fontSize = painter.theme.labelSize;
  const rules: string[] = [],
    texts: string[] = [];
  for (const tick of scene.yTicks) {
    if (scene.axisStyle !== 'minimal' && tick.position !== scene.baseline)
      rules.push(painter.rule(r.x, tick.position, r.x + r.width, tick.position, grid));
    texts.push(painter.text(tick.label, r.x - 8, tick.position, label, { anchor: 'end' }));
  }
  if (scene.baseline !== undefined)
    rules.push(painter.rule(r.x, scene.baseline, r.x + r.width, scene.baseline, baseline));
  for (const tick of scene.xTicks) {
    if (scene.axisStyle !== 'minimal')
      rules.push(
        painter.rule(tick.position, r.y + r.height, tick.position, r.y + r.height + 3, baseline)
      );
    texts.push(
      painter.text(tick.label, tick.labelPosition ?? tick.position, r.y + r.height + 17, label)
    );
  }
  const secondary = 'var(--color-text-secondary)';
  if (scene.xTitle)
    texts.push(
      painter.text(
        scene.xTitle,
        r.x + r.width / 2,
        scene.height - Math.max(10, fontSize / 2 + 2),
        secondary,
        { anchor: 'middle' }
      )
    );
  if (scene.yTitle)
    texts.push(
      painter.text(scene.yTitle, 0, 0, secondary, {
        anchor: 'middle',
        transform: `translate(${num(Math.max(14, fontSize / 2 + 2))} ${num(r.y + r.height / 2)}) rotate(-90)`
      })
    );
  const content = rules.join('') + texts.join('');
  return content ? element('g', { class: 'axes' }, content) : '';
}

function absenceLayer(painter: SvgPainter, scene: ChartScene<unknown>): string {
  let out = '';
  if (scene.partial)
    out += element('rect', {
      x: scene.partial.x,
      y: scene.partial.y,
      width: Math.max(0, scene.partial.width),
      height: Math.max(0, scene.partial.height),
      ...painter.paint('fill', 'var(--color-chart-absence-partial)')
    });
  const plot = scene.rect;
  const border = 'var(--color-chart-absence-border)';
  for (const gap of scene.gaps ?? []) {
    if (!(gap.width > 0 && gap.height > 0)) continue;
    const box = { x: gap.x, y: gap.y, width: gap.width, height: gap.height };
    out += element('rect', {
      ...box,
      ...painter.paint(
        'fill',
        gap.omitted ? 'var(--color-chart-absence-omitted)' : 'var(--color-chart-absence-gap)'
      )
    });
    if (gap.omitted) {
      if (gap.width > 1 && gap.height > 1)
        out += element('rect', {
          x: gap.x + 0.5,
          y: gap.y + 0.5,
          width: gap.width - 1,
          height: gap.height - 1,
          fill: 'none',
          ...painter.paint('stroke', border),
          'stroke-width': tokenRuleWidth,
          'stroke-dasharray': tokenDashAbsence.join(' ')
        });
      continue;
    }
    const pattern = painter.hatch('var(--color-chart-absence-hatch)', tokenAbsenceHatchSpacing);
    out += element('rect', { ...box, fill: `url(#${pattern})` });
    if (plot) {
      if (gap.x > plot.x + 0.5)
        out += painter.rule(gap.x, gap.y, gap.x, gap.y + gap.height, border, tokenDashAbsence);
      if (gap.x + gap.width < plot.x + plot.width - 0.5)
        out += painter.rule(
          gap.x + gap.width,
          gap.y,
          gap.x + gap.width,
          gap.y + gap.height,
          border,
          tokenDashAbsence
        );
    }
    if (gap.width >= 36 && gap.height >= painter.theme.labelSize + 8) {
      const text = fitLabel(gap.label, gap.width - 12, painter.measure);
      out += painter.text(
        text,
        gap.x + gap.width / 2,
        gap.y + gap.height / 2,
        'var(--color-text-secondary)',
        { anchor: 'middle', halo: true }
      );
    }
  }
  return out ? element('g', { class: 'absence' }, out) : '';
}

function annotationLayer(painter: SvgPainter, scene: ChartScene<unknown>): string {
  const plot = scene.rect;
  const annotations: readonly SceneAnnotation[] = scene.annotations ?? [];
  if (!plot || !annotations.length) return '';
  let out = '';
  const obstacles: [number, number, number, number, number][] = [];
  const boxes: [number, number, number, number][] = [];
  annotations.forEach((annotation, i) => {
    const line = annotation.kind === 'line';
    const cy = line ? plot.y + 4 : annotation.y;
    const r = line ? 3 : 4,
      pad = line ? 5 : 7;
    if (line)
      out += painter.rule(
        annotation.x,
        plot.y,
        annotation.x,
        plot.y + plot.height,
        annotation.color,
        tokenDashContext
      );
    out += element('circle', {
      cx: annotation.x,
      cy,
      r,
      ...painter.paint('fill', annotation.color),
      ...painter.paint('stroke', 'var(--color-surface)'),
      'stroke-width': 1.5
    });
    obstacles.push([i, annotation.x - pad, annotation.x + pad, cy - pad, cy + pad]);
  });
  const fontSize = painter.theme.labelSize;
  const half = Math.ceil(fontSize * 0.55) + 1;
  const hits = (owner: number, l: number, r: number, t: number, b: number) =>
    boxes.some(([bl, br, bt, bb]) => l < br + 4 && r > bl - 4 && t < bb + 2 && b > bt - 2) ||
    obstacles.some(([o, ol, or, ot, ob]) => o !== owner && l < or && r > ol && t < ob && b > ot);
  annotations.forEach((annotation, i) => {
    if (!annotation.label) return;
    const y = annotation.kind === 'point' ? Math.max(plot.y + 10, annotation.y - 10) : plot.y + 10;
    const top = y - half,
      bottom = y + half;
    const fullW = painter.measure(annotation.label) + 8;
    const rightSpace = plot.x + plot.width - annotation.x;
    const leftSpace = annotation.x - plot.x;
    const dirs =
      rightSpace >= fullW || rightSpace >= leftSpace ? ([1, -1] as const) : ([-1, 1] as const);
    for (const direction of dirs) {
      const x = annotation.x + direction * 6;
      const available = Math.min(120, direction > 0 ? plot.x + plot.width - x - 2 : x - plot.x - 2);
      if (available < 20) continue;
      const text = fitLabel(annotation.label, available, painter.measure);
      if (!text) continue;
      const width = painter.measure(text);
      const left = direction > 0 ? x : x - width,
        right = direction > 0 ? x + width : x;
      if (hits(i, left, right, top, bottom)) continue;
      out += painter.text(text, x, y, 'var(--color-text-secondary)', {
        anchor: direction > 0 ? 'start' : 'end',
        halo: true
      });
      boxes.push([left, right, top, bottom]);
      break;
    }
  });
  return element('g', { class: 'annotations' }, out);
}

interface HeaderText {
  title?: string;
  description?: string;
}

function headerLayer(
  painter: SvgPainter,
  width: number,
  header: HeaderText
): { svg: string; height: number } {
  const { scale } = painter.theme;
  const titleSize = 14 * scale,
    descriptionSize = 12 * scale,
    inset = 12;
  let y = inset,
    svg = '';
  const available = width - inset * 2;
  if (header.title) {
    const measure = createApproxMeasureText(titleSize);
    const text = fitLabel(header.title, available, measure);
    svg += painter.text(text, inset, y + titleSize * 0.7, 'var(--color-text-primary)', {
      size: titleSize,
      weight: 600
    });
    y += titleSize * 1.4;
  }
  if (header.description) {
    const measure = createApproxMeasureText(descriptionSize);
    const text = fitLabel(header.description, available, measure);
    svg += painter.text(text, inset, y + descriptionSize * 0.7 + 2, 'var(--color-text-secondary)', {
      size: descriptionSize
    });
    y += descriptionSize * 1.4 + 2;
  }
  return svg
    ? { svg: element('g', { class: 'header' }, svg), height: Math.ceil(y + 4) }
    : { svg, height: 0 };
}

interface DocumentText {
  title?: string;
  description?: string;
  ariaLabel?: string;
}

function svgDocument(
  painter: SvgPainter,
  width: number,
  bodyHeight: number,
  body: string,
  options: SvgRenderOptions,
  text: DocumentText
): string {
  const header =
    options.includeHeader === true ? headerLayer(painter, width, text) : { svg: '', height: 0 };
  const height = bodyHeight + header.height;
  const id = painter.id;
  const label = text.title || text.ariaLabel || 'Chart';
  const description = text.description ?? (text.title ? text.ariaLabel : undefined);
  const background =
    options.includeBackground === false
      ? ''
      : element('rect', {
          class: 'background',
          width,
          height,
          ...painter.paint('fill', 'var(--color-surface)')
        });
  const defs = painter.defs.length ? `<defs>${painter.defs.join('')}</defs>` : '';
  const content = header.height
    ? element('g', { transform: `translate(0 ${num(header.height)})` }, body)
    : body;
  return (
    `<svg${attributes({
      xmlns: 'http://www.w3.org/2000/svg',
      width: num(width),
      height: num(height),
      viewBox: `0 0 ${num(width)} ${num(height)}`,
      role: 'img',
      'aria-labelledby': description ? `${id}-title ${id}-desc` : `${id}-title`,
      'font-family': painter.theme.fontFamily,
      'font-size': round(painter.theme.labelSize),
      style: 'font-variant-numeric:tabular-nums;font-feature-settings:"tnum"'
    })}>` +
    element('title', { id: `${id}-title` }, escapeXml(label)) +
    (description ? element('desc', { id: `${id}-desc` }, escapeXml(description)) : '') +
    background +
    header.svg +
    defs +
    content +
    '</svg>'
  );
}

function sceneBody(painter: SvgPainter, scene: ChartScene<unknown>): string {
  let body = axesLayer(painter, scene);
  const clip = scene.clipRect ?? scene.rect;
  let clipped = absenceLayer(painter, scene);
  clipped += scene.marks.map((mark) => painter.mark(mark)).join('');
  let labels = (scene.labels ?? []).map((mark) => painter.mark(mark)).join('');
  if (scene.partial && scene.rect && scene.rect.width >= 100)
    labels += painter.text(
      ABSENCE_PARTIAL,
      scene.rect.x + scene.rect.width,
      scene.rect.y - 8,
      'var(--color-text-tertiary)',
      { anchor: 'end' }
    );
  if (scene.center) {
    const { scale } = painter.theme;
    const cx = scene.width / 2,
      cy = scene.height / 2;
    const label = fitLabel(
      scene.center.label,
      scene.width * 0.35,
      createApproxMeasureText(12 * scale)
    );
    labels += painter.text(scene.center.value, cx, cy - 7 * scale, 'var(--color-text-primary)', {
      anchor: 'middle',
      size: 20 * scale,
      weight: 600
    });
    labels += painter.text(label, cx, cy + 11 * scale, 'var(--color-text-secondary)', {
      anchor: 'middle',
      size: 12 * scale
    });
  }
  const annotations = annotationLayer(painter, scene);
  if (clip) {
    painter.defs.unshift(
      element(
        'clipPath',
        { id: `${painter.id}-clip` },
        element('rect', {
          x: clip.x,
          y: clip.y,
          width: Math.max(0, clip.width),
          height: Math.max(0, clip.height)
        })
      )
    );
  }
  const clipAttribute = clip ? `url(#${painter.id}-clip)` : undefined;
  if (clipped) body += element('g', { class: 'marks', 'clip-path': clipAttribute }, clipped);
  if (labels) body += element('g', { class: 'labels' }, labels);
  if (annotations) body += element('g', { 'clip-path': clipAttribute }, annotations);
  return body;
}

function sceneId(scene: ChartScene<unknown>, extra: string): string {
  let signature = `${scene.width}x${scene.height}:${extra}:${scene.ariaLabel}`;
  for (const mark of scene.marks)
    signature +=
      mark.kind === 'path'
        ? mark.d.slice(0, 64)
        : mark.kind === 'text'
          ? mark.text
          : `${mark.x},${mark.y}`;
  return hashId(signature);
}

/** Render a laid-out scene to a standalone SVG string. */
export function renderSceneToSvg(
  scene: ChartScene<unknown>,
  options: SvgRenderOptions & { title?: string; description?: string } = {}
): string {
  if (!scene || typeof scene !== 'object') throw new TypeError('Expected a chart scene.');
  if (!(scene.width > 0 && scene.height > 0 && Number.isFinite(scene.width + scene.height)))
    throw new Error('Scene dimensions must be finite and positive.');
  const theme = svgTheme(options.theme);
  const painter = new SvgPainter(
    theme,
    sceneId(scene, `${theme.colors.scheme}:${options.title ?? ''}`)
  );
  const body = sceneBody(painter, scene);
  return svgDocument(painter, scene.width, scene.height, body, options, {
    title: options.title,
    description: options.description,
    ariaLabel: scene.ariaLabel
  });
}

// ---------------------------------------------------------------------------------------------
// Documents

function aggregateBody(
  painter: SvgPainter,
  chart: CompiledChart,
  width: number,
  height: number
): { body: string; ariaLabel: string } {
  const mapping = chart.config.mapping;
  const locale = chart.document.options?.locale ?? DEFAULT_LOCALE;
  const row = chart.document.data.rows[0];
  const { scale } = painter.theme;
  if (mapping.kind !== 'aggregate' || !row) {
    return {
      body: painter.text(ABSENCE_EMPTY, width / 2, height / 2, 'var(--color-text-secondary)', {
        anchor: 'middle',
        size: 13 * scale
      }),
      ariaLabel: ABSENCE_EMPTY
    };
  }
  const values = mapping.values.map((id) => {
    const column = chart.dataset.columns.find((column) => column.id === id)!;
    return {
      label: column.label,
      value: formatQuantity(row[column.columnIndex], chart.displays.get(id), locale)
    };
  });
  const inset = 16;
  const columns = Math.max(1, Math.min(values.length, Math.floor((width - inset) / 140) || 1));
  const rows = Math.ceil(values.length / columns);
  const cellWidth = (width - inset * 2) / columns;
  const labelSize = 12 * scale,
    metricSize = 28 * scale,
    gap = 6 * scale;
  const blockHeight = labelSize * 1.4 + gap + metricSize * 1.2;
  const rowHeight = blockHeight + 16 * scale;
  const top = Math.max(inset, (height - rows * rowHeight + 16 * scale) / 2);
  const labelMeasure = createApproxMeasureText(labelSize);
  let body = '';
  values.forEach((entry, i) => {
    const x = inset + (i % columns) * cellWidth;
    const y = top + Math.floor(i / columns) * rowHeight;
    const available = Math.max(0, cellWidth - 12);
    const natural = createApproxMeasureText(metricSize)(entry.value);
    const size =
      natural > available && natural > 0 ? metricSize * (available / natural) : metricSize;
    const content =
      painter.text(
        fitLabel(entry.label, available, labelMeasure),
        x,
        y + labelSize * 0.7,
        'var(--color-text-secondary)',
        { size: labelSize }
      ) +
      painter.text(
        entry.value,
        x,
        y + labelSize * 1.4 + gap + metricSize * 0.6,
        'var(--color-text-primary)',
        { size: Math.max(1, size), weight: 600 }
      );
    body += element(
      'g',
      { role: 'group', 'aria-label': `${entry.label}: ${entry.value}` },
      content
    );
  });
  return {
    body: element('g', { class: 'values' }, body),
    ariaLabel: values.map((entry) => `${entry.label}: ${entry.value}`).join('; ')
  };
}

/** Compile any ScopeView document and render it to a standalone SVG string. */
export function renderDocumentToSvg(input: unknown, options: SvgRenderOptions = {}): string {
  const width = dimension(options.width, 640, 'width');
  const totalHeight = dimension(options.height, 240, 'height');
  const compiled = compileVisualization(input);
  const theme = svgTheme(options.theme);
  const source = compiled.document as { title?: string; description?: string };
  const text = { title: source.title, description: source.description };
  // The header shares the requested height so the exported size matches the request.
  const headerHeight =
    options.includeHeader === true
      ? headerLayer(new SvgPainter(theme, 'probe'), width, text).height
      : 0;
  const height = totalHeight - headerHeight;
  if (height <= 0)
    throw new RangeError('SVG height must leave room for the plot below the header.');
  const measure = createApproxMeasureText(theme.labelSize);
  if (compiled.kind === 'metric' && compiled.chart.config.mapping.kind === 'aggregate') {
    const row = compiled.chart.document.data.rows[0] ?? [];
    const painter = new SvgPainter(
      theme,
      hashId(`kpi:${width}x${height}:${text.title ?? ''}:${JSON.stringify(row)}`)
    );
    const { body, ariaLabel } = aggregateBody(painter, compiled.chart, width, height);
    return svgDocument(painter, width, height, body, options, { ...text, ariaLabel });
  }
  const scene: ChartScene<unknown> =
    compiled.kind === 'metric'
      ? layoutChart(compiled.chart, new Set(), width, height, measure, options.axes)
      : compiled.kind === 'trace'
        ? layoutTrace(createTraceView(compiled), width, height, measure)
        : layoutProfile(createProfileView(compiled), width, height, measure);
  return renderSceneToSvg(scene, { ...options, ...text });
}

/** Static composition. Reserve complete table rows before distributing free height to plots. */
export function renderViewToSvg(
  view: BoundView,
  options: { width: number; height: number; theme?: ThemeMode | ThemeConfig }
): string {
  const { width, height } = options;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)))
    throw new RangeError('Expected positive finite view dimensions.');
  const { root, leaves } = planOf(view);
  const theme = svgTheme(options.theme);
  const font = tokenBodySize * theme.scale,
    line = Math.ceil(font * 1.8);
  const measure = createApproxMeasureText(font);
  const gap = 12;
  const painter = new SvgPainter(
    theme,
    hashId(JSON.stringify([width, height, root, Array.from(leaves.values(), (l) => l.snapshot)]))
  );
  const grids = new Map<ViewNode, { items: [ViewNode, number][]; min: number; flex: boolean }[]>();
  const sizes = new Map<ViewNode, { min: number; flex: boolean }>();
  function size(n: ViewNode): { min: number; flex: boolean } {
    let min = line,
      flex = false;
    if (n.kind === 'group') {
      const parts = n.children.map(size);
      min =
        n.direction === 'row'
          ? Math.max(...parts.map((p) => p.min))
          : parts.reduce((s, p) => s + p.min + gap, -gap);
      flex = parts.some((p) => p.flex);
    } else if (n.kind === 'grid') {
      const cols = n.columns ?? 12;
      const rows: { items: [ViewNode, number][]; used: number; min: number; flex: boolean }[] = [];
      for (const child of n.children) {
        const span = Math.min(cols, child.span ?? cols);
        const s = size(child);
        let row = rows.at(-1);
        if (!row || row.used + span > cols) {
          row = { items: [], used: 0, min: 0, flex: false };
          rows.push(row);
        }
        row.items.push([child, span]);
        row.used += span;
        row.min = Math.max(row.min, s.min);
        row.flex ||= s.flex;
      }
      grids.set(n, rows);
      min = rows.reduce((s, r) => s + r.min + gap, -gap);
      flex = rows.some((r) => r.flex);
    } else if (n.kind === 'table') {
      min = line * (1 + leaves.get(n.id)!.rows.length) + (n.title ? line : 0);
    } else if (n.kind === 'chart') {
      const mapping = leaves.get(n.id)!.chart!.config.mapping;
      min =
        (mapping.kind === 'aggregate' ? Math.ceil(80 * theme.scale) : 96) + (n.title ? line : 0);
      flex = true;
    }
    const value = { min, flex };
    sizes.set(n, value);
    return value;
  }
  if (size(root).min > height)
    throw new RangeError('Increase SVG height to fit the complete view.');
  let seq = 0;
  function draw(n: ViewNode, w: number, h: number, title = false): string {
    if (w <= 0) throw new RangeError('Increase SVG width to fit the complete view.');
    if (n.kind === 'group') {
      const row = n.direction === 'row';
      const cols = n.children.length;
      const heading = !row && ['chart', 'table'].includes(n.children[1]?.kind);
      const extra =
        (h - sizes.get(n)!.min) / Math.max(1, n.children.filter((c) => sizes.get(c)!.flex).length);
      let offset = 0;
      return n.children
        .map((child, i) => {
          const { flex, min } = sizes.get(child)!;
          const cw = row ? (w - gap * (cols - 1)) / cols : w,
            ch = row ? h : min + (flex ? extra : 0);
          const result = element(
            'g',
            {
              transform: `translate(${row ? num(offset) : 0} ${row ? 0 : num(offset)})`
            },
            draw(child, cw, ch, heading && i === 0)
          );
          offset += gap + (row ? cw : ch);
          return result;
        })
        .join('');
    }
    if (n.kind === 'grid') {
      const cols = n.columns ?? 12;
      const rows = grids.get(n)!;
      const extra = (h - sizes.get(n)!.min) / Math.max(1, rows.filter((r) => r.flex).length);
      const track = (w - gap * (cols - 1)) / cols;
      let y = 0;
      return rows
        .map((row) => {
          const rh = row.min + (row.flex ? extra : 0);
          let col = 0;
          const out = row.items
            .map(([child, span]) => {
              const x = col * (track + gap);
              col += span;
              return element(
                'g',
                { transform: `translate(${num(x)} ${num(y)})` },
                draw(child, span * track + (span - 1) * gap, rh)
              );
            })
            .join('');
          y += rh + gap;
          return out;
        })
        .join('');
    }
    const label = (
      s: string,
      x: number,
      y: number,
      width: number,
      header = false,
      end = false,
      strong = false
    ) => {
      if (measure(s) > width) throw new RangeError(`Increase SVG width to fit ${n.id}.`);
      return painter.text(
        s,
        x,
        y,
        header ? 'var(--color-text-secondary)' : 'var(--color-text-primary)',
        {
          size: font,
          weight: strong || header || (n.kind === 'text' && title) ? 600 : 400,
          anchor: end ? 'end' : 'start'
        }
      );
    };
    if (n.kind === 'text') return label(n.text, 0, line / 2, w);
    const leaf = leaves.get(n.id)!;
    const headingSvg = n.title ? label(n.title, 0, line / 2, w, false, false, true) : '';
    const yStart = n.title ? line : 0;
    const bodyH = h - yStart;
    if (n.kind === 'table') {
      const cell = w / leaf.columns.length;
      const body =
        element('rect', {
          width: w,
          height: 1,
          y: line,
          ...painter.paint('fill', 'var(--color-border)')
        }) +
        leaf.columns
          .map(({ index, label: header, field, display }, i) => {
            const end = field.data_type === 'number',
              x = i * cell + (end ? cell - 8 : 8);
            const drawCell = (value: string, row: number) =>
              label(value, x, (row + 0.5) * line, cell - 16, row === 0, end);
            const formatted = (raw: string | null) =>
              raw === null
                ? 'NULL'
                : display &&
                    (display.unitFamily !== undefined ||
                      display.divisor !== undefined ||
                      display.decimals !== undefined)
                  ? formatQuantity(raw, display)
                  : raw;
            return (
              drawCell(header, 0) +
              leaf.rows.map((r, j) => drawCell(formatted(r[index]), j + 1)).join('')
            );
          })
          .join('');
      return (
        headingSvg +
        (yStart ? element('g', { transform: `translate(0 ${num(yStart)})` }, body) : body)
      );
    }
    if (w < 96) throw new RangeError(`Increase SVG width to fit chart ${n.id}.`);
    const p = new SvgPainter(theme, `${painter.id}-${seq++}`);
    const chart = leaf.chart!;
    const mapping = chart.config.mapping;
    if (mapping.kind === 'aggregate' && chart.document.data.rows.length) {
      const rows = Math.ceil(mapping.values.length / Math.max(1, Math.floor((w - 16) / 140)));
      if (bodyH < rows * 80 * theme.scale)
        throw new RangeError('Increase SVG height to fit all values.');
    }
    const body =
      mapping.kind === 'aggregate'
        ? aggregateBody(p, chart, w, bodyH).body
        : sceneBody(p, layoutChart(chart, new Set(), w, bodyH, p.measure, 'minimal'));
    painter.defs.push(...p.defs);
    return (
      headingSvg +
      element(
        'svg',
        { y: yStart || undefined, width: w, height: bodyH, 'aria-label': n.id, overflow: 'hidden' },
        body
      )
    );
  }
  return svgDocument(painter, width, height, draw(root, width, height), {}, { ariaLabel: root.id });
}
