import { describe, expect, it } from 'vitest';
import {
  compactFormat,
  DEFAULT_LOCALE,
  formatInspectionNumber,
  formatInteger,
  formatQuantity,
  formatScalarDelta,
  formatShare,
  formatShareBigInt,
  MINUS_SIGN,
  resolveLocale,
  SHARE_DECIMALS
} from '../../../src/data/format.js';
import { formatTimeRange } from '../../../src/data/date-time.js';
import { formatNanoseconds } from '../../../src/families/hierarchy/model.js';
import {
  buildChartDataset,
  compileChart,
  compileProfile,
  compileTrace,
  createChartSpec,
  createProfileView,
  createTraceView,
  fieldRef,
  layoutChart,
  layoutProfile,
  type ChartDocument,
  type ResultSet
} from '../../../src/index.js';
import { legendReadings } from '../../../src/families/metrics/readings.js';

const measure = (text: string) => text.length * 6;
const ASCII_HYPHEN = '-';

describe('one number grammar: U+2212 minus, compact thresholds, locale, share precision & edge cases', () => {
  it('uses real Unicode minus (U+2212) and never ASCII hyphen across all negative formatters', () => {
    const samples = [
      formatInteger(-1234567n),
      formatInspectionNumber(-12345.678901),
      compactFormat(-1500),
      compactFormat(-43820),
      compactFormat(-1e12),
      compactFormat('-9007199254740993'),
      compactFormat(-0.000000001),
      formatQuantity('-4125.5'),
      formatQuantity('-4125.5', { divisor: '1', unit: 'MB', decimals: 1 }),
      formatQuantity('-1255', { divisor: '1000', unit: 's', decimals: 2 }),
      formatQuantity('-1', { divisor: '1000', unit: 's', decimals: 2 }),
      formatQuantity('-0.001', { divisor: '1', unit: 's', decimals: 2 }),
      formatShare(-0.084),
      formatShare(-0.0002),
      formatShareBigInt(-1n, 3n),
      formatScalarDelta('-0.084', { format: 'percent' }),
      formatScalarDelta('-18', { display: { divisor: '1', unit: 'ms', decimals: 0 } }),
      formatScalarDelta('-9007199254740993'),
      formatNanoseconds(-1_500_000n)
    ];

    for (const formatted of samples) {
      expect(formatted).toContain(MINUS_SIGN);
      expect(formatted).not.toContain(ASCII_HYPHEN);
    }

    expect(formatInteger(-1234567n)).toBe('−1,234,567');
    expect(formatInspectionNumber(-12345.678901)).toBe('−12,345.678901');
    expect(formatQuantity('-4125.5', { divisor: '1', unit: 'MB', decimals: 1 })).toBe(
      '−4,125.5 MB'
    );
    expect(formatQuantity('-0.001', { divisor: '1', unit: 's', decimals: 2 })).toBe('−<0.01 s');
    expect(formatNanoseconds(-1_500_000n)).toBe('−1.5 ms');
  });

  it('applies compact thresholds starting at 1e3, strips trailing .0, and promotes boundary rounding cleanly', () => {
    expect(compactFormat(0)).toBe('0');
    expect(compactFormat(999)).toBe('999');
    expect(compactFormat(1000)).toBe('1K');
    expect(compactFormat(1500)).toBe('1.5K');
    expect(compactFormat(-1500)).toBe('−1.5K');
    expect(compactFormat(10_000)).toBe('10K');
    expect(compactFormat(-20_000)).toBe('−20K');
    expect(compactFormat(43_820)).toBe('43.8K');
    expect(compactFormat(100_000)).toBe('100K');
    expect(compactFormat(999_499)).toBe('999K');
    expect(compactFormat(999_500)).toBe('1M');
    expect(compactFormat(1_000_000)).toBe('1M');
    expect(compactFormat(1_500_000)).toBe('1.5M');
    expect(compactFormat(10_000_000)).toBe('10M');
    expect(compactFormat(999_500_000)).toBe('1B');
    expect(compactFormat(1_000_000_000)).toBe('1B');
    expect(compactFormat(1_500_000_000)).toBe('1.5B');
    expect(compactFormat(999_500_000_000)).toBe('1.00e+12');
    expect(compactFormat(1e12)).toBe('1.00e+12');
    expect(compactFormat('9007199254740993')).toBe('9.01e+15');
    expect(compactFormat('-9007199254740993')).toBe('−9.01e+15');
    expect(compactFormat(0.000000001)).toBe('1.00e−9');
    expect(compactFormat(-0.000000001)).toBe('−1.00e−9');
    expect(compactFormat(10n ** 400n)).toBe('1.00e+400');
    expect(compactFormat(-(10n ** 400n))).toBe('−1.00e+400');
    expect(formatInspectionNumber(1234567)).toBe('1,234,567');
  });

  it('normalizes -0, NaN, Infinity, -Infinity, and sub-unit quantities consistently', () => {
    expect(compactFormat(-0)).toBe('0');
    expect(formatInspectionNumber(-0)).toBe('0');
    expect(formatQuantity('-0')).toBe('0');
    expect(formatQuantity(' -0 ')).toBe('0');
    expect(formatQuantity('-0.00')).toBe('0');
    expect(formatQuantity('-0', { divisor: '1000', unit: 's', decimals: 2 })).toBe('0.00 s');
    expect(formatQuantity('-0.00', { divisor: '1000', unit: 's', decimals: 2 })).toBe('0.00 s');
    expect(formatShare(-0)).toBe('0.0%');
    expect(formatScalarDelta('-0', { format: 'percent' })).toBe('0.0%');
    expect(formatScalarDelta('-0', { display: { divisor: '1', unit: 'ms', decimals: 1 } })).toBe(
      '0.0 ms'
    );

    expect(compactFormat(Number.NaN)).toBe('—');
    expect(compactFormat('NaN')).toBe('—');
    expect(compactFormat('not-a-number')).toBe('not-a-number');
    expect(compactFormat(Number.POSITIVE_INFINITY)).toBe('—');
    expect(compactFormat(Number.NEGATIVE_INFINITY)).toBe('—');
    expect(compactFormat('Infinity')).toBe('—');
    expect(compactFormat('-Infinity')).toBe('—');
    expect(formatInspectionNumber(Number.NaN)).toBe('—');
    expect(formatInspectionNumber(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatInspectionNumber(Number.NEGATIVE_INFINITY)).toBe('—');
    expect(formatQuantity('NaN')).toBe('—');
    expect(formatQuantity('Infinity')).toBe('—');
    expect(formatQuantity('-Infinity')).toBe('—');
    expect(formatQuantity('NaN', { divisor: '1', unit: 'ms', decimals: 1 })).toBe('—');
    expect(formatQuantity('Infinity', { divisor: '1', unit: 'ms', decimals: 1 })).toBe('—');
    expect(formatQuantity('-Infinity', { divisor: '1', unit: 'ms', decimals: 1 })).toBe('—');
    expect(formatShare(Number.NaN)).toBe('—');
    expect(formatShare(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatShare(Number.NEGATIVE_INFINITY)).toBe('—');
    expect(formatScalarDelta('NaN', { format: 'percent' })).toBe('—');
    expect(formatScalarDelta('Infinity', { format: 'percent' })).toBe('—');
    expect(formatScalarDelta('-Infinity', { format: 'percent' })).toBe('—');
    expect(formatScalarDelta('NaN')).toBe('—');
    expect(formatScalarDelta('Infinity')).toBe('—');
    expect(formatScalarDelta('-Infinity')).toBe('—');
  });

  it('enforces a deterministic en-US default locale and supports explicit BCP 47 overrides', () => {
    expect(DEFAULT_LOCALE).toBe('en-US');
    expect(resolveLocale(undefined)).toBe('en-US');
    expect(resolveLocale('de-de')).toBe('de-DE');
    expect(() => resolveLocale('not_a_valid_locale!!!')).toThrow(/options\.locale/);
    expect(() => resolveLocale('')).toThrow(/options\.locale/);

    // Compact fractions and tooltips share the exact same locale (never drifting to host OS locale).
    expect(compactFormat(1.5)).toBe('1.5');
    expect(compactFormat(1.5, 'de-DE')).toBe('1,5');
    expect(compactFormat(-1500, 'de-DE')).toBe('−1,5K');
    expect(formatInspectionNumber(-12345.67, 'de-DE')).toBe('−12.345,67');
    expect(formatInteger(-1234567n, 'de-DE')).toBe('−1.234.567');
    expect(formatQuantity('-4125.5', { divisor: '1', unit: 'MB', decimals: 1 }, 'de-DE')).toBe(
      '−4.125,5 MB'
    );
    expect(formatShare(0.514, SHARE_DECIMALS, 'de-DE')).toBe('51,4%');
    expect(formatShareBigInt(500n, 900n, SHARE_DECIMALS, 'de-DE')).toBe('55,6%');
    expect(formatScalarDelta('-0.084', { format: 'percent', locale: 'de-DE' })).toBe('−8,4%');
    expect(formatNanoseconds(1_500_000n, undefined, 'de-DE')).toBe('1,5 ms');
  });

  it('formats scalar deltas cleanly for percent, unit, plain integer, sub-unit, zero, and null inputs', () => {
    expect(formatScalarDelta(null)).toBe('—');
    expect(formatScalarDelta('0', { format: 'percent' })).toBe('0.0%');
    expect(formatScalarDelta('0.184', { format: 'percent' })).toBe('+18.4%');
    expect(formatScalarDelta('-0.084', { format: 'percent' })).toBe('−8.4%');
    expect(formatScalarDelta('0.0002', { format: 'percent' })).toBe('+<0.1%');
    expect(formatScalarDelta('-0.0002', { format: 'percent' })).toBe('−<0.1%');
    expect(formatScalarDelta('95', { display: { divisor: '1', unit: 'ms', decimals: 0 } })).toBe(
      '+95 ms'
    );
    expect(formatScalarDelta('-18', { display: { divisor: '1', unit: 'ms', decimals: 0 } })).toBe(
      '−18 ms'
    );
    expect(formatScalarDelta('1', { display: { divisor: '1000', unit: 's', decimals: 2 } })).toBe(
      '+<0.01 s'
    );
    expect(formatScalarDelta('-1', { display: { divisor: '1000', unit: 's', decimals: 2 } })).toBe(
      '−<0.01 s'
    );
    expect(formatScalarDelta('1234')).toBe('+1,234');
    expect(formatScalarDelta('-1234')).toBe('−1,234');
    expect(formatScalarDelta('0')).toBe('0');
  });

  it('uses an en dash (–) separator in formatTimeRange matching tooltip headers', () => {
    const range = formatTimeRange('2026-10-02T00:00:00Z', '2026-10-02T01:00:00Z', 'UTC');
    expect(range).toContain(' – ');
    expect(range).not.toContain('→');
  });
});

describe('cross-family number grammar integration', () => {
  it('uses the same display unit grammar on donut center total, slice tooltips, outer labels, and legend', () => {
    const data: ResultSet = {
      fields: [
        { name: 'Service', data_type: 'string' },
        { name: 'CPU Time', data_type: 'number' }
      ],
      rows: [
        ['query-engine', '6425.4'],
        ['ingest-worker', '4120.2'],
        ['compactor', '1954.4']
      ]
    };
    const dataset = buildChartDataset(data);
    const doc: ChartDocument = {
      version: 1,
      data,
      spec: createChartSpec(dataset, {
        displayType: 'pie',
        mapping: { kind: 'distribution', category: 'result-column-0', value: 'result-column-1' }
      }),
      options: {
        labels: 'auto',
        values: [
          { field: fieldRef(dataset, 'result-column-1'), divisor: '1000', unit: 's', decimals: 1 }
        ]
      }
    };
    const compiled = compileChart(doc);
    const scene = layoutChart(compiled, new Set(), 560, 260, measure, 'full');
    expect(scene.center?.value).toBe('12.5 s');
    expect(scene.interactions[0].tooltip.rows[0].value).toBe('6.4 s');
    expect(scene.interactions[0].tooltip.rows[1].value).toBe('51.4%');
    expect(scene.labels?.some((m) => m.kind === 'text' && m.text === 'query-engine 6.4 s')).toBe(
      true
    );
    expect(legendReadings(compiled, ['sum']).get('query-engine')).toEqual(['6.4 s']);

    // When all slices are hidden, center total still keeps the declared unit grammar.
    const empty = layoutChart(
      compiled,
      new Set(['query-engine', 'ingest-worker', 'compactor']),
      560,
      260,
      measure,
      'full'
    );
    expect(empty.center?.value).toBe('0.0 s');
  });

  it('unifies 1-decimal share precision across donut, treemap, and profile flame graphs', () => {
    const distData: ResultSet = {
      fields: [
        { name: 'Group', data_type: 'string' },
        { name: 'Weight', data_type: 'number' }
      ],
      rows: [
        ['a', '300'],
        ['b', '500'],
        ['c', '100']
      ]
    };
    const distDataset = buildChartDataset(distData);
    const donutDoc: ChartDocument = {
      version: 1,
      data: distData,
      spec: createChartSpec(distDataset, {
        displayType: 'pie',
        mapping: { kind: 'distribution', category: 'result-column-0', value: 'result-column-1' }
      })
    };
    const treemapDoc: ChartDocument = {
      version: 1,
      data: distData,
      spec: createChartSpec(distDataset, {
        displayType: 'treemap',
        mapping: { kind: 'distribution', category: 'result-column-0', value: 'result-column-1' }
      })
    };
    const donutScene = layoutChart(compileChart(donutDoc), new Set(), 500, 240, measure);
    const treemapScene = layoutChart(compileChart(treemapDoc), new Set(), 500, 240, measure);
    const profileView = createProfileView(
      compileProfile({
        version: 1,
        kind: 'profile',
        unit: 'samples',
        frames: [
          { id: 'root', name: 'main', selfWeight: '100' },
          { id: 'a', parentId: 'root', name: 'a', selfWeight: '300' },
          { id: 'b', parentId: 'root', name: 'b', selfWeight: '500' }
        ]
      })
    );

    const donutShareA = donutScene.interactions.find((i) => i.tooltip.title?.endsWith(': a'))!
      .tooltip.rows[1].value;
    const treemapShareA = treemapScene.interactions.find((i) => i.tooltip.title === 'a')!.tooltip
      .rows[1].value;
    const profileShareA = profileView.byId.get('a')!.interaction.tooltip.rows[2].value;
    const profileShareB = profileView.byId.get('b')!.interaction.tooltip.rows[2].value;

    expect(donutShareA).toBe('33.3%');
    expect(treemapShareA).toBe('33.3%');
    expect(profileShareA).toBe('33.3%');
    expect(profileShareB).toBe('55.6%');
  });

  it('propagates options.locale consistently across bar axes, data labels, tooltips, top-list, trace, and profile', () => {
    const data: ResultSet = {
      fields: [
        { name: 'Region', data_type: 'string' },
        { name: 'Net', data_type: 'number' }
      ],
      rows: [
        ['us-east', '-12450.5'],
        ['eu-west', '-1500'],
        ['ap-south', '1500']
      ]
    };
    const dataset = buildChartDataset(data);
    const barDoc: ChartDocument = {
      version: 1,
      data,
      spec: createChartSpec(dataset, {
        displayType: 'bar',
        mapping: { kind: 'axis', x: 'result-column-0', y: ['result-column-1'] }
      }),
      options: { labels: 'auto', stack: false, locale: 'de-DE' }
    };
    const barScene = layoutChart(compileChart(barDoc), new Set(), 640, 260, measure, 'full');
    expect(barScene.yTicks.some((t) => t.label.startsWith('−'))).toBe(true);
    expect(barScene.yTicks.every((t) => !t.label.includes(ASCII_HYPHEN))).toBe(true);
    expect(barScene.interactions[0].tooltip.rows[0].value).toBe('−12.450,5');
    expect(barScene.labels?.some((m) => m.kind === 'text' && m.text === '−12.450,5')).toBe(true);

    const topListDoc: ChartDocument = {
      version: 1,
      data,
      spec: createChartSpec(dataset, {
        displayType: 'top-list',
        mapping: { kind: 'distribution', category: 'result-column-0', value: 'result-column-1' }
      }),
      options: {
        locale: 'de-DE',
        values: [
          { field: fieldRef(dataset, 'result-column-1'), divisor: '1', unit: 'ms', decimals: 1 }
        ]
      }
    };
    const topScene = layoutChart(compileChart(topListDoc), new Set(), 560, 220, measure);
    expect(topScene.interactions[0].tooltip.rows[0].value).toBe('−12.450,5 ms');

    const profileView = createProfileView(
      compileProfile({
        version: 1,
        kind: 'profile',
        unit: 'samples',
        options: { locale: 'de-DE' },
        frames: [
          { id: 'root', name: 'main', selfWeight: '1000' },
          { id: 'a', parentId: 'root', name: 'work', selfWeight: '2000' }
        ]
      })
    );
    expect(profileView.byId.get('a')!.interaction.tooltip.rows[0].value).toBe('2.000 samples');
    expect(profileView.byId.get('a')!.interaction.tooltip.rows[2].value).toBe('66,7%');
    const profileScene = layoutProfile(profileView, 500, 180, measure);
    expect(profileScene.xTicks.some((t) => t.label === '3.000')).toBe(true);

    const traceView = createTraceView(
      compileTrace({
        version: 1,
        kind: 'trace',
        options: { locale: 'de-DE' },
        spans: [{ id: 's', name: 'op', startTimeNs: '0', endTimeNs: '1500000' }]
      })
    );
    expect(traceView.byId.get('s')!.interaction.tooltip.previewRows?.[0].value).toBe('1,5 ms');
    expect(traceView.byId.get('s')!.interaction.tooltip.rows[0].value).toBe(
      '1,5 ms (1.500.000 ns)'
    );
  });
});
