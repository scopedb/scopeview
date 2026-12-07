import { describe, expect, it } from 'vitest';
import {
  compileChart,
  parseChartDocument,
  type ChartDocumentInput
} from '../../../../src/families/metrics/document.js';
import { layoutChart } from '../../../../src/families/metrics/layout.js';
import { nearestInteraction } from '../../../../src/core/hit-test.js';
import sample from '../../../../examples/requests.json';

const measure = (text: string) => text.length * 6;
const minute = (m: number) => Date.parse('2026-12-07T00:00:00Z') + m * 60_000;

function baseDoc(
  rows: (string | null)[][],
  annotations?: NonNullable<ChartDocumentInput['options']>['annotations']
): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'time', data_type: 'timestamp' },
        { name: 'value', data_type: 'number' }
      ],
      rows
    },
    spec: {
      visualization: 'line',
      encoding: { x: 'time', y: ['value'] }
    },
    ...(annotations === undefined ? {} : { options: { annotations } })
  };
}

describe('time-series event annotations', () => {
  it('validates annotation timestamps, kinds, numeric values, and safe paint tokens', () => {
    const valid = parseChartDocument(
      baseDoc(
        [
          ['2026-12-07T00:00:00Z', '10'],
          ['2026-12-07T00:10:00Z', '20']
        ],
        [
          { time: '2026-12-07T00:05:00Z', label: 'Deploy', description: 'v1.4' },
          {
            time: minute(7),
            kind: 'point',
            value: '18',
            label: 'BKB',
            color: 'var(--color-chart-semantic-error-line)'
          }
        ]
      )
    );
    expect(valid.options?.annotations).toHaveLength(2);

    expect(() =>
      parseChartDocument(baseDoc([['2026-12-07T00:00:00Z', '10']], [{ time: 'not-a-date' }]))
    ).toThrow('options.annotations[0].time');
    expect(() =>
      parseChartDocument(
        baseDoc([['2026-12-07T00:00:00Z', '10']], [{ time: minute(0), kind: 'band' as never }])
      )
    ).toThrow('options.annotations[0].kind');
    expect(() =>
      parseChartDocument(
        baseDoc([['2026-12-07T00:00:00Z', '10']], [{ time: minute(0), value: 'abc' }])
      )
    ).toThrow('options.annotations[0].value');
    expect(() =>
      parseChartDocument(
        baseDoc(
          [['2026-12-07T00:00:00Z', '10']],
          [{ time: minute(0), color: 'url(https://evil.example/a)' }]
        )
      )
    ).toThrow('options.annotations[0].color');
    // Annotation color reuses the shared palette allowlist (rejects legacy --color-text-danger / --color-chart-warning).
    expect(() =>
      parseChartDocument(
        baseDoc(
          [['2026-12-07T00:00:00Z', '10']],
          [{ time: minute(0), color: 'var(--color-text-danger)' }]
        )
      )
    ).toThrow('options.annotations[0].color');
    expect(() =>
      parseChartDocument(
        baseDoc([['2026-12-07T00:00:00Z', '10']], [{ time: minute(0), extra: true } as never])
      )
    ).toThrow('options.annotations[0].extra');
  });

  it('leaves legacy documents without annotations completely unchanged', () => {
    const compiled = compileChart(sample);
    const scene = layoutChart(compiled, new Set(), 640, 300, measure);
    expect(scene.annotations).toBeUndefined();
    expect(scene.marks.filter((m) => m.kind === 'path')).toHaveLength(4);
  });

  it('projects line and point markers sorted by x, omits out-of-range events, and resolves hover tooltips', () => {
    const doc = baseDoc(
      [
        ['2026-12-07T00:00:00Z', '10'],
        ['2026-12-07T00:05:00Z', '50'],
        ['2026-12-07T00:10:00Z', '20']
      ],
      [
        {
          time: '2026-12-07T00:08:00Z',
          kind: 'point',
          value: '35',
          label: 'Spike',
          description: 'Cache miss'
        },
        { time: '2026-12-07T00:02:00Z', kind: 'line', label: 'Deploy', description: 'Rollout v2' },
        { time: '2026-12-07T00:30:00Z', label: 'Out of window' }
      ]
    );
    const scene = layoutChart(compileChart(doc), new Set(), 640, 260, measure);
    expect(scene.annotations).toHaveLength(2);
    // Sorted ascending by x
    expect(scene.annotations!.map((a) => a.label)).toEqual(['Deploy', 'Spike']);
    expect(scene.annotations![0].x).toBeLessThan(scene.annotations![1].x);

    const lineHit = nearestInteraction(scene, {
      x: scene.annotations![0].x,
      y: scene.rect!.y + 10
    });
    expect(lineHit?.tooltip.title).toBe('Deploy');
    expect(lineHit?.tooltip.rows).toEqual([{ label: 'Note', value: 'Rollout v2' }]);
    expect(lineHit?.sources).toEqual([]);

    const pointHit = nearestInteraction(scene, {
      x: scene.annotations![1].x + 2,
      y: scene.annotations![1].y - 2
    });
    expect(pointHit?.tooltip.title).toBe('Spike');
    expect(pointHit?.tooltip.rows).toEqual([{ label: 'Note', value: 'Cache miss' }]);
  });

  it('hits every clustered annotation at the same timestamp, keeps nearby data points hoverable, and includes annotations in keyboard navigation', () => {
    const doc = baseDoc(
      [
        ['2026-12-07T00:00:00Z', '0'],
        ['2026-12-07T00:05:00Z', '50'],
        ['2026-12-07T00:10:00Z', '100']
      ],
      [
        // 6 point annotations stacked vertically at the exact same timestamp
        ...Array.from({ length: 6 }, (_, i) => ({
          time: '2026-12-07T00:05:00Z',
          kind: 'point' as const,
          value: String(10 + i * 16),
          label: `Cluster-${i}`,
          description: `Item ${i}`
        })),
        // Vertical line annotation directly on top of the 00:05 data point
        { time: '2026-12-07T00:05:00Z', kind: 'line' as const, label: 'DeployLine' }
      ]
    );
    const scene = layoutChart(compileChart(doc), new Set(), 640, 260, measure);
    expect(scene.annotations).toHaveLength(7);

    // Every one of the 6 clustered point annotations must be reachable by hover.
    for (let i = 0; i < 6; i++) {
      const ann = scene.annotations!.find((a) => a.label === `Cluster-${i}`)!;
      const hit = nearestInteraction(scene, { x: ann.x, y: ann.y });
      expect(hit?.tooltip.title).toBe(`Cluster-${i}`);
    }

    // Hovering the vertical line in the top header band hits the line annotation.
    const lineAnn = scene.annotations!.find((a) => a.label === 'DeployLine')!;
    expect(nearestInteraction(scene, { x: lineAnn.x, y: scene.rect!.y + 8 })?.tooltip.title).toBe(
      'DeployLine'
    );

    // Hovering at the same x below the header band (away from point annotations) hits the data point, not the line.
    const dataTarget = scene.interactions.find((i) => i.key === `time:${minute(5)}`)!;
    const dataHit = nearestInteraction(scene, {
      x: dataTarget.anchor.x + 3,
      y: scene.rect!.y + scene.rect!.height - 2
    });
    expect(dataHit?.key).toBe(`time:${minute(5)}`);

    // Annotations are included in model.interactions so keyboard users can focus and read them.
    const annKeys = scene.interactions.filter((i) => i.key.startsWith('annotation:'));
    expect(annKeys).toHaveLength(7);
  });

  it('handles 10,000 time-series points + 200 annotations within budget', () => {
    const start = Date.parse('2026-12-07T00:00:00Z');
    const rows: [string, string][] = Array.from({ length: 10_000 }, (_, i) => [
      new Date(start + i * 1000).toISOString(),
      String(Math.round(100 + Math.sin(i / 50) * 80))
    ]);
    const annotations = Array.from({ length: 200 }, (_, i) => ({
      time: start + (i + 1) * 49_000,
      kind: (i % 2 === 0 ? 'line' : 'point') as 'line' | 'point',
      value: String(100 + (i % 5) * 15),
      label: `Event ${i + 1}`,
      description: `Marker #${i + 1}`
    }));
    const t0 = performance.now();
    const compiled = compileChart(baseDoc(rows, annotations));
    const scene = layoutChart(compiled, new Set(), 960, 300, measure);
    const elapsedMs = performance.now() - t0;

    expect(scene.annotations).toHaveLength(200);
    expect(scene.interactions).toHaveLength(10_200);
    expect(elapsedMs).toBeLessThan(1000);
  });
});
