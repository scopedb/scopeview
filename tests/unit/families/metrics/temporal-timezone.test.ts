import { describe, expect, it } from 'vitest';
import {
  addZonedDays,
  addZonedMonths,
  addZonedYears,
  resolveTimeZone,
  startOfZonedDay,
  startOfZonedMonth,
  startOfZonedYear,
  zonedOffset
} from '../../../../src/data/time-zone.js';
import { ChartValidationError } from '../../../../src/data/validation.js';
import { temporalTicks } from '../../../../src/families/metrics/temporal-axis.js';

const at = (iso: string) => Date.parse(iso);
const iso = (values: number[]) => values.map((value) => new Date(value).toISOString());
const DAY_MS = 86_400_000;
const NEW_YORK = 'America/New_York';

describe('resolveTimeZone', () => {
  it('keeps omitted zones undefined and canonicalizes valid ones', () => {
    expect(resolveTimeZone()).toBeUndefined();
    expect(resolveTimeZone('utc')).toBe('UTC');
    expect(resolveTimeZone(' UTC ')).toBe('UTC');
    expect(resolveTimeZone('asia/shanghai')).toBe('Asia/Shanghai');
  });

  it('rejects invalid zones with a validation error', () => {
    for (const zone of ['Mars/Olympus_Mons', '', 42])
      expect(() => resolveTimeZone(zone, 'chart.timeZone')).toThrow(
        new ChartValidationError('chart.timeZone', 'Expected UTC or a valid IANA time zone.')
      );
  });
});

describe('zoned calendar boundaries', () => {
  it('uses exact UTC arithmetic', () => {
    expect(startOfZonedDay(at('2026-12-03T23:59:59.999Z'), 'UTC')).toBe(at('2026-12-03T00:00Z'));
    expect(addZonedDays(at('2026-12-03T06:00Z'), 2, 'UTC')).toBe(at('2026-12-05T06:00Z'));
    expect(startOfZonedMonth(at('2026-12-31T23:00Z'), 'UTC')).toBe(at('2026-12-01T00:00Z'));
    expect(startOfZonedYear(at('2026-07-04T12:00Z'), 'UTC')).toBe(at('2026-01-01T00:00Z'));
    expect(addZonedMonths(at('2026-01-31T00:00Z'), 1, 'UTC')).toBe(at('2026-02-28T00:00Z'));
    expect(addZonedYears(at('2024-02-29T00:00Z'), 1, 'UTC')).toBe(at('2025-02-28T00:00Z'));
    expect(startOfZonedDay(at('1969-12-31T12:00Z'), 'UTC')).toBe(at('1969-12-31T00:00Z'));
  });

  it('finds wall-clock midnight in a fixed-offset IANA zone', () => {
    expect(startOfZonedDay(at('2026-12-03T20:00Z'), 'Asia/Shanghai')).toBe(at('2026-12-03T16:00Z'));
    expect(startOfZonedMonth(at('2026-11-30T17:00Z'), 'Asia/Shanghai')).toBe(
      at('2026-11-30T16:00Z')
    );
    expect(startOfZonedYear(at('2026-12-31T16:30Z'), 'Asia/Shanghai')).toBe(
      at('2026-12-31T16:00Z')
    );
  });

  it('keeps 23h and 25h daylight-saving days on midnight', () => {
    const spring = startOfZonedDay(at('2026-03-08T12:00Z'), NEW_YORK);
    expect(spring).toBe(at('2026-03-08T05:00Z'));
    expect(addZonedDays(spring, 1, NEW_YORK) - spring).toBe(23 * 3_600_000);
    const autumn = startOfZonedDay(at('2026-11-01T12:00Z'), NEW_YORK);
    expect(autumn).toBe(at('2026-11-01T04:00Z'));
    expect(addZonedDays(autumn, 1, NEW_YORK) - autumn).toBe(25 * 3_600_000);
    expect(zonedOffset(spring, NEW_YORK)).toBe(-5 * 3_600_000);
    expect(zonedOffset(addZonedDays(spring, 1, NEW_YORK), NEW_YORK)).toBe(-4 * 3_600_000);
  });

  it('starts a day whose midnight is skipped at the transition instant', () => {
    // Chile moves from 00:00 -04 to 01:00 -03 on 2026-09-06.
    expect(startOfZonedDay(at('2026-09-06T15:00Z'), 'America/Santiago')).toBe(
      at('2026-09-06T04:00Z')
    );
  });

  it('steps months and years across daylight-saving changes', () => {
    const march = startOfZonedMonth(at('2026-03-15T12:00Z'), NEW_YORK);
    expect(march).toBe(at('2026-03-01T05:00Z'));
    expect(addZonedMonths(march, 1, NEW_YORK)).toBe(at('2026-04-01T04:00Z'));
    expect(addZonedMonths(march, -3, NEW_YORK)).toBe(at('2025-12-01T05:00Z'));
    expect(addZonedYears(march, 1, NEW_YORK)).toBe(at('2027-03-01T05:00Z'));
  });
});

