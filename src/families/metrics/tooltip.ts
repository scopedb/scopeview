import { formatDate, formatLocalTime, localTimeZone, zoneLabel } from '../../data/date-time.js';
import { formatShare, MINUS_SIGN } from '../../data/number-format.js';

/** A compact visual header; both local dates, offsets and subsecond precision remain explicit. */
export function timeTooltipHeader(
  field: string,
  start: number,
  end?: number,
  timeZone = localTimeZone()
) {
  const dates = [new Date(start), ...(end === undefined ? [] : [new Date(end)])];
  const milliseconds = dates.some((date) => date.getUTCMilliseconds() !== 0);
  const seconds = milliseconds || dates.some((date) => date.getUTCSeconds() !== 0);
  const clock = (value: number) =>
    formatLocalTime(
      value,
      {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        ...(seconds ? { second: '2-digit' as const } : {}),
        ...(milliseconds ? { fractionalSecondDigits: 3 as const } : {})
      },
      timeZone
    );
  const startZone = zoneLabel(start, timeZone);
  const endZone = end === undefined ? startZone : zoneLabel(end, timeZone);
  const differentOffsets = startZone !== endZone;
  const startDate = formatDate(start, timeZone);
  const date =
    end !== undefined && startDate !== formatDate(end, timeZone)
      ? new Intl.DateTimeFormat('en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          timeZone
        }).formatRange(start, end)
      : startDate;
  return {
    title:
      end === undefined
        ? clock(start)
        : differentOffsets
          ? `${clock(start)} ${startZone} – ${clock(end)} ${endZone}`
          : `${clock(start)} – ${clock(end)}`,
    context: `${field} · ${date}${differentOffsets ? '' : ` · ${startZone}`}`
  };
}

/**
 * Signed change of an exact reading against its baseline (`▲ +44.9%`, `▼ −12.0%`). A zero
 * baseline has no ratio, so the reading falls back to the formatted absolute difference.
 */
export function baselineDelta(
  current: number,
  base: number,
  format: (raw: string) => string,
  locale?: string
) {
  const diff = current - base;
  if (!Number.isFinite(diff)) return '';
  if (diff === 0) return `(${formatShare(0, undefined, locale)})`;
  const size =
    base === 0
      ? format(String(Number(Math.abs(diff).toPrecision(12))))
      : formatShare(Math.abs(diff / base), undefined, locale);
  return `(${diff > 0 ? '▲ +' : `▼ ${MINUS_SIGN}`}${size})`;
}
