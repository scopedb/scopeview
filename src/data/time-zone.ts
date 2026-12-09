export { resolveTimeZone } from './date-time.js';

/**
 * Calendar boundaries in an explicit time zone. `UTC` uses `Date.UTC` arithmetic; IANA zones
 * read wall-clock parts through cached `Intl.DateTimeFormat` and converge on the instant, so
 * 23h and 25h daylight-saving days still start at that zone's 00:00:00.000.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const UTC_ZONES = new Set(['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT', 'Etc/Universal', 'Etc/Zulu']);

const partsCache = new Map<string, Intl.DateTimeFormat>();

function isUtc(timeZone: string): boolean {
  return UTC_ZONES.has(timeZone) || timeZone.toUpperCase() === 'UTC';
}

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric'
    });
    if (partsCache.size >= 32) partsCache.clear();
    partsCache.set(timeZone, f);
  }
  return f;
}

/** Wall-clock fields of an instant in `timeZone`. */
export function zonedWallTime(ms: number, timeZone: string): WallTime {
  const date = new Date(ms);
  if (isUtc(timeZone))
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      millisecond: date.getUTCMilliseconds()
    };
  const wall: WallTime = {
    year: 0,
    month: 1,
    day: 1,
    hour: 0,
    minute: 0,
    second: 0,
    millisecond: date.getUTCMilliseconds()
  };
  let bce = false;
  for (const part of formatter(timeZone).formatToParts(date)) {
    if (part.type === 'era') bce = part.value === 'BC' || part.value === 'B';
    else if (part.type in wall) wall[part.type as keyof WallTime] = Number(part.value);
  }
  if (bce) wall.year = 1 - wall.year;
  wall.hour %= 24;
  return wall;
}

/** Wall-clock fields read as if they were UTC; JS Date normalizes overflowing fields. */
function wallMs(year: number, month: number, day: number, time = 0): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getTime() + time;
}

/** Offset of `timeZone` from UTC at an instant, in milliseconds. */
export function zonedOffset(ms: number, timeZone: string): number {
  if (isUtc(timeZone)) return 0;
  const w = zonedWallTime(ms, timeZone);
  return (
    wallMs(w.year, w.month, w.day, ((w.hour * 60 + w.minute) * 60 + w.second) * 1000) -
    (ms - w.millisecond)
  );
}

/**
 * The instant of a wall-clock time in `timeZone`. Ambiguous (repeated) times resolve to the
 * earlier instant; skipped times resolve to the first instant after the gap.
 */
function zonedInstant(wall: number, timeZone: string): number {
  if (isUtc(timeZone)) return wall;
  const offsets = [
    zonedOffset(wall - DAY_MS, timeZone),
    zonedOffset(wall, timeZone),
    zonedOffset(wall + DAY_MS, timeZone)
  ];
  if (offsets[0] === offsets[1] && offsets[1] === offsets[2]) return wall - offsets[0];
  let valid = Infinity,
    after = Infinity;
  for (const offset of offsets) {
    const candidate = wall - offset,
      actual = zonedOffset(candidate, timeZone);
    if (actual === offset) valid = Math.min(valid, candidate);
    else if (candidate + actual > wall) after = Math.min(after, candidate);
  }
  return Number.isFinite(valid) ? valid : after;
}

function timeOfDay(w: WallTime): number {
  return ((w.hour * 60 + w.minute) * 60 + w.second) * 1000 + w.millisecond;
}

function daysInMonth(year: number, month: number): number {
  return new Date(wallMs(year, month + 1, 0)).getUTCDate();
}

/** Wall-clock 00:00:00.000 of the instant's day in `timeZone`. */
export function startOfZonedDay(ms: number, timeZone: string): number {
  if (isUtc(timeZone)) return Math.floor(ms / DAY_MS) * DAY_MS;
  const w = zonedWallTime(ms, timeZone);
  return zonedInstant(wallMs(w.year, w.month, w.day), timeZone);
}

/** Step whole calendar days, keeping the wall-clock time across daylight-saving changes. */
export function addZonedDays(ms: number, count: number, timeZone: string): number {
  if (isUtc(timeZone)) return ms + count * DAY_MS;
  const w = zonedWallTime(ms, timeZone);
  return zonedInstant(wallMs(w.year, w.month, w.day + count, timeOfDay(w)), timeZone);
}

/** Wall-clock midnight on the first day of the instant's month in `timeZone`. */
export function startOfZonedMonth(ms: number, timeZone: string): number {
  const w = zonedWallTime(ms, timeZone);
  return zonedInstant(wallMs(w.year, w.month, 1), timeZone);
}

/** Step whole calendar months, clamping the day (Jan 31 + 1 month is Feb 28 or 29). */
export function addZonedMonths(ms: number, count: number, timeZone: string): number {
  const w = zonedWallTime(ms, timeZone);
  const index = w.year * 12 + (w.month - 1) + count;
  const year = Math.floor(index / 12),
    month = index - year * 12 + 1;
  const day = Math.min(w.day, daysInMonth(year, month));
  return zonedInstant(wallMs(year, month, day, timeOfDay(w)), timeZone);
}

/** Wall-clock midnight on January 1 of the instant's year in `timeZone`. */
export function startOfZonedYear(ms: number, timeZone: string): number {
  return zonedInstant(wallMs(zonedWallTime(ms, timeZone).year, 1, 1), timeZone);
}

/** Step whole calendar years, clamping February 29 to February 28 in common years. */
export function addZonedYears(ms: number, count: number, timeZone: string): number {
  return addZonedMonths(ms, count * 12, timeZone);
}
