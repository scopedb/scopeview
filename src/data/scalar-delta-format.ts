import { ABSENCE_MISSING } from './absence.js';
import {
  DEFAULT_LOCALE,
  formatQuantity,
  formatShare,
  MINUS_SIGN,
  normalizedLocale,
  SHARE_DECIMALS
} from './number-format.js';
import type { QuantityDisplay } from './semantics.js';

export interface ScalarDeltaFormatOptions {
  format?: 'number' | 'percent';
  display?: Omit<QuantityDisplay, 'field'>;
  locale?: string;
}

function isPositiveNumber(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.startsWith('-')) return false;
  if (/^\+?\d+$/.test(s)) return BigInt(s) > 0n;
  const n = Number(s);
  return n > 0 || (n === 0 && /[1-9]/.test(s.split(/[eE]/)[0]));
}

/** Format a numeric scalar KPI delta through ScopeView's unified number grammar. */
export function formatScalarDelta(raw: string | null, options?: ScalarDeltaFormatOptions): string {
  if (raw === null) return ABSENCE_MISSING;
  const loc = normalizedLocale(options?.locale ?? DEFAULT_LOCALE);
  if (options?.format === 'percent') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return ABSENCE_MISSING;
    const formatted = formatShare(n, SHARE_DECIMALS, loc);
    return n > 0 ? `+${formatted}` : formatted;
  }
  const formatted = formatQuantity(raw, options?.display, loc);
  if (formatted === ABSENCE_MISSING || formatted.startsWith(MINUS_SIGN)) return formatted;
  return isPositiveNumber(raw) ? `+${formatted}` : formatted;
}
