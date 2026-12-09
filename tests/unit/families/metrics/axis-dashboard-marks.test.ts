import { describe, expect, it } from 'vitest';
import type { ChartScene, SceneMark } from '../../../../src/core/scene.js';
import {
  type ChartDocumentInput,
  compileChart,
  parseChartDocument
} from '../../../../src/families/metrics/document.js';
import { layoutChart } from '../../../../src/families/metrics/layout.js';
import { createChartSpec } from '../../../../src/families/metrics/spec.js';

const measure = (text: string) => text.length * 6;
const minute = (m: number) => Date.parse('2026-12-07T00:00:00Z') + m * 60_000;
const iso = (m: number) => new Date(minute(m)).toISOString();
const layout = (doc: ChartDocumentInput, axes?: 'full' | 'minimal', hidden = new Set<string>()) =>
  layoutChart(compileChart(doc), hidden, 640, 300, measure, axes);
const paths = (scene: ChartScene) =>
  scene.marks.filter((m): m is Extract<SceneMark, { kind: 'path' }> => m.kind === 'path');
const rects = (scene: ChartScene) =>
  scene.marks.filter((m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect');
const texts = (scene: ChartScene) =>
  (scene.labels ?? []).filter((m): m is Extract<SceneMark, { kind: 'text' }> => m.kind === 'text');

function grouped(
  rows: (string | null)[][],
  options: ChartDocumentInput['options'] = {},
  visualization: 'bar' | 'area' | 'line' = 'bar'
): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'time', data_type: 'timestamp' },
        { name: 'service', data_type: 'string' },
        { name: 'requests', data_type: 'number' }
      ],
      rows
    },
    spec: { visualization, encoding: { x: 'time', y: ['requests'], series: 'service' } },
    options
  };
}

function measures(
  options: ChartDocumentInput['options'] = {},
  encoding: Record<string, unknown> = {},
  visualization: 'bar' | 'line' = 'line'
): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'time', data_type: 'timestamp' },
        { name: 'requests', data_type: 'number' },
        { name: 'error_rate', data_type: 'number' },
        { name: 'requests_prev_7d', data_type: 'number' },
        { name: 'p5', data_type: 'number' },
        { name: 'p95', data_type: 'number' }
      ],
      rows: [
        [iso(0), '1420', '0.5', '980', '10', '30'],
        [iso(1), '880', '1.5', '1000', '12', '34'],
        [iso(2), '5', '2.5', '0', null, '40'],
        [iso(3), '900', '0.25', '900', '14', '38']
      ]
    },
    spec: { visualization, encoding: { x: 'time', y: ['requests'], ...encoding } },
    options
  } as ChartDocumentInput;
}

const services = [
  ['api', '100'],
  ['web', '60'],
  ['db', '-30'],
  ['cache', '5'],
  ['queue', '2']
];
const serviceRows = [0, 1].flatMap((m) =>
  services.map(([name, value]) => [iso(m), name, String(Number(value) + m)])
);

