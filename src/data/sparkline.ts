import { ABSENCE_ARIA_EMPTY_SPARKLINE } from './absence.js';
import type { QuantityDisplay } from './semantics.js';
import { DEFAULT_LOCALE, formatQuantity } from './number-format.js';
import { boolean, fail, object, text } from './validation.js';
import {
  dashAbsence,
  ruleWidth,
  sparklineDotRadius,
  sparklineHeight,
  sparklineStrokeWidth,
  sparklineWidth
} from '../theme/visual-tokens.js';
import type { SceneMark } from '../core/scene.js';

/** Unified sparkline specification shared by KPI scalars and top-list rows. */
export interface SparklineSpec {
  values: readonly (string | null)[];
  color?: string;
  label?: string;
  /** Render a resting dot at the last non-null observation (default false). */
  endpointDot?: boolean;
}

/** Accepted sparkline input: full SparklineSpec object or shorthand numeric-string/null array. */
export type SparklineInput = SparklineSpec | readonly (string | null)[];

/** Target coordinate box for shared sparkline geometry projection. */
export interface SparklineBox {
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  endpointDot?: boolean;
}

export interface SparklineGeometry {
  width: number;
  height: number;
  path: string;
  dots: { x: number; y: number }[];
  pointCount: number;
  lastRaw: string | null;
  empty: boolean;
  /** Horizontal dashed-placeholder coordinates when no finite observations are present. */
  emptyLine: { x1: number; y1: number; x2: number; y2: number };
}

/** Default series-identity stroke paint for sparklines (never outcome good/bad color). */
export const DEFAULT_SPARKLINE_COLOR = 'var(--color-chart-series-1-line)';
export const SPARKLINE_EMPTY_COLOR = 'var(--color-chart-absence-border)';
export const SPARKLINE_EMPTY_DASH: readonly number[] = dashAbsence;
export const MAX_SPARKLINE_POINTS = 10_000;
export const MAX_ROW_SPARKLINE_POINTS = 500;

const NUMBER_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const HEX_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const PALETTE_TOKEN =
  /^var\(--color-chart-(?:series-(?:[1-9]|10)|semantic-(?:info|success|warning|error|critical|debug|trace|unknown))(-line)?\)$/;

export function isScalarNumberString(value: unknown, requireFinite = false): value is string {
  return (
    typeof value === 'string' &&
    NUMBER_TEXT.test(value) &&
    ((!requireFinite && !/[.e]/i.test(value)) || Number.isFinite(Number(value)))
  );
}

const safeColor = (paint: string, lineOnly = false) =>
  HEX_COLOR.test(paint) ||
  (lineOnly ? PALETTE_TOKEN.exec(paint)?.[1] === '-line' : PALETTE_TOKEN.test(paint));

/** Validate JSON chart paint overrides and annotation colors (hex or ScopeView palette token). */
export function isSafeChartColor(paint: string): boolean {
  return safeColor(paint);
}

/**
 * Validate sparkline paint: hex colors or ScopeView `-line` palette tokens only.
 * Outcome good/bad/neutral tokens and fill-only tokens are rejected so sparklines always
 * communicate series identity (or explicit severity) rather than KPI outcome color.
 */
export function isSafeSparklineColor(paint: string): boolean {
  return safeColor(paint, true);
}

/** Validate a JSON paint string at a path (hex or ScopeView palette token; optionally `-line` only). */
export function parseSafeColor(value: unknown, path: string, lineOnly = false): string {
  const paint = text(value, path, true);
  if (!safeColor(paint, lineOnly)) fail(path, 'Expected a hex color or a ScopeView palette token.');
  return paint;
}

/** Upgrade a ScopeView fill palette token to its paired `-line` stroke role. */
export function toSparklineLineColor(paint: string): string {
  const m = PALETTE_TOKEN.exec(paint);
  return m && !m[1] ? `${paint.slice(0, -1)}-line)` : paint;
}

/** Resolve final sparkline stroke paint: explicit safe color, series `-line` identity, or default. */
export function resolveSparklineColor(explicitColor?: string, fallbackColor?: string): string {
  return (
    explicitColor ?? (fallbackColor ? toSparklineLineColor(fallbackColor) : DEFAULT_SPARKLINE_COLOR)
  );
}

export function validateSparklineValues(
  values: unknown,
  maxPoints = MAX_SPARKLINE_POINTS
): readonly (string | null)[] {
  if (!Array.isArray(values) || values.length > maxPoints)
    throw new TypeError(`Sparkline values must be an array of at most ${maxPoints} entries.`);
  for (const entry of values)
    if (entry !== null && !isScalarNumberString(entry, true))
      throw new TypeError('Each sparkline value must be a finite numeric string or null.');
  return values as readonly (string | null)[];
}

function parseValues(values: unknown, path: string, maxPoints: number): (string | null)[] {
  if (!Array.isArray(values) || values.length > maxPoints)
    fail(path, `Expected an array of at most ${maxPoints} sparkline values.`);
  return values.map((cell, i) => {
    if (cell === null) return null;
    const p = `${path}[${i}]`;
    const val = text(cell, p, true);
    if (!isScalarNumberString(val, true)) fail(p, 'Expected a finite numeric string or null.');
    return val;
  });
}

/** Parse and validate a SparklineSpec object at a JSON path. */
export function parseSparklineSpec(
  input: unknown,
  path: string,
  maxPoints = MAX_SPARKLINE_POINTS
): SparklineSpec {
  const spec = object(input, path, ['values', 'color', 'label', 'endpointDot']);
  const values = parseValues(spec.values, `${path}.values`, maxPoints);
  return {
    values,
    ...(spec.color === undefined
      ? {}
      : { color: parseSafeColor(spec.color, `${path}.color`, true) }),
    ...(spec.label === undefined ? {} : { label: text(spec.label, `${path}.label`) }),
    ...(spec.endpointDot === undefined
      ? {}
      : { endpointDot: boolean(spec.endpointDot, `${path}.endpointDot`) })
  };
}

