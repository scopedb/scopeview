import { ABSENCE_MISSING } from './absence.js';
import {
  DEFAULT_LOCALE,
  decimalSeparator,
  formatInteger,
  MINUS_SIGN,
  NON_FINITE_TEXT,
  normalizedLocale,
  numberFormat,
  replaceMinus,
  SHARE_DECIMALS
} from './number-format.js';

function formatScientific(absolute: number, negative: boolean, locale: string): string {
  const exp = absolute.toExponential(2);
  const sep = decimalSeparator(locale);
  return `${negative ? MINUS_SIGN : ''}${replaceMinus(sep === '.' ? exp : exp.replace('.', sep))}`;
}

function formatBigIntScientific(value: bigint, locale: string): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  let exp = digits.length - 1;
  let rounded = Math.round(Number(digits.slice(0, 4).padEnd(4, '0')) / 10);
  if (rounded >= 1000) {
    rounded = 100;
    exp += 1;
  }
  const s = String(rounded).padStart(3, '0');
  return `${negative ? MINUS_SIGN : ''}${s[0]}${decimalSeparator(locale)}${s.slice(1)}e+${exp}`;
}

const COMPACT_TIERS: readonly [number, string, number][] = [
  [1e9, 'B', 1e10],
  [1e6, 'M', 1e7],
  [1e3, 'K', 1e5]
];

/** Compact ruler and summary formatter: K from 1e3, no trailing .0, deterministic locale, U+2212 minus. */
export function compactFormat(value: number | string | bigint, locale = DEFAULT_LOCALE): string {
  const loc = normalizedLocale(locale);
  if (typeof value === 'bigint') {
    const asNumber = Number(value);
    return Number.isFinite(asNumber)
      ? compactFormat(asNumber, loc)
      : formatBigIntScientific(value, loc);
  }
  if (typeof value === 'string' && NON_FINITE_TEXT.test(value.trim())) return ABSENCE_MISSING;
  const number = Number(value);
  if (Number.isNaN(number)) return typeof value === 'string' ? value : ABSENCE_MISSING;
  if (!Number.isFinite(number)) return ABSENCE_MISSING;
  if (number === 0) return '0';
  const negative = number < 0;
  const absolute = Math.abs(number);
  const sign = negative ? MINUS_SIGN : '';
  if (absolute < 0.0001 || absolute >= 1e12) return formatScientific(absolute, negative, loc);
  for (let i = 0; i < COMPACT_TIERS.length; i++) {
    const [divisor, suffix, noDecimalAt] = COMPACT_TIERS[i];
    if (absolute < divisor) continue;
    const maxFrac = absolute >= noDecimalAt ? 0 : 1;
    const rounded = Number((absolute / divisor).toFixed(maxFrac));
    if (rounded >= 1000)
      return i === 0 ? formatScientific(1e12, negative, loc) : `${sign}1${COMPACT_TIERS[i - 1][1]}`;
    return `${sign}${numberFormat(loc, `c${maxFrac}`, { maximumFractionDigits: maxFrac, useGrouping: true }).format(rounded)}${suffix}`;
  }
  return `${sign}${numberFormat(loc, 'cf', { maximumFractionDigits: 4, useGrouping: true }).format(absolute)}`;
}

/** Inspection shows the represented numeric value; compact notation belongs to axes and summaries. */
export function formatInspectionNumber(value: number, locale = DEFAULT_LOCALE): string {
  const loc = normalizedLocale(locale);
  if (!Number.isFinite(value)) return ABSENCE_MISSING;
  if (value === 0) return '0';
  return replaceMinus(
    numberFormat(loc, 'insp', { maximumSignificantDigits: 21, useGrouping: true }).format(value)
  );
}

/** Format an exact BigInt ratio (part / total) as a share with unified precision and half-up rounding. */
export function formatShareBigInt(
  part: bigint,
  total: bigint,
  decimals = SHARE_DECIMALS,
  locale = DEFAULT_LOCALE
): string {
  const loc = normalizedLocale(locale);
  const zero = numberFormat(loc, `f${decimals},${decimals}`, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: true
  });
  if (total === 0n || part === 0n) return `${zero.format(0)}%`;
  const sign = part < 0n !== total < 0n ? MINUS_SIGN : '';
  const absPart = part < 0n ? -part : part;
  const absTotal = total < 0n ? -total : total;
  const scale = 10n ** BigInt(decimals);
  const scaled = absPart * 100n * scale;
  if (scaled < absTotal) return `${sign}<${zero.format(10 ** -decimals)}%`;
  const rounded = (scaled * 2n + absTotal) / (2n * absTotal);
  const frac = decimals
    ? `${decimalSeparator(loc)}${String(rounded % scale).padStart(decimals, '0')}`
    : '';
  return `${sign}${formatInteger(rounded / scale, loc)}${frac}%`;
}
