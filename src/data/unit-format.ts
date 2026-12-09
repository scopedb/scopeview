import { ABSENCE_MISSING, ABSENCE_NULL } from './absence.js';
import { compactFormat } from './compact-format.js';
import {
  DEFAULT_LOCALE,
  decimalSeparator,
  formatInteger,
  formatQuantity,
  MINUS_SIGN,
  NON_FINITE_TEXT,
  normalizedLocale,
  numberFormat
} from './number-format.js';
import { choice, fail } from './validation.js';

/** Semantic unit families with deterministic auto-scaling for axis ticks and exact readings. */
export const UNIT_FAMILIES = [
  'bytes-iec',
  'bytes-si',
  'duration-ns',
  'duration-ms',
  'duration-s',
  'percent',
  'percent-ratio',
  'currency-usd',
  'rate'
] as const;
export type UnitFamily = (typeof UNIT_FAMILIES)[number];

export interface UnitReadingOptions {
  /** Fixed fraction digits (0..8). Omitted readings keep up to two significant decimals. */
  decimals?: number;
  locale?: string;
  /** Denominator of `rate` readings, `s` by default. */
  rateUnit?: string;
}

export function isUnitFamily(value: unknown): value is UnitFamily {
  return typeof value === 'string' && (UNIT_FAMILIES as readonly string[]).includes(value);
}

export function resolveUnitFamily(value: unknown, path = 'options.unitFamily'): UnitFamily {
  return choice(value, UNIT_FAMILIES, path);
}

/** Ascending tiers; each tier's divisor is expressed in the family's input unit. */
type Tier = readonly [divisor: number, unit: string];
interface ScaledFamily {
  tiers: readonly Tier[];
  /** Tier used for an exact zero. */
  base: number;
}

const KIB = 1024;
const SCALED: Partial<Record<UnitFamily, ScaledFamily>> = {
  'bytes-iec': {
    tiers: [
      [1, 'B'],
      [KIB, 'KiB'],
      [KIB ** 2, 'MiB'],
      [KIB ** 3, 'GiB'],
      [KIB ** 4, 'TiB'],
      [KIB ** 5, 'PiB']
    ],
    base: 0
  },
  'bytes-si': {
    tiers: [
      [1, 'B'],
      [1e3, 'kB'],
      [1e6, 'MB'],
      [1e9, 'GB'],
      [1e12, 'TB'],
      [1e15, 'PB']
    ],
    base: 0
  },
  'duration-ns': {
    tiers: [
      [1, 'ns'],
      [1e3, 'µs'],
      [1e6, 'ms'],
      [1e9, 's'],
      [60e9, 'min'],
      [3600e9, 'h'],
      [86400e9, 'd']
    ],
    base: 0
  },
  'duration-ms': {
    tiers: [
      [1e-3, 'µs'],
      [1, 'ms'],
      [1e3, 's'],
      [60e3, 'min'],
      [3600e3, 'h'],
      [86400e3, 'd']
    ],
    base: 1
  },
  'duration-s': {
    tiers: [
      [1e-6, 'µs'],
      [1e-3, 'ms'],
      [1, 's'],
      [60, 'min'],
      [3600, 'h'],
      [86400, 'd']
    ],
    base: 2
  }
};

/** Remove binary floating noise such as 7.000000000000001 before display rounding. */
function clean(value: number): number {
  return Number(value.toPrecision(15));
}

function digits(locale: string, min: number, max: number): Intl.NumberFormat {
  return numberFormat(locale, `u${min},${max}`, {
    minimumFractionDigits: min,
    maximumFractionDigits: max,
    useGrouping: true
  });
}

function tierOf(absolute: number, family: ScaledFamily): number {
  if (absolute === 0) return family.base;
  let index = 0;
  for (let i = 0; i < family.tiers.length; i++) if (absolute >= family.tiers[i][0]) index = i;
  return index;
}

/** Round inside one tier, promoting to the next tier when rounding reaches its boundary. */
function scaleNumber(
  absolute: number,
  family: ScaledFamily,
  fraction: (scaled: number) => readonly [number, number]
): { scaled: number; unit: string; min: number; max: number } {
  let index = tierOf(absolute, family);
  for (;;) {
    const [divisor, unit] = family.tiers[index];
    const scaled = clean(absolute / divisor);
    const [min, max] = fraction(scaled);
    const rounded = Number(scaled.toFixed(max));
    const next = family.tiers[index + 1];
    if (next && rounded >= clean(next[0] / divisor)) {
      index++;
      continue;
    }
    return { scaled: rounded, unit, min, max };
  }
}

