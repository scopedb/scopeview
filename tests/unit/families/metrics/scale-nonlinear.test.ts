import { describe, expect, it } from 'vitest';
import { ChartValidationError } from '../../../../src/data/validation.js';
import {
  LOG_POSITIVE_MESSAGE,
  numericAxis,
  resolveValueAxis,
  symlogTransform
} from '../../../../src/families/metrics/scale.js';

const MINUS = '−';

describe('resolveValueAxis linear', () => {
  it('matches numericAxis without options', () => {
    for (const [values, count, zero] of [
      [[3, 47, 81], 5, false],
      [[-12.5, 0.3, 7], 4, true],
      [[1e-9, 3e-9], 3, false],
      [[42], 5, false],
      [[], 5, false]
    ] as const) {
      const axis = resolveValueAxis(values, count, { zero });
      const legacy = numericAxis(values, count, zero);
      expect(axis.scale).toBe('linear');
      expect(axis.domain).toEqual(legacy.domain);
      expect(axis.ticks).toEqual(legacy.ticks);
      expect(axis.labels).toEqual(legacy.labels);
    }
  });

  it('projects linearly into a range', () => {
    const axis = resolveValueAxis([0, 100], 5, { min: 0, max: 100 });
    expect(axis.project(25, [0, 200])).toBe(50);
    expect(axis.project(100, [300, 0])).toBe(0);
  });

  it('extends to softMax without clipping larger observations', () => {
    expect(resolveValueAxis([3, 47, 81], 5, { softMax: 200 }).domain[1]).toBeGreaterThanOrEqual(
      200
    );
    expect(resolveValueAxis([3, 47, 81], 5, { softMax: 50 })).toMatchObject({
      domain: [0, 90]
    });
    expect(resolveValueAxis([], 5, { softMax: 100 }).domain[1]).toBeGreaterThanOrEqual(100);
  });

  it('honors explicit bounds exactly', () => {
    const both = resolveValueAxis([3, 47, 81], 5, { min: 0, max: 100 });
    expect(both.domain).toEqual([0, 100]);
    expect(both.ticks).toEqual([0, 20, 40, 60, 80, 100]);
    const upper = resolveValueAxis([3, 47, 81], 5, { max: 60 });
    expect(upper.domain).toEqual([0, 60]);
    expect(upper.ticks.at(-1)).toBe(60);
    const lower = resolveValueAxis([30, 47, 81], 5, { min: 25 });
    expect(lower.domain[0]).toBe(25);
    expect(lower.ticks.every((tick) => tick >= 25)).toBe(true);
  });

  it('rejects inverted or non-finite bounds', () => {
    expect(() => resolveValueAxis([1], 5, { min: 10, max: 10 })).toThrow(ChartValidationError);
    expect(() => resolveValueAxis([1], 5, { min: 10, max: 5 })).toThrow(
      'Expected min to be less than max.'
    );
    expect(() => resolveValueAxis([1], 5, { max: Number.NaN })).toThrow(ChartValidationError);
    expect(() => resolveValueAxis([1], 5, { scale: 'sqrt' as never })).toThrow(
      ChartValidationError
    );
  });

  it('uses binary-friendly steps for IEC bytes', () => {
    const axis = resolveValueAxis([0, 3e6], 5, { unitFamily: 'bytes-iec' });
    expect(axis.ticks.every((tick) => tick % 1024 === 0)).toBe(true);
    expect(axis.labels).toEqual([
      '0 B',
      '512 KiB',
      '1 MiB',
      '1.5 MiB',
      '2 MiB',
      '2.5 MiB',
      '3 MiB'
    ]);
    expect(axis.domain[1]).toBeGreaterThanOrEqual(3e6);
  });

  it('keeps decimal steps for small byte spans and labels other families', () => {
    expect(resolveValueAxis([0, 800], 4, { unitFamily: 'bytes-iec' }).labels).toEqual([
      '0 B',
      '200 B',
      '400 B',
      '600 B',
      '800 B',
      '1,000 B'
    ]);
    expect(resolveValueAxis([0, 0.42], 3, { unitFamily: 'percent-ratio' }).labels).toEqual([
      '0%',
      '10%',
      '20%',
      '30%',
      '40%',
      '50%'
    ]);
  });

  it('falls back to exact readings when compact unit labels collide', () => {
    const axis = resolveValueAxis([1.001, 1.004], 3, {
      unitFamily: 'duration-s',
      min: 1.001,
      max: 1.004
    });
    expect(axis.labels).toEqual(['1.001 s', '1.002 s', '1.003 s', '1.004 s']);
  });
});

