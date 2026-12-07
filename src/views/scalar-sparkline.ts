import type { QuantityDisplay } from '../data/semantics.js';
import type { SparklineSpec } from '../data/sparkline.js';

export {
  buildSparklineGeometry,
  buildSparklineSceneMarks,
  DEFAULT_SPARKLINE_COLOR,
  isSafeChartColor,
  isSafeSparklineColor,
  isScalarNumberString,
  MAX_ROW_SPARKLINE_POINTS,
  MAX_SPARKLINE_POINTS,
  normalizeSparklineSpec,
  parseSafeColor,
  parseSparklineInput,
  parseSparklineSpec,
  resolveSparklineColor,
  SPARKLINE_EMPTY_COLOR,
  SPARKLINE_EMPTY_DASH,
  sparklineAriaLabel,
  toSparklineLineColor,
  validateSparklineValues,
  type SparklineBox,
  type SparklineGeometry,
  type SparklineInput,
  type SparklineSpec
} from '../data/sparkline.js';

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

/** Alias of the shared SparklineSpec used across KPI scalars and top-list rows. */
export type ScalarSparkline = SparklineSpec;

const DELTA_SIGN_RE = /^\s*([+\-\u2212])?\s*((?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)/i;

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
