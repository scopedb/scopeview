import { DEFAULT_LOCALE, formatQuantity } from '../../data/number-format.js';
import type { QuantityDisplay } from '../../data/semantics.js';
import { formatUnitReading } from '../../data/unit-format.js';

/** Formats metric readings using either an auto-scaling unitFamily or a static divisor policy. */
export function formatMetricQuantity(
  raw: string | null,
  display?: Omit<QuantityDisplay, 'field'>,
  locale = DEFAULT_LOCALE
): string {
  if (display?.unitFamily) {
    return formatUnitReading(raw, display.unitFamily, {
      decimals: display.decimals,
      locale
    });
  }
  return formatQuantity(raw, display, locale);
}
