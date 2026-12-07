import type { ChartFieldRef } from './result.js';
import type { TimeWindow } from './time.js';
import { formatInteger } from './integer-format.js';

export type ChartPresentation = 'full' | 'sparkline';
/** Declared collection outage or missing-data interval in epoch milliseconds (`start < end`). */
export interface TimeGapInterval {
  start: number;
  end: number;
  label?: string;
}
/** Sort, merge overlapping or adjacent gap intervals, and clip to an optional time window. */
export function normalizeGapIntervals(
  intervals: readonly TimeGapInterval[],
  window?: TimeWindow
): TimeGapInterval[] {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TimeGapInterval[] = [];
  for (const item of sorted) {
    const prev = merged.at(-1);
    if (prev && item.start <= prev.end) {
      if (item.end > prev.end) prev.end = item.end;
      if (!prev.label && item.label) prev.label = item.label;
    } else {
      merged.push({
        start: item.start,
        end: item.end,
        ...(item.label === undefined ? {} : { label: item.label })
      });
    }
  }
  if (!window) return merged;
  const clipped: TimeGapInterval[] = [];
  for (const item of merged) {
    const start = Math.max(item.start, window.start);
    const end = Math.min(item.end, window.end);
    if (start < end)
      clipped.push({ start, end, ...(item.label === undefined ? {} : { label: item.label }) });
  }
  return clipped;
}
/** Execution facts travel with a result, independently of a saved chart spec. */
export type TimeSemantics<F = ChartFieldRef> =
  | {
      kind: 'points';
      field: F;
      window?: TimeWindow;
      gapIntervals?: readonly TimeGapInterval[];
    }
  | {
      kind: 'buckets';
      field: F;
      intervalMs: number;
      window?: TimeWindow;
      coverage: 'complete' | 'limited' | 'unknown';
      /** Host watermark in epoch milliseconds. Buckets ending after it are still accumulating. */
      completeThrough?: number;
      valueKind?: 'count' | 'number';
      gapIntervals?: readonly TimeGapInterval[];
    };
export interface DataProvenance {
  kind: 'rows' | 'bins' | 'entities';
  scope: 'returned' | 'sample' | 'matching';
  approximate?: boolean;
  description?: string;
}
export interface ResultSemantics<F = ChartFieldRef> {
  time?: TimeSemantics<F>;
  provenance?: DataProvenance;
}
/** Declarative geometry/display conversion. Source values never change. */
export interface QuantityDisplay<F = ChartFieldRef> {
  field: F;
  divisor: string;
  unit?: string;
  decimals?: number;
}

/** Place a decimal point without passing supplied digits through binary floating point. */
function exactDecimal(raw: string): string {
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(raw);
  if (!match) return raw;
  const exponent = Number(match[5] ?? 0);
  // Keep extreme exponent notation bounded instead of allocating an arbitrary expansion.
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) return raw;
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
  return `${match[1] === '-' ? '-' : ''}${formatInteger(BigInt(whole))}${fraction ? `.${fraction}` : ''}`;
}

/** Exact source readings; declared display conversion is separate from floating geometry. */
export function formatQuantity(
  raw: string | null,
  display?: Omit<QuantityDisplay, 'field'>
): string {
  if (raw === null) return 'NULL';
  if (!display) {
    if (/^[+-]?\d+$/.test(raw)) return formatInteger(BigInt(raw));
    const value = raw.trim();
    if (!value) return '0';
    if (/^0(?:x[\da-f]+|o[0-7]+|b[01]+)$/i.test(value)) return formatInteger(BigInt(value));
    return exactDecimal(value);
  }
  if (!/^[1-9]\d*$/.test(display.divisor))
    throw new TypeError('A quantity divisor must be a positive integer.');
  const decimals = display.decimals ?? 2;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 8)
    throw new TypeError('Quantity decimals must be between 0 and 8.');
  const suffix = display.unit ? ` ${display.unit}` : '';
  if (!/^[+-]?\d+$/.test(raw))
    return `${(Number(raw) / Number(display.divisor)).toFixed(decimals)}${suffix}`;
  const n = BigInt(raw),
    divisor = BigInt(display.divisor),
    scale = 10n ** BigInt(decimals);
  const absolute = n < 0n ? -n : n;
  if (absolute > 0n && absolute * scale < divisor) {
    const limit = decimals ? `0.${'0'.repeat(decimals - 1)}1` : '1';
    return `${n < 0n ? '−' : ''}<${limit}${suffix}`;
  }
  const rounded = (absolute * scale * 2n + divisor) / (2n * divisor);
  const whole = formatInteger(rounded / scale);
  const fraction = decimals ? `.${String(rounded % scale).padStart(decimals, '0')}` : '';
  return `${n < 0n ? '−' : ''}${whole}${fraction}${suffix}`;
}

/** Ordered tuples retain NULL, empty strings and separators without merging groups. */
export function dimensionTuple(values: readonly (string | null)[]) {
  return {
    key: JSON.stringify(values),
    label: `(${values.map((value) => (value === null ? 'NULL' : JSON.stringify(value))).join(', ')})`
  };
}