describe('temporalTicks time zones', () => {
  const start = at('2026-12-03T00:00Z'),
    end = at('2026-12-10T00:00Z');
  const day = { unit: 'day', count: 1 } as const;

  it('keeps the three-argument local behavior', () => {
    // Vitest runs with TZ=UTC, so the local calendar equals explicit UTC here.
    expect(temporalTicks(start, end, day)).toEqual(temporalTicks(start, end, day, 'UTC'));
    expect(temporalTicks(start, end, day, {})).toEqual(temporalTicks(start, end, day));
    expect(temporalTicks(end, start, day, 'UTC')).toEqual([]);
  });

  it('steps UTC days on 00:00Z', () => {
    expect(iso(temporalTicks(start, end, day, { timeZone: 'utc' }))).toEqual(
      Array.from({ length: 8 }, (_, i) => `2026-12-${String(3 + i).padStart(2, '0')}T00:00:00.000Z`)
    );
  });

  it('steps IANA days, hours, months and years on that zone wall clock', () => {
    expect(iso(temporalTicks(start, at('2026-12-05T00:00Z'), day, 'Asia/Shanghai'))).toEqual([
      '2026-12-03T16:00:00.000Z',
      '2026-12-04T16:00:00.000Z'
    ]);
    expect(
      iso(
        temporalTicks(
          at('2026-11-01T00:00Z'),
          at('2026-11-02T06:00Z'),
          { unit: 'hour', count: 6 },
          NEW_YORK
        )
      )
    ).toEqual([
      '2026-11-01T04:00:00.000Z',
      '2026-11-01T10:00:00.000Z',
      '2026-11-01T16:00:00.000Z',
      '2026-11-01T22:00:00.000Z',
      '2026-11-02T04:00:00.000Z',
      '2026-11-02T05:00:00.000Z'
    ]);
    expect(
      iso(
        temporalTicks(
          at('2026-01-15T00:00Z'),
          at('2026-05-15T00:00Z'),
          { unit: 'month', count: 2 },
          NEW_YORK
        )
      )
    ).toEqual(['2026-03-01T05:00:00.000Z', '2026-05-01T04:00:00.000Z']);
    expect(
      iso(
        temporalTicks(
          at('2024-06-01T00:00Z'),
          at('2027-01-01T00:00Z'),
          { unit: 'year', count: 1 },
          'Asia/Shanghai'
        )
      )
    ).toEqual(['2024-12-31T16:00:00.000Z', '2025-12-31T16:00:00.000Z', '2026-12-31T16:00:00.000Z']);
  });

  it('centers daily buckets and drops the exclusive end', () => {
    const ticks = temporalTicks(start, end, day, {
      timeZone: 'UTC',
      bucketIntervalMs: DAY_MS,
      alignBuckets: true
    });
    expect(ticks).toHaveLength(7);
    expect(ticks).toEqual(Array.from({ length: 7 }, (_, i) => start + i * DAY_MS + DAY_MS / 2));
    expect(ticks.at(-1)! + DAY_MS / 2).toBe(end);
  });

  it('only aligns day-or-wider buckets on request', () => {
    expect(temporalTicks(start, end, day, { timeZone: 'UTC', bucketIntervalMs: DAY_MS })).toEqual(
      temporalTicks(start, end, day, 'UTC')
    );
    const hourly = { unit: 'hour', count: 6 } as const;
    expect(
      temporalTicks(start, end, hourly, {
        timeZone: 'UTC',
        bucketIntervalMs: 3_600_000,
        alignBuckets: true
      })
    ).toEqual(temporalTicks(start, end, hourly, 'UTC'));
  });

  it('centers daily buckets on daylight-saving days in the zone', () => {
    const first = at('2026-03-07T05:00Z'),
      last = at('2026-03-10T04:00Z');
    expect(
      iso(
        temporalTicks(first, last, day, {
          timeZone: NEW_YORK,
          bucketIntervalMs: DAY_MS,
          alignBuckets: true
        })
      )
    ).toEqual(['2026-03-07T17:00:00.000Z', '2026-03-08T16:30:00.000Z', '2026-03-09T16:00:00.000Z']);
  });

  it('centers calendar-month buckets on their real month length', () => {
    const ticks = temporalTicks(
      at('2026-01-01T00:00Z'),
      at('2026-04-01T00:00Z'),
      { unit: 'month', count: 1 },
      { timeZone: 'UTC', bucketIntervalMs: 30 * DAY_MS, alignBuckets: true }
    );
    expect(iso(ticks)).toEqual([
      '2026-01-16T12:00:00.000Z',
      '2026-02-15T00:00:00.000Z',
      '2026-03-16T12:00:00.000Z'
    ]);
  });
});
