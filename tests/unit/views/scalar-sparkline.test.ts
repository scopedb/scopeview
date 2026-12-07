import { describe, expect, it } from 'vitest';
import {
  buildSparklineGeometry,
  deltaGlyph,
  inferDeltaDirection,
  isSafeSparklineColor,
  resolveDeltaOutcome,
  sparklineAriaLabel,
  validateSparklineValues
} from '../../../src/views/scalar-sparkline.js';

describe('scalar sparkline geometry and accessibility', () => {
  it('builds straight connected segments and auto-generates an accessible summary', () => {
    const values = [
      '100',
      '120',
      '150',
      '140',
      '180',
      '210',
      '195',
      '240',
      '310',
      '420',
      '580',
      '790',
      '980',
      '1234'
    ];
    const geometry = buildSparklineGeometry(values);
    expect(geometry.empty).toBe(false);
    expect(geometry.pointCount).toBe(14);
    expect(geometry.lastRaw).toBe('1234');
    expect(geometry.dots).toEqual([]);
    expect(geometry.path.startsWith('M')).toBe(true);
    expect(geometry.path.split(' ').length).toBe(1);
    expect(sparklineAriaLabel({ values }, geometry)).toBe('trend, 14 points, last 1,234');
    expect(sparklineAriaLabel({ values, label: 'Hourly npm publishes' }, geometry)).toBe(
      'Hourly npm publishes'
    );
  });

  it('breaks straight segments across explicit null gaps without dropping to zero', () => {
    const geometry = buildSparklineGeometry(['10', '20', null, '15', '25']);
    const subpaths = geometry.path.split(' ');
    expect(subpaths).toHaveLength(2);
    expect(geometry.dots).toEqual([]);
    expect(geometry.pointCount).toBe(4);
    expect(geometry.lastRaw).toBe('25');
    expect(sparklineAriaLabel({ values: ['10', '20', null, '15', '25'] }, geometry)).toBe(
      'trend, 4 points, last 25'
    );
  });

  it('handles empty arrays and all-gap series cleanly', () => {
    for (const values of [[], [null, null, null]] as const) {
      const geometry = buildSparklineGeometry(values);
      expect(geometry).toEqual({
        width: 96,
        height: 28,
        path: '',
        dots: [],
        pointCount: 0,
        lastRaw: null,
        empty: true,
        emptyLine: { x1: 2.5, y1: 14, x2: 93.5, y2: 14 }
      });
      expect(sparklineAriaLabel({ values }, geometry)).toBe('trend, no data');
    }
  });

  it('renders single points and isolated observations surrounded by gaps as dots', () => {
    const single = buildSparklineGeometry(['42']);
    expect(single.path).toBe('');
    expect(single.dots).toEqual([{ x: 48, y: 14 }]);
    expect(sparklineAriaLabel({ values: ['42'] }, single)).toBe('trend, 1 point, last 42');

    const isolated = buildSparklineGeometry([null, '10', null, '20', null]);
    expect(isolated.path).toBe('');
    expect(isolated.dots).toHaveLength(2);
    expect(isolated.dots[0].y).toBeGreaterThan(isolated.dots[1].y);
    expect(sparklineAriaLabel({ values: [null, '10', null, '20', null] }, isolated)).toBe(
      'trend, 2 points, last 20'
    );
  });

  it('handles constant series, negative numbers, and extreme magnitudes without overflow', () => {
    const constant = buildSparklineGeometry(['5', '5', '5']);
    expect(constant.path).toBe('M2.5,14L48,14L93.5,14');
    expect(constant.dots).toEqual([]);

    const negative = buildSparklineGeometry(['-100', '-42.5', '-10']);
    expect(negative.path).toBe('M2.5,24.5L48,11.08L93.5,3.5');

    const extreme = buildSparklineGeometry(['-1e308', '0', '1e308']);
    expect(extreme.path).toBe('M2.5,24.5L48,14L93.5,3.5');
    expect(extreme.path).not.toContain('NaN');
    expect(extreme.path).not.toContain('Infinity');

    const bigInt = buildSparklineGeometry(['9007199254740993', '9007199254740995']);
    expect(bigInt.path).not.toContain('NaN');
    expect(sparklineAriaLabel({ values: ['9007199254740993', '9007199254740995'] }, bigInt)).toBe(
      'trend, 2 points, last 9,007,199,254,740,995'
    );
  });

  it('applies scalar display divisor, decimals, and unit to sparkline aria-label', () => {
    const geom = buildSparklineGeometry(['1200', '1350', '1500']);
    expect(
      sparklineAriaLabel({ values: ['1200', '1350', '1500'] }, geom, {
        divisor: '1000',
        decimals: 2,
        unit: 's'
      })
    ).toBe('trend, 3 points, last 1.50 s');
  });

  it('validates sparkline values and safe paint tokens strictly', () => {
    expect(validateSparklineValues(['0', '-1.5', null, '1e6'])).toEqual(['0', '-1.5', null, '1e6']);
    expect(() => validateSparklineValues('123')).toThrow(TypeError);
    expect(() => validateSparklineValues(['abc'])).toThrow(TypeError);
    expect(() => validateSparklineValues(['1e400'])).toThrow(TypeError);
    expect(() => validateSparklineValues([42])).toThrow(TypeError);
    expect(() => validateSparklineValues(Array.from({ length: 10_001 }, () => '1'))).toThrow(
      TypeError
    );

    expect(isSafeSparklineColor('#206cc4')).toBe(true);
    expect(isSafeSparklineColor('#abc')).toBe(true);
    expect(isSafeSparklineColor('var(--color-chart-series-2-line)')).toBe(true);
    expect(isSafeSparklineColor('var(--color-chart-semantic-success-line)')).toBe(true);
    expect(isSafeSparklineColor('red')).toBe(false);
    expect(isSafeSparklineColor('url(https://example.com/a.svg)')).toBe(false);
    expect(isSafeSparklineColor('var(--color-text-primary)')).toBe(false);
    expect(isSafeSparklineColor('var(--color-chart-outcome-good)')).toBe(false);
    expect(isSafeSparklineColor('var(--color-chart-outcome-bad)')).toBe(false);
    expect(isSafeSparklineColor('var(--color-chart-outcome-neutral)')).toBe(false);
    expect(isSafeSparklineColor('var(--color-chart-series-1)')).toBe(false);
  });

  it('infers delta direction from signed and numeric strings and pairs non-color glyphs with polarity outcomes', () => {
    expect(inferDeltaDirection('+18.4%')).toBe('up');
    expect(inferDeltaDirection('+95 ms')).toBe('up');
    expect(inferDeltaDirection('12.5%')).toBe('up');
    expect(inferDeltaDirection('-18 ms')).toBe('down');
    expect(inferDeltaDirection('−18 ms')).toBe('down');
    expect(inferDeltaDirection('-999,999.99%')).toBe('down');
    expect(inferDeltaDirection('0')).toBe('flat');
    expect(inferDeltaDirection('0.0%')).toBe('flat');
    expect(inferDeltaDirection('+0.0%')).toBe('flat');
    expect(inferDeltaDirection('-0 ms')).toBe('flat');
    expect(inferDeltaDirection('unchanged')).toBe('flat');
    expect(inferDeltaDirection(null)).toBeNull();

    expect(deltaGlyph('up')).toBe('▲');
    expect(deltaGlyph('down')).toBe('▼');
    expect(deltaGlyph('flat')).toBe('');
    expect(deltaGlyph(null)).toBe('');

    expect(resolveDeltaOutcome('up', 'higher-is-better')).toBe('good');
    expect(resolveDeltaOutcome('down', 'higher-is-better')).toBe('bad');
    expect(resolveDeltaOutcome('flat', 'higher-is-better')).toBe('neutral');
    expect(resolveDeltaOutcome('up', 'lower-is-better')).toBe('bad');
    expect(resolveDeltaOutcome('down', 'lower-is-better')).toBe('good');
    expect(resolveDeltaOutcome('flat', 'lower-is-better')).toBe('neutral');
    expect(resolveDeltaOutcome('up', 'neutral')).toBe('neutral');
    expect(resolveDeltaOutcome('down', 'neutral')).toBe('neutral');
    expect(resolveDeltaOutcome('up')).toBe('neutral');
    expect(resolveDeltaOutcome(null, 'higher-is-better')).toBe('neutral');
  });
});
