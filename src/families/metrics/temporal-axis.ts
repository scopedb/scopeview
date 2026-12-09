import { formatDate, formatLocalTime, localTimeZone, zoneLabel } from '../../data/date-time.js';
import {
  addZonedDays,
  addZonedMonths,
  resolveTimeZone,
  startOfZonedDay,
  startOfZonedMonth,
  startOfZonedYear
} from '../../data/time-zone.js';

const MINUTE_MS = 60_000;

const HOUR_MS = 60 * MINUTE_MS;

const DAY_MS = 24 * 60 * MINUTE_MS;

const YEAR_MS = 365 * DAY_MS;

export function formatTemporalTick(
  value: Date,
  spanMs: number,
  timeZone = localTimeZone()
): string {
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (spanMs < HOUR_MS) time.second = '2-digit';
  if (spanMs < 10_000) time.fractionalSecondDigits = 3;
  if (spanMs < DAY_MS) return formatLocalTime(value, time, timeZone);
  if (spanMs < 3 * DAY_MS)
    return formatLocalTime(value, { month: 'short', day: 'numeric', ...time }, timeZone);
  if (spanMs < 120 * DAY_MS)
    return formatLocalTime(value, { month: 'short', day: 'numeric' }, timeZone);
  if (spanMs < 2 * YEAR_MS)
    return formatLocalTime(value, { month: 'short', year: '2-digit' }, timeZone);
  return formatLocalTime(value, { year: 'numeric' }, timeZone);
}

export function temporalTickMinInterval(spanMs: number): number {
  if (spanMs < 10_000) return 1;
  if (spanMs < HOUR_MS) return 1_000;
  if (spanMs < 3 * DAY_MS) return MINUTE_MS;
  if (spanMs < 120 * DAY_MS) return DAY_MS;
  if (spanMs < 2 * YEAR_MS) return 28 * DAY_MS;
  return YEAR_MS;
}

export type TemporalStepUnit =
  | 'millisecond'
  | 'second'
  | 'minute'
  | 'hour'
  | 'day'
  | 'month'
  | 'year';

/** One interval labels the whole temporal axis, never a month-restarted day sequence. */
export interface TemporalStep {
  unit: TemporalStepUnit;
  count: number;
}

const TEMPORAL_STEPS: readonly TemporalStep[] = [
  ...[1, 2, 5, 10, 20, 50, 100, 200, 500].map((count) => ({
    unit: 'millisecond' as const,
    count
  })),
  ...[1, 2, 5, 10, 15, 30].map((count) => ({ unit: 'second' as const, count })),
  ...[1, 2, 5, 10, 15, 30].map((count) => ({ unit: 'minute' as const, count })),
  ...[1, 2, 3, 6, 12].map((count) => ({ unit: 'hour' as const, count })),
  ...[1, 2, 3, 7, 14].map((count) => ({ unit: 'day' as const, count })),
  ...[1, 2, 3, 6].map((count) => ({ unit: 'month' as const, count })),
  ...[1, 2, 5, 10].map((count) => ({ unit: 'year' as const, count }))
];

// Calendar units select by their average length; their ticks still step whole months and years.
const STEP_UNIT_MS: Record<TemporalStepUnit, number> = {
  millisecond: 1,
  second: 1_000,
  minute: MINUTE_MS,
  hour: HOUR_MS,
  day: DAY_MS,
  month: 30.436_875 * DAY_MS,
  year: 365.242_5 * DAY_MS
};

function temporalStepMilliseconds(step: TemporalStep): number {
  return STEP_UNIT_MS[step.unit] * step.count;
}

/**
 * The uniform step a temporal axis labels: the closest readable step to the width budget,
 * never finer than the span's label granularity.
 */
export function temporalStep(spanMs: number, splitNumber: number): TemporalStep {
  const target = Math.max(spanMs / Math.max(1, splitNumber), temporalTickMinInterval(spanMs));
  let best = TEMPORAL_STEPS[0],
    distance = Infinity;
  for (const step of TEMPORAL_STEPS) {
    const candidate = Math.abs(Math.log(temporalStepMilliseconds(step) / target));
    if (candidate < distance) {
      best = step;
      distance = candidate;
    }
  }
  return best;
}

/** Bound the render loop even if a caller asks for a denser grid than the axis shows. */
const MAX_TEMPORAL_TICKS = 240;

/** Calendar arithmetic for one stepping zone: the viewer's local zone or an explicit one. */
interface CalendarOps {
  startOfDay(value: number): number;
  addDays(value: number, count: number): number;
  startOfMonth(value: number): number;
  startOfYear(value: number): number;
  addMonths(value: number, count: number): number;
}

const LOCAL_CALENDAR: CalendarOps = {
  startOfDay(value) {
    const date = new Date(value);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  },
  addDays(value, count) {
    const date = new Date(value);
    date.setDate(date.getDate() + count);
    return date.getTime();
  },
  startOfMonth(value) {
    const date = new Date(value);
    date.setDate(1);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  },
  startOfYear(value) {
    const date = new Date(value);
    date.setMonth(0, 1);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  },
  addMonths(value, count) {
    const date = new Date(value);
    date.setMonth(date.getMonth() + count);
    return date.getTime();
  }
};