describe('dashboard axis options parsing', () => {
  it('accepts the new options and rejects invalid shapes with precise paths', () => {
    const doc = parseChartDocument(
      measures(
        {
          stack: 'percent',
          seriesOrder: ['requests'],
          thresholds: [{ value: '100', to: '200', label: 'SLO', tone: 'danger' }],
          seriesMarks: { requests: 'bar' },
          compare: [{ field: 'requests', baseline: 'requests_prev_7d', label: 'vs -7d' }],
          annotations: [{ time: iso(1), endTime: iso(2), label: 'Incident' }]
        },
        { bands: [{ low: 'p5', high: 'p95', label: 'p5–p95' }] }
      )
    );
    expect(doc.options?.stack).toBe('percent');
    expect(doc.options?.annotations?.[0].endTime).toBe(iso(2));
    expect(doc.options?.compare?.[0].baseline.name).toBe('requests_prev_7d');
    const invalid: [ChartDocumentInput['options'], string][] = [
      [{ seriesLimit: { max: 0 } }, 'options.seriesLimit.max'],
      [{ seriesLimit: { max: 51 } }, 'options.seriesLimit.max'],
      [{ seriesOrder: Array(65).fill('a') }, 'options.seriesOrder'],
      [{ thresholds: [{ value: '5', to: '5' }] }, 'options.thresholds[0].to'],
      [{ thresholds: [{ value: 'x' }] }, 'options.thresholds[0].value'],
      [{ thresholds: [{ value: '1', tone: 'loud' as never }] }, 'options.thresholds[0].tone'],
      [{ seriesMarks: { requests: 'pie' as never } }, 'options.seriesMarks.requests'],
      [{ annotations: [{ time: iso(2), endTime: iso(1) }] }, 'options.annotations[0].endTime'],
      [{ stack: 'yes' as never }, 'options.stack']
    ];
    for (const [options, path] of invalid)
      expect(() => parseChartDocument(measures(options))).toThrow(path);
    expect(() =>
      parseChartDocument({
        ...grouped(serviceRows),
        spec: {
          visualization: 'line',
          encoding: { x: 'time', y: ['requests'], series: 'service', y2: ['requests'] }
        }
      } as ChartDocumentInput)
    ).toThrow('spec.encoding.y2');
    expect(() => parseChartDocument(measures({}, { y2: ['requests'] }))).toThrow(
      'spec.encoding.y2'
    );
    expect(() => compileChart(measures({ stack: 'percent' }, { y2: ['error_rate'] }))).toThrow(
      'options.stack'
    );
    expect(() =>
      compileChart(measures({ compare: [{ field: 'error_rate', baseline: 'p5' }] }))
    ).toThrow('options.compare[0].field');
  });

  it('round-trips secondary axes and bands through resolved mappings', () => {
    const compiled = compileChart(
      measures({}, { y2: ['error_rate'], bands: [{ low: 'p5', high: 'p95' }] })
    );
    const mapping = compiled.config.mapping;
    expect(mapping.kind === 'axis' && mapping.y.length).toBe(2);
    const spec = createChartSpec(compiled.dataset, compiled.config);
    expect(spec.encoding).toMatchObject({
      y: [{ name: 'requests' }],
      y2: [{ name: 'error_rate' }],
      bands: [{ low: { name: 'p5' }, high: { name: 'p95' } }]
    });
  });
});

describe('series order and residual folding', () => {
  it('orders listed series first and keeps the natural order for the rest', () => {
    const { series } = compileChart(grouped(serviceRows, { seriesOrder: ['queue', 'db'] }));
    expect(series.map((s) => s.name)).toEqual(['queue', 'db', 'api', 'web', 'cache']);
  });

  it('keeps the largest series by absolute total and folds the rest into Other', () => {
    const compiled = compileChart(grouped(serviceRows, { seriesLimit: { max: 3 } }));
    expect(compiled.series.map((s) => s.name)).toEqual(['api', 'web', 'db', 'Other']);
    const other = compiled.series.at(-1)!;
    expect(other.color).toBe('var(--color-chart-semantic-unknown)');
    expect(new Set(compiled.series.slice(0, 3).map((s) => s.color)).size).toBe(3);
    const scene = layout(grouped(serviceRows, { seriesLimit: { max: 3 } }));
    const reading = scene.interactionByKey.get(`time:${minute(1)}`)!;
    expect(reading.tooltip.rows.map((r) => [r.label, r.value])).toEqual([
      ['api', '101'],
      ['web', '61'],
      ['db', '−29'],
      ['Other', '9']
    ]);
    expect(reading.sources).toHaveLength(5);
    expect(reading.sources.every((row) => row[1] !== 'Other')).toBe(true);
  });

  it('honors seriesOrder priority, custom labels and color overrides when folding', () => {
    const { series } = compileChart(
      grouped(serviceRows, {
        seriesOrder: ['queue'],
        seriesLimit: { max: 2, otherLabel: 'Rest' },
        colors: { Rest: '#888888' }
      })
    );
    expect(series.map((s) => [s.name, s.name === 'Rest' ? s.color : ''])).toEqual([
      ['queue', ''],
      ['api', ''],
      ['Rest', '#888888']
    ]);
  });

  it('leaves charts at or under the limit unchanged', () => {
    const base = compileChart(grouped(serviceRows));
    const limited = compileChart(grouped(serviceRows, { seriesLimit: { max: 5 } }));
    expect(limited.series).toEqual(base.series);
    expect(limited.axisModel?.rows).toEqual(base.axisModel?.rows);
  });
});

