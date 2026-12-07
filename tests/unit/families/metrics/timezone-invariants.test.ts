import { describe, expect, it } from 'vitest';
import { compileChart, layoutChart, type ChartDocumentInput } from '../../../../src/index.js';
import { nearestInteraction } from '../../../../src/core/hit-test.js';
import { parseResultTimestamp } from '../../../../src/data/time.js';

const measure = (text: string) => text.length * 6;

describe('timezone-independent bucket alignment, gaps, annotations, and DST transitions', () => {
  it('aligns omitted bucket overhangs to actual non-UTC midnight bucket starts (UTC+8 16:00Z and UTC-3:30 03:30Z)', () => {
    const cases = [
      {
        name: 'Asia/Shanghai midnight hourly bucket (16:00Z)',
        startMs: Date.UTC(2026, 11, 6, 16, 0, 0),
        intervalMs: 3_600_000,
        gapOffsetMs: 10 * 60_000,
        gapLenMs: 25 * 60_000
      },
      {
        name: 'America/St_Johns midnight 30-minute bucket (03:30Z)',
        startMs: Date.UTC(2026, 11, 7, 3, 30, 0),
        intervalMs: 1_800_000,
        gapOffsetMs: 5 * 60_000,
        gapLenMs: 12 * 60_000
      }
    ];

    for (const tc of cases) {
      const b0 = tc.startMs;
      const b1 = b0 + tc.intervalMs;
      const b2 = b1 + tc.intervalMs;
      const gapStart = b1 + tc.gapOffsetMs;
      const gapEnd = gapStart + tc.gapLenMs;

      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'day', data_type: 'timestamp' },
            { name: 'events', data_type: 'number' }
          ],
          rows: [
            [new Date(b0).toISOString(), '100'],
            [new Date(b1).toISOString(), '200'],
            [new Date(b2).toISOString(), '150']
          ]
        },
        spec: { visualization: 'bar', encoding: { x: 'day', y: ['events'] } },
        semantics: {
          time: {
            kind: 'buckets',
            field: 'day',
            intervalMs: tc.intervalMs,
            coverage: 'complete',
            window: { start: b0, end: b2 + tc.intervalMs },
            gapIntervals: [{ start: gapStart, end: gapEnd, label: 'Collector outage' }]
          }
        }
      };

      const scene = layoutChart(compileChart(doc), new Set(), 720, 240, measure);
      const gaps = scene.gaps ?? [];
      // Expect exact 3 disjoint bands inside bucket 1: [b1, gapStart], [gapStart, gapEnd], [gapEnd, b2].
      expect(gaps, tc.name).toHaveLength(3);
      expect(gaps[0]).toMatchObject({ start: b1, end: gapStart, omitted: true });
      expect(gaps[1]).toMatchObject({ start: gapStart, end: gapEnd, label: 'Collector outage' });
      expect(gaps[1].omitted).toBeUndefined();
      expect(gaps[2]).toMatchObject({ start: gapEnd, end: b2, omitted: true });
      for (let i = 1; i < gaps.length; i++) {
        expect(gaps[i - 1].x + gaps[i - 1].width).toBeLessThanOrEqual(gaps[i].x + 1e-6);
      }
    }
  });

  it('handles DST spring-forward and fall-back transitions cleanly without NaN, duplicate x, or broken hit-testing', () => {
    const transitions = [
      {
        name: 'DST spring-forward (2026-03-08 America/New_York)',
        startMs: Date.UTC(2026, 2, 8, 5, 0, 0),
        hours: 6
      },
      {
        name: 'DST fall-back (2026-11-01 America/New_York)',
        startMs: Date.UTC(2026, 10, 1, 4, 0, 0),
        hours: 6
      }
    ];

    for (const tc of transitions) {
      const intervalMs = 3_600_000;
      const rows = Array.from({ length: tc.hours }, (_, i) => [
        new Date(tc.startMs + i * intervalMs).toISOString(),
        String(50 + i * 15)
      ]);
      const annTime = tc.startMs + 2 * intervalMs;
      const gapStart = tc.startMs + 3 * intervalMs;
      const gapEnd = tc.startMs + 4 * intervalMs;

      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'ts', data_type: 'timestamp' },
            { name: 'qps', data_type: 'number' }
          ],
          rows
        },
        spec: { visualization: 'line', encoding: { x: 'ts', y: ['qps'] } },
        options: {
          annotations: [{ time: annTime, kind: 'point', value: '80', label: 'DST boundary' }]
        },
        semantics: {
          time: {
            kind: 'buckets',
            field: 'ts',
            intervalMs,
            coverage: 'complete',
            window: { start: tc.startMs, end: tc.startMs + tc.hours * intervalMs },
            gapIntervals: [{ start: gapStart, end: gapEnd, label: 'Maintenance' }]
          }
        }
      };

      const scene = layoutChart(compileChart(doc), new Set(), 760, 260, measure);
      expect(scene.xTicks.length, `${tc.name}: xTicks`).toBeGreaterThan(0);
      for (let i = 1; i < scene.xTicks.length; i++) {
        expect(scene.xTicks[i].position, `${tc.name}: monotonic xTicks`).toBeGreaterThanOrEqual(
          scene.xTicks[i - 1].position
        );
      }

      const dataPoints = scene.interactions.filter((item) => item.key.startsWith('time:'));
      expect(dataPoints, `${tc.name}: non-gap data points`).toHaveLength(tc.hours - 1);
      for (let i = 1; i < dataPoints.length; i++) {
        expect(dataPoints[i].anchor.x, `${tc.name}: monotonic anchors`).toBeGreaterThan(
          dataPoints[i - 1].anchor.x
        );
      }

      const ann = scene.annotations?.[0];
      expect(ann, `${tc.name}: annotation present`).toBeDefined();
      const annHit = nearestInteraction(scene, { x: ann!.x, y: ann!.y });
      expect(annHit?.key, `${tc.name}: annotation hit`).toBe(ann!.key);

      const gap = scene.gaps?.[0];
      expect(gap, `${tc.name}: gap present`).toBeDefined();
      const gapHit = nearestInteraction(scene, {
        x: gap!.x + gap!.width / 2,
        y: scene.rect!.y + scene.rect!.height / 2
      });
      expect(gapHit?.key, `${tc.name}: gap hit`).toBe(gap!.key);
    }
  });

  it('parses ISO and SQL timestamps identically regardless of host TZ', () => {
    expect(parseResultTimestamp('2026-03-08T07:00:00Z')).toBe(Date.UTC(2026, 2, 8, 7, 0, 0));
    expect(parseResultTimestamp('2026-11-01 05:30:00+00:00')).toBe(Date.UTC(2026, 10, 1, 5, 30, 0));
    expect(parseResultTimestamp('2026-12-07T03:30:00-03:30')).toBe(Date.UTC(2026, 11, 7, 7, 0, 0));
    expect(parseResultTimestamp('2026-12-07T16:00:00+08:00')).toBe(Date.UTC(2026, 11, 7, 8, 0, 0));
  });
});