function zonedCalendar(timeZone: string): CalendarOps {
  return {
    startOfDay: (value) => startOfZonedDay(value, timeZone),
    addDays: (value, count) => addZonedDays(value, count, timeZone),
    startOfMonth: (value) => startOfZonedMonth(value, timeZone),
    startOfYear: (value) => startOfZonedYear(value, timeZone),
    addMonths: (value, count) => addZonedMonths(value, count, timeZone)
  };
}

export interface TemporalTickOptions {
  /** Step on wall-clock boundaries of `UTC` or an IANA zone instead of the viewer's zone. */
  timeZone?: string;
  /** Width of one data bucket; with `alignBuckets`, day-or-wider buckets center their ticks. */
  bucketIntervalMs?: number;
  /** Treat `[start, end)` as half-open buckets and place each tick at its bucket's center. */
  alignBuckets?: boolean;
}

const AVERAGE_MONTH_MS = STEP_UNIT_MS.month;

/** Exclusive end of the bucket starting at `tick`, stepping calendar days or months. */
function bucketEnd(
  tick: number,
  interval: number,
  step: TemporalStep,
  calendar: CalendarOps
): number {
  if ((step.unit === 'month' || step.unit === 'year') && interval >= 28 * DAY_MS)
    return calendar.addMonths(tick, Math.max(1, Math.round(interval / AVERAGE_MONTH_MS)));
  if (interval % DAY_MS === 0) return calendar.addDays(tick, interval / DAY_MS);
  return tick + interval;
}

function steppedTicks(
  start: number,
  end: number,
  step: TemporalStep,
  calendar: CalendarOps
): number[] {
  const ticks: number[] = [];
  const add = (value: number) => {
    if (value >= start && value <= end && ticks.length < MAX_TEMPORAL_TICKS) ticks.push(value);
  };
  if (step.unit === 'month' || step.unit === 'year') {
    const months = step.unit === 'month' ? step.count : step.count * 12;
    const anchor =
      step.unit === 'month' ? calendar.startOfMonth(start) : calendar.startOfYear(start);
    for (let value = anchor; value <= end; value = calendar.addMonths(value, months)) add(value);
    return ticks;
  }
  if (step.unit === 'day') {
    for (
      let value = calendar.startOfDay(start);
      value <= end;
      value = calendar.addDays(value, step.count)
    )
      add(value);
    return ticks;
  }
  const size = temporalStepMilliseconds(step);
  for (let day = calendar.startOfDay(start); day <= end; day = calendar.addDays(day, 1)) {
    const nextDay = calendar.addDays(day, 1),
      // Skip the wall-clock values before the window so dense steps never walk a whole day.
      first = day + Math.max(0, Math.ceil((start - day) / size)) * size;
    for (let value = first; value < nextDay && value <= end; value += size) add(value);
  }
  return ticks;
}

/**
 * Every tick of one step inside `[start, end]`, each on the boundary its unit names: clock
 * times inside a day, midnights for day steps, and the first of the month or year for
 * calendar steps. Without a zone ticks follow the viewer's local calendar; a `timeZone`
 * (string or option) steps that zone's wall clock, so `UTC` ticks land on 00:00Z everywhere.
 * Either way daylight-saving days stay intact. With `alignBuckets` and a bucket of at least
 * one day, `[start, end)` is half-open: ticks move to bucket centers and a tick whose bucket
 * would end after `end` (including the exclusive end itself) is dropped.
 */
export function temporalTicks(
  start: number,
  end: number,
  step: TemporalStep,
  options?: string | TemporalTickOptions
): number[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  const settings: TemporalTickOptions =
    typeof options === 'string' ? { timeZone: options } : (options ?? {});
  const timeZone = resolveTimeZone(settings.timeZone);
  const calendar = timeZone === undefined ? LOCAL_CALENDAR : zonedCalendar(timeZone);
  const ticks = steppedTicks(start, end, step, calendar);
  const interval = settings.bucketIntervalMs;
  if (!settings.alignBuckets || interval === undefined || !(interval >= DAY_MS)) return ticks;
  if (!Number.isFinite(interval)) return ticks;
  const centered: number[] = [];
  for (const tick of ticks) {
    const close = bucketEnd(tick, interval, step, calendar);
    if (close <= end) centered.push(tick + (close - tick) / 2);
  }
  return centered;
}

/** Keep date/year context visible even when the ticks only need hours or seconds. */
export function temporalAxisCaption(
  label: string,
  start: number,
  end: number,
  timeZone = localTimeZone()
): string {
  const first = formatDate(start, timeZone),
    last = formatDate(end, timeZone);
  const startZone = zoneLabel(start, timeZone),
    endZone = zoneLabel(end, timeZone);
  return [
    label,
    first === last ? first : `${first} – ${last}`,
    startZone === endZone ? startZone : `${startZone}/${endZone}`
  ]
    .filter(Boolean)
    .join(' · ');
}