describe('percent stacks', () => {
  const rows = [
    [iso(0), 'a', '30'],
    [iso(0), 'b', '70'],
    [iso(1), 'a', '1'],
    [iso(1), 'b', '3']
  ];

  it('normalizes each position to 100 with exact readings and shares', () => {
    const scene = layout(grouped(rows, { stack: 'percent' }));
    expect(scene.yTicks.at(-1)?.label).toBe('100%');
    expect(layout(grouped(rows, { stack: 'percent' }), 'minimal').yTicks.at(-1)?.label).toBe(
      '100%'
    );
    const reading = scene.interactionByKey.get(`time:${minute(0)}`)!;
    expect(reading.tooltip.rows.map((r) => r.value)).toEqual(['30 (30.0%)', '70 (70.0%)']);
    expect(reading.tooltip.summary?.value).toBe('100');
    const r = scene.rect!;
    for (const m of [0, 1]) {
      const bars = rects(scene).filter((b) => b.key === `time:${minute(m)}`);
      const total = bars.reduce((sum, b) => sum + b.height, 0);
      expect(total).toBeCloseTo(r.height, 0);
    }
  });

  it('keeps visible series summing to 100 when a series is hidden', () => {
    const scene = layout(grouped(rows, { stack: 'percent' }, 'area'), 'full', new Set(['a']));
    const reading = scene.interactionByKey.get(`time:${minute(1)}`)!;
    expect(reading.tooltip.rows.map((r) => r.value)).toEqual(['3 (100.0%)']);
  });
});

describe('range annotations and thresholds', () => {
  it('shades a range annotation beneath data with dashed boundaries and an interval reading', () => {
    const scene = layout(
      measures({
        annotations: [{ time: iso(1), endTime: iso(2), label: 'Incident', description: 'DB' }]
      })
    );
    const band = scene.marks[0] as Extract<SceneMark, { kind: 'rect' }>;
    expect(band).toMatchObject({
      kind: 'rect',
      fill: 'color-mix(in srgb, var(--color-chart-annotation) 12%, transparent)'
    });
    expect(band.width).toBeGreaterThan(0);
    expect(paths(scene).some((p) => p.dash?.join() === '4,3')).toBe(true);
    const interaction = scene.interactionByKey.get('annotation:0')!;
    expect(interaction.time).toEqual({ start: minute(1), end: minute(2) });
    expect(interaction.tooltip.title).toBe('Incident');
    expect(interaction.tooltip.context).toContain('–');
    expect(interaction.tooltip.rows).toEqual([{ label: 'Note', value: 'DB' }]);
    expect(scene.annotations?.[0].x).toBeCloseTo(band.x);
  });

  it('draws threshold rules, bands and labels and keeps them inside the value domain', () => {
    const scene = layout(
      measures({
        thresholds: [
          { value: '2000', label: 'Capacity', tone: 'danger' },
          { value: '100', to: '300', tone: 'warning' }
        ]
      })
    );
    const rule = paths(scene).find((p) => p.stroke === 'var(--color-chart-semantic-error-line)')!;
    expect(rule).toMatchObject({ dash: [4, 3], strokeWidth: 1.25 });
    expect(scene.marks.at(-1)).toBe(paths(scene).at(-1));
    expect(
      rects(scene).some(
        (m) =>
          m.fill === 'color-mix(in srgb, var(--color-chart-semantic-warning-line) 10%, transparent)'
      )
    ).toBe(true);
    const label = texts(scene).find((t) => t.text === 'Capacity')!;
    expect(label).toMatchObject({ align: 'end', fill: 'var(--color-chart-semantic-error-line)' });
    expect(label.y).toBeGreaterThanOrEqual(scene.rect!.y);
    expect(scene.yTicks.map((t) => t.label)).toContain('2K');
  });
});

