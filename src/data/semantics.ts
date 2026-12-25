import type { ChartFieldRef } from './result.js';
import type { TimeWindow } from './time.js';
import type { UnitFamily } from './unit-format.js';
export { formatQuantity } from './number-format.js';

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
      /** Optional bucket grid origin in epoch milliseconds (defaults to 0 / UTC epoch). */
      originMs?: number;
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
  divisor?: string;
  unit?: string;
  decimals?: number;
  unitFamily?: UnitFamily;
}

/** Ordered tuples retain NULL, empty strings and separators without merging groups. */
export function dimensionTuple(values: readonly (string | null)[]) {
  return {
    key: JSON.stringify(values),
    label: `(${values.map((value) => (value === null ? 'NULL' : JSON.stringify(value))).join(', ')})`
  };
}
