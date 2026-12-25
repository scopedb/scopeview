export interface TimeWindow {
  start: number;
  end: number;
}

/** Normalize an arbitrary epoch-millisecond origin into `[0, intervalMs)` without overflow. */
export function bucketOriginOffset(intervalMs: number, originMs = 0): number {
  return ((originMs % intervalMs) + intervalMs) % intervalMs;
}

/** Floor an epoch timestamp onto the bucket grid anchored at `originMs`. */
export function floorBucket(time: number, intervalMs: number, originMs = 0): number {
  const offset = bucketOriginOffset(intervalMs, originMs);
  return offset + Math.floor((time - offset) / intervalMs) * intervalMs;
}

const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))?)?$/;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function parseResultTimestamp(value: string): number | null {
  const match = TIMESTAMP_RE.exec(value);
  if (!match) return null;
  const year = +match[1];
  const month = +match[2];
  const day = +match[3];
  if (month < 1 || month > 12 || day < 1) return null;
  const maxDay =
    month === 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0)
      ? 29
      : DAYS_IN_MONTH[month];
  if (day > maxDay) return null;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let ms = 0;
  let offsetMs = 0;
  if (match[4] !== undefined) {
    hour = +match[4];
    minute = +match[5];
    second = +match[6];
    if (hour > 23 || minute > 59 || second > 59) return null;
    const frac = match[7];
    if (frac !== undefined) {
      const len = frac.length;
      ms = len === 3 ? +frac : len > 3 ? +frac.slice(0, 3) : len === 2 ? +frac * 10 : +frac * 100;
    }
    if (match[9] !== undefined) {
      const tzH = +match[10];
      const tzM = +match[11];
      if (tzH > 23 || tzM > 59) return null;
      offsetMs = (tzH * 60 + tzM) * 60_000 * (match[9] === '+' ? 1 : -1);
    }
  }
  let parsed: number;
  if (year < 100) {
    const d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    d.setUTCHours(hour, minute, second, ms);
    parsed = d.getTime() - offsetMs;
  } else {
    parsed = Date.UTC(year, month - 1, day, hour, minute, second, ms) - offsetMs;
  }
  return Number.isFinite(parsed) ? parsed : null;
}
