import { formatDateTime } from './date-time.js';
import { compactFormat } from './compact-format.js';
import { DEFAULT_LOCALE } from './number-format.js';

export {
  DEFAULT_LOCALE,
  decimalSeparator,
  formatInteger,
  formatQuantity,
  formatShare,
  MINUS_SIGN,
  resolveLocale,
  SHARE_DECIMALS
} from './number-format.js';
export { compactFormat, formatInspectionNumber, formatShareBigInt } from './compact-format.js';
export { formatScalarDelta, type ScalarDeltaFormatOptions } from './scalar-delta-format.js';

export function formatChartValue(value: number | Date | string, locale = DEFAULT_LOCALE): string {
  if (value instanceof Date) return formatDateTime(value);
  return typeof value === 'number' ? compactFormat(value, locale) : value;
}
