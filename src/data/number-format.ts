import { fail, text } from './validation.js';
import type { QuantityDisplay } from './semantics.js';
import { ABSENCE_MISSING, ABSENCE_NULL } from './absence.js';

/** Matches non-finite numeric text literals (NaN, ±Infinity, ±inf). */
export const NON_FINITE_TEXT = /^[+-]?(?:nan|inf(?:inity)?)$/i;

/** Real Unicode minus sign (U+2212) used across all negative numeric displays. */
export const MINUS_SIGN = '\u2212';
/** Deterministic default locale for every number formatter across axes, tooltips, and scalars. */
export const DEFAULT_LOCALE = 'en-US';
/** Shared decimal precision for percentage shares across donut, treemap, profile, and percent deltas. */
export const SHARE_DECIMALS = 1;

let nfCache: Map<string, Intl.NumberFormat> | undefined;

export function numberFormat(
  locale: string,
  key: string,
  options: Intl.NumberFormatOptions
): Intl.NumberFormat {
  const k = `${locale}|${key}`;
  let f = nfCache?.get(k);
  if (!f) {
    nfCache ??= new Map();
    if (nfCache.size >= 64) nfCache.clear();
    f = new Intl.NumberFormat(locale, options);
    nfCache.set(k, f);
  }
  return f;
}

/** Validate and canonicalize a BCP 47 locale tag, defaulting to en-US. */
export function resolveLocale(locale?: unknown, path = 'options.locale'): string {
  if (locale === undefined) return DEFAULT_LOCALE;
  const raw = text(locale, path, true).trim();
  try {
    const canonical = raw ? Intl.getCanonicalLocales(raw)[0] : undefined;
    if (canonical) return canonical;
  } catch {}
  fail(path, 'Expected a valid BCP 47 locale tag.');
}

export function normalizedLocale(locale?: string): string {
  return locale === undefined || locale === DEFAULT_LOCALE ? DEFAULT_LOCALE : resolveLocale(locale);
}

/** Return the locale's decimal separator (e.g. "." in en-US, "," in de-DE). */
export function decimalSeparator(locale = DEFAULT_LOCALE): string {
  const loc = normalizedLocale(locale);
  if (loc === DEFAULT_LOCALE) return '.';
  return (
    numberFormat(loc, 'int', { useGrouping: true })
      .formatToParts(1.1)
      .find((part) => part.type === 'decimal')?.value ?? '.'
  );
}

/** Replace ASCII hyphen-minus with real Unicode minus (U+2212) in formatted numeric text. */
export function replaceMinus(value: string): string {
  return value.replace(/-/g, MINUS_SIGN);
}

/** Group exact integers with deterministic locale and real Unicode minus (U+2212). */
export function formatInteger(value: bigint, locale = DEFAULT_LOCALE): string {
  const loc = normalizedLocale(locale);
  const f = numberFormat(loc, 'int', { useGrouping: true });
  if (value === 0n) return f.format(0n);
  return value < 0n ? `${MINUS_SIGN}${f.format(-value)}` : f.format(value);
}

function fixed(locale: string, decimals: number, minDecimals = decimals): Intl.NumberFormat {
  return numberFormat(locale, `f${minDecimals},${decimals}`, {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: decimals,
    useGrouping: true
  });
}

function formatScaledNumber(
  value: number,
  decimals: number,
  suffix: string,
  locale: string
): string {
  if (!Number.isFinite(value)) return ABSENCE_MISSING;
  const f = fixed(locale, decimals);
  if (value === 0) return `${f.format(0)}${suffix}`;
  const sign = value < 0 ? MINUS_SIGN : '';
  const absolute = Math.abs(value);
  const threshold = 10 ** -decimals;
  if (absolute < threshold) return `${sign}<${f.format(threshold)}${suffix}`;
  return `${sign}${f.format(absolute)}${suffix}`;
}

/** Format a fractional share (0..1 -> 0.0%..100.0%) with unified precision, locale and U+2212 minus. */
export function formatShare(
  fraction: number,
  decimals = SHARE_DECIMALS,
  locale = DEFAULT_LOCALE
): string {
  const loc = normalizedLocale(locale);
  if (!Number.isFinite(fraction)) return ABSENCE_MISSING;
  return formatScaledNumber(fraction * 100, decimals, '%', loc);
}

/** Place a decimal point without passing supplied digits through binary floating point. */
function exactDecimal(raw: string, locale: string): string {
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(raw);
  if (!match) return NON_FINITE_TEXT.test(raw) ? ABSENCE_MISSING : raw;
  const exponent = Number(match[5] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) {
    const sep = decimalSeparator(locale);
    return replaceMinus(sep === '.' ? raw : raw.replace('.', sep));
  }
  const integer = match[2] ?? '0';
  const digits = integer + (match[3] ?? match[4] ?? '');
  const point = integer.length + exponent;
  const whole =
    point <= 0
      ? '0'
      : point >= digits.length
        ? digits + '0'.repeat(point - digits.length)
        : digits.slice(0, point);
  const fraction = (
    point <= 0 ? '0'.repeat(-point) + digits : point >= digits.length ? '' : digits.slice(point)
  ).replace(/0+$/, '');
  const wholeValue = BigInt(whole);
  if (wholeValue === 0n && !fraction) return '0';
  const sep = decimalSeparator(locale);
  return `${match[1] === '-' ? MINUS_SIGN : ''}${formatInteger(wholeValue, locale)}${fraction ? `${sep}${fraction}` : ''}`;
}

/** Exact source readings; declared display conversion is separate from floating geometry. */
export function formatQuantity(
  raw: string | null,
  display?: Omit<QuantityDisplay, 'field'>,
  locale = DEFAULT_LOCALE
): string {
  if (raw === null) return ABSENCE_NULL;
  const loc = normalizedLocale(locale);
  const trimmed = raw.trim();
  if (!display || display.divisor === undefined) {
    if (!trimmed) return '0';
    if (/^[+-]?\d+$/.test(trimmed)) return formatInteger(BigInt(trimmed), loc);
    if (/^0(?:x[\da-f]+|o[0-7]+|b[01]+)$/i.test(trimmed))
      return formatInteger(BigInt(trimmed), loc);
    return exactDecimal(trimmed, loc);
  }
  if (!/^[1-9]\d*$/.test(display.divisor))
    throw new TypeError('A quantity divisor must be a positive integer.');
  const decimals = display.decimals ?? 2;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 8)
    throw new TypeError('Quantity decimals must be between 0 and 8.');
  const suffix = display.unit ? ` ${display.unit}` : '';
  if (!/^[+-]?\d+$/.test(trimmed))
    return formatScaledNumber(Number(trimmed) / Number(display.divisor), decimals, suffix, loc);
  const n = BigInt(trimmed),
    divisor = BigInt(display.divisor),
    scale = 10n ** BigInt(decimals);
  const absolute = n < 0n ? -n : n;
  if (absolute > 0n && absolute * scale < divisor)
    return `${n < 0n ? MINUS_SIGN : ''}<${fixed(loc, decimals).format(10 ** -decimals)}${suffix}`;
  const rounded = (absolute * scale * 2n + divisor) / (2n * divisor);
  const whole = formatInteger(rounded / scale, loc);
  const sep = decimalSeparator(loc);
  const fraction = decimals ? `${sep}${String(rounded % scale).padStart(decimals, '0')}` : '';
  return `${n < 0n ? MINUS_SIGN : ''}${whole}${fraction}${suffix}`;
}
