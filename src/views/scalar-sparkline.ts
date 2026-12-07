import { formatQuantity, DEFAULT_LOCALE } from '../data/number-format.js';
import type { QuantityDisplay } from '../data/semantics.js';

export type ScalarDeltaDirection = 'up' | 'down' | 'flat';
export type ScalarDeltaPolarity = 'higher-is-better' | 'lower-is-better' | 'neutral';
export type ScalarDeltaOutcome = 'good' | 'bad' | 'neutral';

export interface ScalarDelta {
  /** Signed numeric string formatted through ScopeView's number grammar, or null. */
  value: string | null;
  /** 'percent' formats a ratio (e.g. '0.184' -> '+18.4%') at shared share precision; 'number' (default) uses formatQuantity. */
  format?: 'number' | 'percent';
  /** Optional display conversion for numeric deltas; defaults to the parent scalar's display. */
  display?: Omit<QuantityDisplay, 'field'>;
  label?: string;
  direction?: ScalarDeltaDirection;
  polarity?: ScalarDeltaPolarity;
}

export interface ScalarSparkline {
  values: readonly (string | null)[];
  color?: string;
  label?: string;
}

export interface SparklineGeometry {
  width: number;
  height: number;
  path: string;
  dots: { x: number; y: number }[];
  pointCount: number;
  lastRaw: string | null;
  empty: boolean;
}

const MAX_SPARKLINE_POINTS = 10_000;
const NUMBER_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const DELTA_SIGN_RE = /^\s*([+\-\u2212])?\s*((?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)/i;
const HEX_COLOR = /^#[\da-f]{3,8}$/i;
const PALETTE_TOKEN =
  /^var\(--color-chart-(?:series-(?:[1-9]|10)|semantic-(?:info|success|warning|error|critical|debug|trace|unknown))-line\)$/;

/** Infer delta direction from a formatted numeric delta string (handles ASCII '-' and Unicode '−'). */
export function inferDeltaDirection(value: string | null): ScalarDeltaDirection | null {
  if (value === null) return null;
  const match = DELTA_SIGN_RE.exec(value);
  if (!match) return 'flat';
  const magnitude = Number(match[2].replaceAll(',', ''));
  return !Number.isFinite(magnitude) || magnitude === 0
    ? 'flat'
    : match[1] === '-' || match[1] === '\u2212'
      ? 'down'
      : 'up';
}

/** Derive semantic outcome (good / bad / neutral) from delta direction and polarity. */
export function resolveDeltaOutcome(
  direction: ScalarDeltaDirection | null,
  polarity: ScalarDeltaPolarity = 'neutral'
): ScalarDeltaOutcome {
  if (!direction || direction === 'flat' || polarity === 'neutral') return 'neutral';
  return (direction === 'up') === (polarity === 'higher-is-better') ? 'good' : 'bad';
}

/** Explicit non-color direction glyph paired with delta values. */
export function deltaGlyph(direction: ScalarDeltaDirection | null): string {
  return direction === 'up' ? '▲' : direction === 'down' ? '▼' : '';
}

export function isScalarNumberString(value: unknown, requireFinite = false): value is string {
  return (
    typeof value === 'string' &&
    NUMBER_TEXT.test(value) &&
    ((!requireFinite && /^[+-]?\d+$/.test(value)) || Number.isFinite(Number(value)))
  );
}

export function isSafeSparklineColor(paint: string): boolean {
  return (
    (HEX_COLOR.test(paint) && [4, 5, 7, 9].includes(paint.length)) || PALETTE_TOKEN.test(paint)
  );
}

export function validateSparklineValues(values: unknown): readonly (string | null)[] {
  if (!Array.isArray(values) || values.length > MAX_SPARKLINE_POINTS)
    throw new TypeError(
      `Sparkline values must be an array of at most ${MAX_SPARKLINE_POINTS} entries.`
    );
  for (const entry of values) {
    if (entry !== null && !isScalarNumberString(entry, true))
      throw new TypeError('Each sparkline value must be a finite numeric string or null.');
  }
  return values as readonly (string | null)[];
}

const coord = (value: number) => Number(value.toFixed(2));

/** Build straight-segment SVG geometry for a scalar sparkline, breaking at explicit null gaps. */
export function buildSparklineGeometry(
  values: readonly (string | null)[],
  width = 96,
  height = 28
): SparklineGeometry {
  const numeric: (number | null)[] = [];
  let min = Infinity;
  let max = -Infinity;
  let pointCount = 0;
  let lastRaw: string | null = null;

  for (const raw of values) {
    if (raw === null) {
      numeric.push(null);
      continue;
    }
    const n = Number(raw);
    numeric.push(n);
    if (n < min) min = n;
    if (n > max) max = n;
    pointCount++;
    lastRaw = raw;
  }

  if (pointCount === 0) {
    return { width, height, path: '', dots: [], pointCount: 0, lastRaw: null, empty: true };
  }

  const padX = 2.5;
  const padY = 3.5;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const count = values.length;
  const xAt = (index: number) => (count === 1 ? width / 2 : padX + (index / (count - 1)) * innerW);

  // Scale via halved extrema so [-1e308, 1e308] never overflows max - min to Infinity.
  const halfMin = min / 2;
  const halfSpan = max / 2 - halfMin;
  const yAt = (value: number) =>
    halfSpan === 0 ? height / 2 : height - padY - ((value / 2 - halfMin) / halfSpan) * innerH;

  const subpaths: string[] = [];
  const dots: { x: number; y: number }[] = [];
  let segment: { x: number; y: number }[] = [];

  const flush = () => {
    if (!segment.length) return;
    if (segment.length === 1) {
      dots.push(segment[0]);
    } else {
      subpaths.push(segment.map((p, i) => `${i ? 'L' : 'M'}${coord(p.x)},${coord(p.y)}`).join(''));
    }
    segment = [];
  };

  for (let i = 0; i < count; i++) {
    const n = numeric[i];
    if (n === null) {
      flush();
      continue;
    }
    segment.push({ x: coord(xAt(i)), y: coord(yAt(n)) });
  }
  flush();

  return {
    width,
    height,
    path: subpaths.join(' '),
    dots,
    pointCount,
    lastRaw,
    empty: false
  };
}

/** Accessible summary for a scalar sparkline when the caller does not supply an explicit label. */
export function sparklineAriaLabel(
  sparkline: ScalarSparkline,
  geometry: Pick<SparklineGeometry, 'pointCount' | 'lastRaw'>,
  display?: Omit<QuantityDisplay, 'field'>,
  locale = DEFAULT_LOCALE
): string {
  if (sparkline.label !== undefined && sparkline.label.length > 0) return sparkline.label;
  if (geometry.pointCount === 0 || geometry.lastRaw === null) return 'trend, no data';
  const unit = geometry.pointCount === 1 ? 'point' : 'points';
  return `trend, ${geometry.pointCount} ${unit}, last ${formatQuantity(geometry.lastRaw, display, locale)}`;
}
