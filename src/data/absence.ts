/** Canonical absence and chart-state copy shared across formatters, layouts, views, and elements. */
export const ABSENCE_NULL = 'NULL';
export const ABSENCE_MISSING = '—';
export const ABSENCE_GAP = 'Missing data';
export const ABSENCE_OMITTED = 'Omitted (overlaps gap)';
export const ABSENCE_PARTIAL = 'Partial data';
export const ABSENCE_EMPTY = 'No data';
export const ABSENCE_LOADING = 'Loading chart…';
export const ABSENCE_ERROR = 'Unable to render chart.';
export const ABSENCE_ARIA_NULL = 'SQL NULL';
export const ABSENCE_ARIA_MISSING = 'missing';
export const ABSENCE_ARIA_EMPTY_SPARKLINE = 'trend, no data';

/** Grouped read-only absence copy table (individual named exports tree-shake cleanly per entry). */
export const ABSENCE_COPY = /*#__PURE__*/ Object.freeze({
  sqlNull: ABSENCE_NULL,
  missing: ABSENCE_MISSING,
  gap: ABSENCE_GAP,
  omitted: ABSENCE_OMITTED,
  partial: ABSENCE_PARTIAL,
  empty: ABSENCE_EMPTY,
  loading: ABSENCE_LOADING,
  error: ABSENCE_ERROR,
  ariaNull: ABSENCE_ARIA_NULL,
  ariaMissing: ABSENCE_ARIA_MISSING,
  ariaEmptySparkline: ABSENCE_ARIA_EMPTY_SPARKLINE
});

/** Map symbol-only absence readings to human-readable screen-reader copy. */
export function readableAbsence(value: string): string {
  if (value === ABSENCE_MISSING) return ABSENCE_ARIA_MISSING;
  if (value === ABSENCE_NULL) return ABSENCE_ARIA_NULL;
  return value;
}