/** Parse and validate a SparklineSpec object or shorthand numeric-string/null array at a JSON path. */
export function parseSparklineInput(
  input: unknown,
  path: string,
  maxPoints = MAX_ROW_SPARKLINE_POINTS
): SparklineInput {
  return Array.isArray(input)
    ? parseValues(input, path, maxPoints)
    : parseSparklineSpec(input, path, maxPoints);
}

/** Normalize either shorthand array or SparklineSpec object into a SparklineSpec. */
export function normalizeSparklineSpec(input: SparklineInput): SparklineSpec {
  return Array.isArray(input) ? { values: input } : (input as SparklineSpec);
}

const coord = (value: number) => Number(value.toFixed(2));

/**
 * Build straight-segment geometry for any ScopeView sparkline (KPI scalar or top-list row),
 * breaking at explicit null gaps without smoothing, interpolation, or invented baselines.
 */
export function buildSparklineGeometry(
  values: readonly (string | null)[],
  widthOrBox: number | SparklineBox = sparklineWidth,
  heightArg = sparklineHeight
): SparklineGeometry {
  const {
    left = 0,
    top = 0,
    width = sparklineWidth,
    height = sparklineHeight,
    endpointDot
  } = typeof widthOrBox === 'number' ? { width: widthOrBox, height: heightArg } : widthOrBox;
  const padX = Math.min(2.5, width / 4),
    padY = Math.min(3.5, height / 4),
    midY = coord(top + height / 2),
    emptyLine = { x1: coord(left + padX), y1: midY, x2: coord(left + width - padX), y2: midY };

  let min = Infinity,
    max = -Infinity,
    pointCount = 0,
    lastRaw: string | null = null;

  for (const raw of values) {
    if (raw === null) continue;
    const n = Number(raw);
    if (n < min) min = n;
    if (n > max) max = n;
    pointCount++;
    lastRaw = raw;
  }

  const subpaths: string[] = [],
    dots: { x: number; y: number }[] = [];

  if (pointCount) {
    const innerW = width - padX * 2,
      innerH = height - padY * 2,
      count = values.length,
      halfMin = min / 2,
      halfSpan = max / 2 - halfMin;
    let segment: { x: number; y: number }[] = [],
      lastPt: { x: number; y: number } | null = null;

    const flush = () => {
      if (!segment.length) return;
      lastPt = segment[segment.length - 1];
      if (segment.length === 1) dots.push(lastPt);
      else subpaths.push(segment.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(''));
      segment = [];
    };

    for (let i = 0; i < count; i++) {
      const raw = values[i];
      if (raw === null) {
        flush();
        continue;
      }
      segment.push({
        x: coord(count === 1 ? left + width / 2 : left + padX + (i / (count - 1)) * innerW),
        y: halfSpan
          ? coord(top + height - padY - ((Number(raw) / 2 - halfMin) / halfSpan) * innerH)
          : midY
      });
    }
    flush();

    if (endpointDot && lastPt && dots[dots.length - 1] !== lastPt) dots.push(lastPt);
  }

  return {
    width,
    height,
    path: subpaths.join(' '),
    dots,
    pointCount,
    lastRaw,
    empty: !pointCount,
    emptyLine
  };
}

/** Accessible summary shared by scalar SVG aria-labels and top-list tooltip readings. */
export function sparklineAriaLabel(
  sparkline: SparklineSpec,
  geometry: Pick<SparklineGeometry, 'pointCount' | 'lastRaw'>,
  display?: Omit<QuantityDisplay, 'field'>,
  locale = DEFAULT_LOCALE
): string {
  if (sparkline.label) return sparkline.label;
  if (!geometry.pointCount || geometry.lastRaw === null) return ABSENCE_ARIA_EMPTY_SPARKLINE;
  return `trend, ${geometry.pointCount} ${geometry.pointCount === 1 ? 'point' : 'points'}, last ${formatQuantity(geometry.lastRaw, display, locale)}`;
}

/** Project a sparkline into Canvas SceneMarks using the shared geometry and paint rules. */
export function buildSparklineSceneMarks(
  input: SparklineInput,
  box: SparklineBox,
  fallbackColor?: string,
  locale = DEFAULT_LOCALE
): { geometry: SparklineGeometry; marks: SceneMark[]; color: string; ariaLabel: string } {
  const spec = normalizeSparklineSpec(input);
  const geometry = buildSparklineGeometry(
    spec.values,
    spec.endpointDot === undefined ? box : { ...box, endpointDot: spec.endpointDot }
  );
  const color = resolveSparklineColor(spec.color, fallbackColor);
  const marks: SceneMark[] = [];
  if (geometry.width >= 8 && geometry.height >= 6) {
    const { empty, emptyLine, path, dots } = geometry;
    const d = empty ? `M${emptyLine.x1},${emptyLine.y1}L${emptyLine.x2},${emptyLine.y2}` : path;
    if (d)
      marks.push({
        kind: 'path',
        d,
        fill: 'none',
        stroke: empty ? SPARKLINE_EMPTY_COLOR : color,
        strokeWidth: empty ? ruleWidth : sparklineStrokeWidth,
        ...(empty ? { dash: SPARKLINE_EMPTY_DASH } : {})
      });
    for (const dot of dots)
      marks.push({
        kind: 'circle',
        ...dot,
        radius: sparklineDotRadius,
        fill: color,
        stroke: 'none'
      });
  }
  return {
    geometry,
    marks,
    color,
    ariaLabel: sparklineAriaLabel(spec, geometry, undefined, locale)
  };
}