describe('secondary axes, combo marks, bands and baselines', () => {
  it('projects y2 series on a right axis with combo bar and line marks', () => {
    const single = layout(measures({}, {}, 'bar'));
    const scene = layout(
      measures({ seriesMarks: { error_rate: 'line' } }, { y2: ['error_rate'] }, 'bar')
    );
    expect(scene.rect!.width).toBeLessThan(single.rect!.width);
    expect(rects(scene).filter((m) => m.key?.startsWith('time:'))).toHaveLength(4);
    const line = paths(scene).find((p) => p.series === 'error_rate')!;
    expect(line.stroke).toBeDefined();
    const right = texts(scene).filter((t) => t.align === 'start');
    expect(right.length).toBeGreaterThan(1);
    expect(right.every((t) => t.x > scene.rect!.x + scene.rect!.width)).toBe(true);
    const top = right.reduce((a, b) => (a.y < b.y ? a : b));
    expect(Number(top.text)).toBeGreaterThanOrEqual(2.5);
    const report = layout(
      measures({ seriesMarks: { error_rate: 'line' } }, { y2: ['error_rate'] }, 'bar'),
      'minimal'
    );
    expect(texts(report).filter((t) => t.align === 'start')).toHaveLength(3);
    const reading = scene.interactionByKey.get(`time:${minute(2)}`)!;
    expect(reading.tooltip.rows.map((r) => r.value)).toEqual(['5', '2.5']);
    expect(reading.tooltip.summary).toBeUndefined();
    expect(reading.points.map((p) => p.series)).toEqual(['error_rate']);
    // The error rate peak reaches the top of its own axis instead of the requests axis.
    const peak = reading.points[0].y;
    expect(peak).toBeLessThan(scene.rect!.y + scene.rect!.height / 2);
  });

  it('paints quantile envelopes beneath data and reads their range', () => {
    const scene = layout(measures({}, { bands: [{ low: 'p5', high: 'p95', label: 'p5–p95' }] }));
    const band = paths(scene).find((p) => p.opacity === 0.16)!;
    expect(band).toMatchObject({ fill: 'var(--color-chart-series-1)' });
    expect(band.d.endsWith('Z')).toBe(true);
    expect(scene.marks.indexOf(band)).toBeLessThan(
      scene.marks.findIndex((m) => m.kind === 'path' && m.series === 'requests')
    );
    const rows = scene.interactionByKey.get(`time:${minute(0)}`)!.tooltip.rows;
    expect(rows.at(-1)).toMatchObject({ label: 'p5–p95', value: '10 – 30' });
    expect(
      scene.interactionByKey.get(`time:${minute(2)}`)!.tooltip.rows.map((r) => r.label)
    ).toEqual(['requests']);
  });

  it('draws a dashed ghost baseline and reads signed deltas', () => {
    const scene = layout(
      measures({ compare: [{ field: 'requests', baseline: 'requests_prev_7d', label: 'vs -7d' }] })
    );
    const series = compileChart(measures()).series[0];
    const ghost = paths(scene).find((p) => p.dash?.join() === '4,4')!;
    expect(ghost).toMatchObject({
      stroke: series.lineColor,
      strokeWidth: 1.5,
      opacity: 0.65,
      series: 'requests'
    });
    const delta = (m: number) =>
      scene.interactionByKey.get(`time:${minute(m)}`)!.tooltip.rows[1].value;
    expect(scene.interactionByKey.get(`time:${minute(0)}`)!.tooltip.rows[1].label).toBe('vs -7d');
    expect(delta(0)).toBe('980 (▲ +44.9%)');
    expect(delta(1)).toBe('1,000 (▼ −12.0%)');
    expect(delta(2)).toBe('0 (▲ +5)');
    expect(delta(3)).toBe('900 (0.0%)');
  });

  it('keeps existing scenes unchanged without the new options', () => {
    const before = layout(measures());
    expect(before.labels ?? []).toEqual([]);
    expect(paths(before)).toHaveLength(1);
  });
});