describe('resolveValueAxis log', () => {
  it('uses decade ticks with 2 and 5 inside three decades', () => {
    const axis = resolveValueAxis([3, 870], 5, { scale: 'log' });
    expect(axis.scale).toBe('log');
    expect(axis.domain).toEqual([1, 1000]);
    expect(axis.ticks).toEqual([1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]);
    expect(axis.labels.at(-1)).toBe('1K');
  });

  it('keeps only decades over wide spans and thins them to the budget', () => {
    expect(resolveValueAxis([3, 47_000], 5, { scale: 'log' }).ticks).toEqual([
      1, 10, 100, 1000, 10_000, 100_000
    ]);
    expect(resolveValueAxis([1, 1e12], 5, { scale: 'log' }).ticks).toEqual([
      1, 1e3, 1e6, 1e9, 1e12
    ]);
    expect(resolveValueAxis([0.002, 870], 5, { scale: 'log' }).ticks).toEqual([
      0.001, 0.1, 10, 1000
    ]);
  });

  it('projects through log10', () => {
    const axis = resolveValueAxis([1, 1000], 5, { scale: 'log' });
    expect(axis.project(1, [0, 300])).toBe(0);
    expect(axis.project(10, [0, 300])).toBeCloseTo(100, 10);
    expect(axis.project(1000, [0, 300])).toBeCloseTo(300, 10);
    expect(axis.project(0, [0, 300])).toBe(0);
  });

  it('requires positive bounds and observations', () => {
    expect(() => resolveValueAxis([1, 10], 5, { scale: 'log', min: 0 })).toThrow(
      LOG_POSITIVE_MESSAGE
    );
    expect(() => resolveValueAxis([0, -5], 5, { scale: 'log' })).toThrow(ChartValidationError);
    expect(() => resolveValueAxis([0, -5], 5, { scale: 'log' })).toThrow(LOG_POSITIVE_MESSAGE);
  });

  it('clamps non-positive observations to the lower edge', () => {
    const axis = resolveValueAxis([0, 3, 870], 5, { scale: 'log' });
    expect(axis.domain).toEqual([1, 1000]);
    expect(axis.project(0, [0, 100])).toBe(0);
  });

  it('honors explicit bounds, softMax and unit labels', () => {
    expect(resolveValueAxis([3, 40], 5, { scale: 'log', min: 2, max: 50 }).domain).toEqual([2, 50]);
    expect(resolveValueAxis([3, 40], 5, { scale: 'log', softMax: 5000 }).domain).toEqual([
      1, 10_000
    ]);
    expect(
      resolveValueAxis([1, 1e6], 5, { scale: 'log', unitFamily: 'duration-ms' }).labels
    ).toEqual(['1 ms', '100 ms', '10 s', '16.7 min']);
  });
});

describe('resolveValueAxis symlog', () => {
  it('transforms symmetrically through zero', () => {
    expect(symlogTransform(0)).toBe(0);
    expect(symlogTransform(9)).toBeCloseTo(1, 12);
    expect(symlogTransform(-9)).toBeCloseTo(-1, 12);
    expect(symlogTransform(90, 10)).toBeCloseTo(1, 12);
  });

  it('uses symmetric decade ticks', () => {
    const axis = resolveValueAxis([-870, 0, 3, 870], 9, { scale: 'symlog' });
    expect(axis.scale).toBe('symlog');
    expect(axis.domain).toEqual([-1000, 1000]);
    expect(axis.ticks).toEqual([-1000, -100, -10, -1, 0, 1, 10, 100, 1000]);
    expect(axis.labels).toEqual([
      `${MINUS}1K`,
      `${MINUS}100`,
      `${MINUS}10`,
      `${MINUS}1`,
      '0',
      '1',
      '10',
      '100',
      '1K'
    ]);
    expect(axis.project(0, [0, 100])).toBe(50);
    expect(axis.project(-1000, [0, 100])).toBe(0);
    expect(axis.project(1000, [0, 100])).toBe(100);
    expect(axis.project(-10, [0, 100])).toBeCloseTo(100 - axis.project(10, [0, 100]), 10);
  });

  it('handles huge dynamic ranges, zeros and custom constants', () => {
    const wide = resolveValueAxis([-1e6, 1e9], 5, { scale: 'symlog' });
    expect(wide.ticks).toContain(0);
    expect(wide.ticks[0]).toBe(-1e6);
    expect(wide.ticks.at(-1)).toBe(1e9);
    expect(wide.ticks.length).toBeLessThanOrEqual(11);
    expect(resolveValueAxis([0, 0], 5, { scale: 'symlog' }).domain).toEqual([0, 1]);
    expect(
      resolveValueAxis([-0.3, 0.4], 5, { scale: 'symlog', symlogConstant: 0.01 }).ticks
    ).toEqual([-1, -0.1, -0.01, 0, 0.01, 0.1, 1]);
    expect(() => resolveValueAxis([1], 5, { scale: 'symlog', symlogConstant: 0 })).toThrow(
      ChartValidationError
    );
  });

  it('honors explicit bounds and unit labels', () => {
    const axis = resolveValueAxis([-50, 5000], 9, {
      scale: 'symlog',
      min: -100,
      max: 10_000,
      unitFamily: 'rate'
    });
    expect(axis.domain).toEqual([-100, 10_000]);
    expect(axis.labels).toEqual([
      `${MINUS}100/s`,
      `${MINUS}10/s`,
      `${MINUS}1/s`,
      '0/s',
      '1/s',
      '10/s',
      '100/s',
      '1K/s',
      '10K/s'
    ]);
  });
});