/** Exact half-up scaling of integer source text, including values beyond 2^53. */
function scaleBigInt(
  absolute: bigint,
  family: ScaledFamily,
  min: number,
  max: number,
  locale: string
): string {
  let index = 0;
  for (let i = 0; i < family.tiers.length; i++) {
    const divisor = family.tiers[i][0];
    if (!Number.isInteger(divisor) || absolute >= BigInt(divisor)) index = i;
  }
  const scale = 10n ** BigInt(max);
  for (;;) {
    const [divisor, unit] = family.tiers[index];
    const div = BigInt(divisor);
    const rounded = (absolute * scale * 2n + div) / (2n * div);
    const next = family.tiers[index + 1];
    if (next && rounded >= (BigInt(next[0]) / div) * scale) {
      index++;
      continue;
    }
    let fraction = max ? String(rounded % scale).padStart(max, '0') : '';
    while (fraction.length > min && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
    const whole = formatInteger(rounded / scale, locale);
    return `${whole}${fraction ? `${decimalSeparator(locale)}${fraction}` : ''} ${unit}`;
  }
}

function axisFraction(scaled: number): readonly [number, number] {
  return [0, scaled < 10 ? 2 : scaled < 100 ? 1 : 0];
}

/**
 * Compact ruler label for one tick in a semantic unit family: auto-scaled units, trimmed
 * decimals, deterministic locale and real Unicode minus (U+2212).
 */
export function formatUnitAxisTick(
  value: number,
  family: UnitFamily,
  locale = DEFAULT_LOCALE
): string {
  const loc = normalizedLocale(locale);
  if (!Number.isFinite(value)) return ABSENCE_MISSING;
  switch (family) {
    case 'percent':
      return `${compactFormat(clean(value), loc)}%`;
    case 'percent-ratio':
      return `${compactFormat(clean(value * 100), loc)}%`;
    case 'rate':
      return `${compactFormat(clean(value), loc)}/s`;
    case 'currency-usd': {
      if (value === 0) return '$0';
      return `${value < 0 ? MINUS_SIGN : ''}$${compactFormat(clean(Math.abs(value)), loc)}`;
    }
  }
  const scaled = SCALED[family];
  if (!scaled) return resolveUnitFamily(family, 'unitFamily');
  if (value === 0) return `0 ${scaled.tiers[scaled.base][1]}`;
  const sign = value < 0 ? MINUS_SIGN : '';
  const absolute = Math.abs(value);
  const [smallest, smallestUnit] = scaled.tiers[0];
  // Below the smallest tier keep compact significant digits instead of rounding to zero.
  if (absolute < smallest)
    return `${sign}${compactFormat(clean(absolute / smallest), loc)} ${smallestUnit}`;
  const part = scaleNumber(absolute, scaled, axisFraction);
  return `${sign}${digits(loc, part.min, part.max).format(part.scaled)} ${part.unit}`;
}

function readingDecimals(decimals: unknown): number | undefined {
  if (decimals === undefined) return undefined;
  if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 8)
    fail('options.decimals', 'Expected an integer from 0 to 8.');
  return decimals;
}

/** Multiply decimal source text by 10^shift without binary floating point. */
function shiftDecimal(raw: string, shift: number): string {
  const match = /^(.*?)(?:e([+-]?\d+))?$/i.exec(raw)!;
  return `${match[1]}e${Number(match[2] ?? 0) + shift}`;
}

const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function ratioPercentText(raw: string, value: number, integer: boolean): string {
  if (integer) return String(BigInt(raw) * 100n);
  return DECIMAL_TEXT.test(raw) ? shiftDecimal(raw, 2) : String(clean(value * 100));
}

function plainReading(raw: string, decimals: number | undefined, locale: string): string {
  return decimals === undefined
    ? formatQuantity(raw, undefined, locale)
    : formatQuantity(raw, { divisor: '1', decimals }, locale);
}

/**
 * Exact inspection reading in a semantic unit family. Integer source text scales through
 * BigInt; `null` reads as NULL and non-finite or unparseable text as the missing glyph.
 */
export function formatUnitReading(
  raw: string | null,
  family: UnitFamily,
  options: UnitReadingOptions = {}
): string {
  if (raw === null) return ABSENCE_NULL;
  const loc = normalizedLocale(options.locale);
  const decimals = readingDecimals(options.decimals);
  const trimmed = raw.trim() || '0';
  if (NON_FINITE_TEXT.test(trimmed)) return ABSENCE_MISSING;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return ABSENCE_MISSING;
  const zero = value === 0;
  const integer = /^[+-]?\d+$/.test(trimmed);
  switch (family) {
    case 'percent':
      return `${plainReading(trimmed, decimals, loc)}%`;
    case 'percent-ratio':
      return `${plainReading(ratioPercentText(trimmed, value, integer), decimals, loc)}%`;
    case 'rate': {
      const unit = options.rateUnit?.trim() || 's';
      return `${plainReading(trimmed, decimals, loc)}/${unit}`;
    }
    case 'currency-usd': {
      if (zero && decimals === undefined) return '$0';
      const text = plainReading(trimmed, decimals ?? 2, loc);
      const negative = text.startsWith(MINUS_SIGN);
      const unsigned = negative ? text.slice(1) : text;
      const body = unsigned.startsWith('<') ? `<$${unsigned.slice(1)}` : `$${unsigned}`;
      return `${negative ? MINUS_SIGN : ''}${body}`;
    }
  }
  const scaled = SCALED[family];
  if (!scaled) return resolveUnitFamily(family, 'unitFamily');
  const min = decimals ?? 0,
    max = decimals ?? 2;
  if (zero) return `${digits(loc, min, min).format(0)} ${scaled.tiers[scaled.base][1]}`;
  const sign = value < 0 ? MINUS_SIGN : '';
  if (integer) {
    const big = BigInt(trimmed);
    return `${sign}${scaleBigInt(big < 0n ? -big : big, scaled, min, max, loc)}`;
  }
  const part = scaleNumber(Math.abs(value), scaled, () => [min, max]);
  if (part.scaled === 0) return `${sign}<${digits(loc, max, max).format(10 ** -max)} ${part.unit}`;
  return `${sign}${digits(loc, part.min, part.max).format(part.scaled)} ${part.unit}`;
}
