import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileChart, layoutChart, type ChartDocumentInput } from '../../../../src/index.js';
import { donutLeaderWidth } from '../../../../src/theme/visual-tokens.js';

const measure = (text: string) => text.length * 6;
const POLYLINE_RE =
  /^M(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)L(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)L(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;

function donutDoc(rows: (string | null)[][]): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'service', data_type: 'string' },
        { name: 'requests', data_type: 'number' }
      ],
      rows
    },
    spec: {
      visualization: 'pie',
      encoding: { category: 'service', value: 'requests' }
    },
    options: { labels: 'auto' }
  };
}

describe('donut bent-polyline leader lines', () => {
  it('emits 2-segment bent elbow polylines with 0.75px leader stroke and horizontal tails', () => {
    const doc = donutDoc([
      ['query-engine', '428'],
      ['ingest-worker', '192'],
      ['compactor', '84'],
      ['scheduler', '26'],
      ['gc-sweep', '18'],
      ['wal-flush', '14'],
      ['meta-sync', '11'],
      ['auth-proxy', '36']
    ]);
    const scene = layoutChart(compileChart(doc), new Set(), 580, 290, measure, 'full');
    const labels = scene.labels ?? [];
    const leaders = labels.filter((m) => m.kind === 'path');
    const texts = labels.filter((m) => m.kind === 'text');

    expect(donutLeaderWidth).toBe(0.75);
    expect(leaders).toHaveLength(8);
    expect(texts).toHaveLength(8);

    const cx = 580 / 2;
    const cy = 290 / 2;
    const radius = Math.min(290 * 0.35, 580 * 0.28);

    const bySide: Record<'left' | 'right', { startY: number; y: number }[]> = {
      left: [],
      right: []
    };

    for (let i = 0; i < leaders.length; i++) {
      const leader = leaders[i];
      const text = texts[i];
      expect(leader.fill).toBe('none');
      expect(leader.stroke).toBe('var(--color-chart-leader)');
      expect(leader.strokeWidth).toBe(0.75);

      const match = POLYLINE_RE.exec(leader.d);
      expect(match, `expected 2-segment polyline: ${leader.d}`).not.toBeNull();
      const [, sx, sy, ex, ey, lx, ly] = match!.map(Number);

      // Second segment is strictly horizontal and aligns with the text baseline.
      expect(ey).toBeCloseTo(ly, 2);
      expect(ly).toBeCloseTo(text.y, 2);

      // Elbow steps strictly outward from the ring edge toward the horizontal tail.
      const isRight = text.align === 'start';
      if (isRight) {
        expect(ex).toBeGreaterThan(sx);
        expect(lx).toBeGreaterThan(ex);
        expect(text.x - lx).toBeCloseTo(5, 2);
        bySide.right.push({ startY: sy, y: ly });
      } else {
        expect(ex).toBeLessThan(sx);
        expect(lx).toBeLessThan(ex);
        expect(lx - text.x).toBeCloseTo(5, 2);
        bySide.left.push({ startY: sy, y: ly });
      }

      // Elbow stays outside the donut outer radius.
      expect(Math.hypot(ex - cx, ey - cy)).toBeGreaterThanOrEqual(radius - 0.5);
    }

    // Tight clusters on each side stay strictly de-overlapped (>= 18px) and monotonic.
    for (const side of ['left', 'right'] as const) {
      const group = bySide[side];
      for (let i = 1; i < group.length; i++) {
        expect(group[i].y - group[i - 1].y).toBeGreaterThanOrEqual(17.9);
      }
    }
  });

  it('unifies tooltip anatomy across donut, scatter, top-list, and treemap', () => {
    const donut = layoutChart(
      compileChart(
        donutDoc([
          ['api', '80'],
          ['worker', '20']
        ])
      ),
      new Set(),
      500,
      260,
      measure
    );
    expect(donut.interactions[0].tooltip.title).toBe('api');
    expect(donut.interactions[0].tooltip.context).toBe('service · Share of visible total');
    expect(donut.interactions[0].tooltip.color).toBeTruthy();

    const scatterDoc: ChartDocumentInput = {
      version: 1,
      data: {
        fields: [
          { name: 'latency', data_type: 'number' },
          { name: 'cpu', data_type: 'number' },
          { name: 'service', data_type: 'string' }
        ],
        rows: [
          ['12', '45', 'api'],
          ['24', '70', 'worker']
        ]
      },
      spec: {
        visualization: 'scatter',
        encoding: { x: 'latency', y: 'cpu', color: 'service' }
      }
    };
    const scatter = layoutChart(compileChart(scatterDoc), new Set(), 500, 260, measure);
    expect(scatter.interactions[0].tooltip.title).toBe('api');
    expect(scatter.interactions[0].tooltip.context).toBe('service');
    expect(scatter.interactions[0].tooltip.color).toBeTruthy();

    for (const visualization of ['top-list', 'treemap'] as const) {
      const catDoc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'service', data_type: 'string' },
            { name: 'requests', data_type: 'number' }
          ],
          rows: [
            ['api', '80'],
            ['worker', '20']
          ]
        },
        spec: {
          visualization,
          encoding: { category: 'service', value: 'requests' }
        }
      };
      const catScene = layoutChart(compileChart(catDoc), new Set(), 500, 260, measure);
      expect(catScene.interactions[0].tooltip.title).toBe('api');
      expect(catScene.interactions[0].tooltip.color).toBeTruthy();
      expect(catScene.interactions[0].tooltip.rows[0].color).toBeUndefined();
    }
  });
});

describe('typography weight & tooltip token unification', () => {
  const root = resolve(import.meta.dirname, '../../../../');

  it('restricts foundation weights strictly to 400 and 600 and exposes semantic tokens', () => {
    const tokens = JSON.parse(readFileSync(resolve(root, 'src/theme/design-tokens.json'), 'utf8'));
    expect(Object.keys(tokens.foundation.weight)).toEqual(['regular', 'strong']);
    expect(tokens.foundation.weight.regular.value).toBe(400);
    expect(tokens.foundation.weight.strong.value).toBe(600);
    expect(tokens.component.donut.leaderStroke.value).toEqual({
      light: '#18181b',
      dark: '#cbd5e1'
    });
    expect(tokens.component.donut.leaderWidth.value).toBe('0.75px');
    expect(tokens.component.tooltip.shadow.value).toContain('light-dark(');
    // semantic-unknown uses warm-stone hues distinct from cool blue-slate trace/debug roles.
    expect(tokens.foundation.status.unknown.fill.value).toEqual({
      light: '#917f6d',
      dark: '#a08e7c'
    });
    expect(tokens.foundation.status.unknown.line.value).toEqual({
      light: '#6c5c4c',
      dark: '#c4b3a1'
    });
  });

  it('uses weight tokens with zero hardcoded 500/400/600 weight literals across theme CSS', () => {
    for (const sheet of ['tooltip.css', 'headless.css', 'components.css', 'scalar.css']) {
      const css = readFileSync(resolve(root, 'src/theme', sheet), 'utf8');
      expect(css, `${sheet} must not hardcode numeric font-weight literals`).not.toMatch(
        /font-weight:\s*\d+/
      );
    }
  });
});
