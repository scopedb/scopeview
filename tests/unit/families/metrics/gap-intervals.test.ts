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
const hour = (h: number) => Date.parse(`2026-12-07T${String(h).padStart(2, '0')}:00:00Z`);

function timeDoc(
  rows: (string | null)[][],
  semantics: ChartDocumentInput['semantics'],
  visualization: 'line' | 'area' | 'bar' = 'line'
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
      visualization,
      encoding: { x: 'time', y: ['value'] }
    },
    semantics
  };
}

describe('time-series gapIntervals parsing, layout, and hit-testing', () => {
  it('sorts unsorted intervals, merges overlapping and adjacent intervals, and clips to window', () => {
    const doc = timeDoc(
      [
        ['2026-12-07T01:00:00Z', '10'],
        ['2026-12-07T06:00:00Z', '20']
      ],
      {
        time: {
          kind: 'points',
          field: 'time',
          window: { start: hour(1), end: hour(6) },
          gapIntervals: [
            // Unsorted + extends past window end
            { start: hour(5), end: hour(8), label: 'Tail outage' },
            // Completely outside window (dropped)
            { start: hour(9), end: hour(10), label: 'Outside' },
            // Adjacent to [hour(2), hour(3)] and overlapping with [hour(2)+1800_000, hour(4)]
            { start: hour(3), end: hour(4), label: 'Second half' },
            { start: hour(0), end: hour(2), label: 'Leading clip' },
            { start: hour(2), end: hour(3), label: 'GitHub outage' }
          ]
        }
      }
    );
    const parsed = parseChartDocument(doc);
    expect(parsed.semantics?.time?.gapIntervals).toEqual([
      // [hour(0), hour(2)] + [hour(2), hour(3)] + [hour(3), hour(4)] merged, then clipped to hour(1)
      { start: hour(1), end: hour(4), label: 'Leading clip' },
      // [hour(5), hour(8)] clipped to hour(6)
      { start: hour(5), end: hour(6), label: 'Tail outage' }
    ]);
  });

  it('rejects invalid gapIntervals entries at exact paths', () => {
    const base = (gapIntervals: unknown) =>
      timeDoc([['2026-12-07T01:00:00Z', '10']], {
        time: {
          kind: 'points',
          field: 'time',
          gapIntervals: gapIntervals as never
        }
      });
    expect(() => parseChartDocument(base([{ start: hour(3), end: hour(2) }]))).toThrow(
      'semantics.time.gapIntervals[0]'
    );
    expect(() => parseChartDocument(base([{ start: hour(2), end: hour(2) }]))).toThrow(
      'semantics.time.gapIntervals[0]'
    );
    expect(() => parseChartDocument(base([{ start: hour(1), end: hour(2), extra: true }]))).toThrow(
      'semantics.time.gapIntervals[0].extra'
    );
    expect(() => parseChartDocument(base('not-an-array'))).toThrow('semantics.time.gapIntervals');
  });

  it('keeps legacy documents without gapIntervals unchanged', () => {
    const compiled = compileChart(sample);
    const scene = layoutChart(compiled, new Set(), 640, 300, measure);
    expect(scene.gaps).toBeUndefined();
    expect(scene.marks.filter((m) => m.kind === 'path')).toHaveLength(4);
    expect(compiled.document.semantics).toBeUndefined();
  });

  it('breaks line and area paths across gaps in point mode without dropping to zero', () => {
    const doc = timeDoc(
      [
        ['2026-12-07T01:00:00Z', '10'],
        ['2026-12-07T02:00:00Z', '20'],
        ['2026-12-07T04:00:00Z', '30'],
        ['2026-12-07T05:00:00Z', '40']
      ],
      {
        time: {
          kind: 'points',
          field: 'time',
          window: { start: hour(1), end: hour(5) },
          gapIntervals: [{ start: hour(2), end: hour(4), label: '无数据' }]
        }
      },
      'line'
    );
    const scene = layoutChart(compileChart(doc), new Set(), 640, 260, measure);
    const paths = scene.marks.filter((m) => m.kind === 'path');
    expect(paths).toHaveLength(2);
    expect(scene.gaps).toHaveLength(1);
    expect(scene.gaps![0].label).toBe('无数据');

    // Area chart also breaks into two filled polygons + two top strokes (4 paths total).
    const areaScene = layoutChart(
      compileChart({ ...doc, spec: { ...doc.spec, visualization: 'area' } }),
      new Set(),
      640,
      260,
      measure
    );
    expect(areaScene.marks.filter((m) => m.kind === 'path')).toHaveLength(4);
  });

  it('omits buckets that even partially overlap a declared gap rather than drawing half a bucket', () => {
    // 1-hour buckets at 01:00, 02:00, 03:00, 04:00; gap [02:30, 03:30] partially overlaps BOTH 02:00 and 03:00 buckets.
    const doc = timeDoc(
      [
        ['2026-12-07T01:00:00Z', '10'],
        ['2026-12-07T02:00:00Z', '25'],
        ['2026-12-07T03:00:00Z', '35'],
        ['2026-12-07T04:00:00Z', '15']
      ],
      {
        time: {
          kind: 'buckets',
          field: 'time',
          intervalMs: 3_600_000,
          coverage: 'complete',
          window: { start: hour(1), end: hour(5) },
          gapIntervals: [{ start: hour(2) + 1_800_000, end: hour(3) + 1_800_000 }]
        }
      },
      'line'
    );
    const lineScene = layoutChart(compileChart(doc), new Set(), 640, 260, measure);
    // Only 01:00 and 04:00 survive; both are isolated single points (circles + single-point M paths, zero connecting L segments).
    const linePaths = lineScene.marks.filter((m) => m.kind === 'path');
    expect(linePaths).toHaveLength(2);
    expect(linePaths.every((m) => !m.d.includes('L'))).toBe(true);
    expect(lineScene.marks.filter((m) => m.kind === 'circle')).toHaveLength(2);
    // Gap [02:30, 03:30] plus lighter omitted-bucket overhangs [02:00, 02:30] and [03:30, 04:00].
    expect(lineScene.gaps).toHaveLength(3);
    expect(lineScene.gaps!.map((g) => [g.omitted ?? false, g.label])).toEqual([
      [true, 'Omitted (overlaps gap)'],
      [false, 'No data'],
      [true, 'Omitted (overlaps gap)']
    ]);
    const overhangHit = nearestInteraction(lineScene, {
      x: lineScene.gaps![0].x + lineScene.gaps![0].width / 2,
      y: lineScene.gaps![0].y + lineScene.gaps![0].height / 2
    });
    expect(overhangHit?.tooltip.title).toBe('Omitted (overlaps gap)');

    // Bar chart also omits partially overlapping buckets (only 2 bars, not 4).
    const barScene = layoutChart(
      compileChart({ ...doc, spec: { ...doc.spec, visualization: 'bar' } }),
      new Set(),
      640,
      260,
      measure
    );
    expect(barScene.marks.filter((m) => m.kind === 'rect')).toHaveLength(2);
  });

  it('retains both partial shading and gap bands when they overlap, and returns the gap tooltip on hover', () => {
    const doc = timeDoc(
      [
        ['2026-12-07T01:00:00Z', '10'],
        ['2026-12-07T02:00:00Z', '20'],
        ['2026-12-07T05:00:00Z', '30']
      ],
      {
        time: {
          kind: 'buckets',
          field: 'time',
          intervalMs: 3_600_000,
          coverage: 'complete',
          window: { start: hour(1), end: hour(6) },
          completeThrough: hour(4),
          gapIntervals: [{ start: hour(3), end: hour(5), label: 'Collector paused' }]
        }
      },
      'line'
    );
    const scene = layoutChart(compileChart(doc), new Set(), 640, 260, measure);
    expect(scene.partial).toBeDefined();
    expect(scene.gaps).toHaveLength(1);
    const band = scene.gaps![0];

    // Hovering inside the gap returns the gap label, NOT the nearest data point!
    const hitInside = nearestInteraction(scene, {
      x: band.x + band.width / 2,
      y: band.y + band.height / 2
    });
    expect(hitInside).not.toBeNull();
    expect(hitInside!.key).toBe(band.key);
    expect(hitInside!.sources).toEqual([]);
    expect(hitInside!.tooltip.title).toBe('Collector paused');
    expect(hitInside!.tooltip.rows).toEqual([]);

    // Hovering on a real bucket outside the gap returns that bucket's reading normally.
    const firstData = scene.interactions[0];
    const hitData = nearestInteraction(scene, {
      x: firstData.anchor.x,
      y: band.y + band.height / 2
    });
    expect(hitData?.key).toBe(firstData.key);
    expect(hitData?.tooltip.rows[0].value).toBe('10');
  });

  it('handles edge cases: all-gap empty rows, single point, negative/extreme values, and long labels', () => {
    const allGap = timeDoc([], {
      time: {
        kind: 'points',
        field: 'time',
        window: { start: hour(1), end: hour(5) },
        gapIntervals: [
          {
            start: hour(1),
            end: hour(5),
            label: 'VeryLongCollectorOutageDescription_超长缺口标签边界测试'
          }
        ]
      }
    });
    const allGapScene = layoutChart(compileChart(allGap), new Set(), 390, 220, measure);
    expect(allGapScene.gaps).toHaveLength(1);
    expect(allGapScene.yTicks).toEqual([]);
    expect(allGapScene.interactions).toHaveLength(0);
    const hit = nearestInteraction(allGapScene, {
      x: allGapScene.gaps![0].x + allGapScene.gaps![0].width / 2,
      y: allGapScene.gaps![0].y + allGapScene.gaps![0].height / 2
    });
    expect(hit?.tooltip.title).toBe('VeryLongCollectorOutageDescription_超长缺口标签边界测试');

    const extreme = timeDoc(
      [
        ['2026-12-07T01:00:00Z', '-1000000000000'],
        ['2026-12-07T05:00:00Z', '1000000000000']
      ],
      {
        time: {
          kind: 'points',
          field: 'time',
          window: { start: hour(1), end: hour(5) },
          gapIntervals: [{ start: hour(2), end: hour(4) }]
        }
      }
    );
    const extremeScene = layoutChart(compileChart(extreme), new Set(), 640, 260, measure);
    const extremePaths = extremeScene.marks.filter((m) => m.kind === 'path');
    expect(extremePaths).toHaveLength(2);
    expect(extremePaths.every((m) => !m.d.includes('L'))).toBe(true);
    expect(extremeScene.marks.filter((m) => m.kind === 'circle')).toHaveLength(2);
  });
});
