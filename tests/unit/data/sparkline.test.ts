import { describe, expect, it } from 'vitest';
import {
  buildSparklineGeometry,
  buildSparklineSceneMarks,
  DEFAULT_SPARKLINE_COLOR,
  isSafeSparklineColor,
  normalizeSparklineSpec,
  parseSparklineInput,
  resolveSparklineColor,
  SPARKLINE_EMPTY_COLOR,
  SPARKLINE_EMPTY_DASH,
  sparklineAriaLabel,
  toSparklineLineColor
} from '../../../src/data/sparkline.js';
import {
  compileChart,
  layoutChart,
  parseChartDocument,
  ChartValidationError,
  type ChartDocumentInput
} from '../../../src/index.js';
import {
  sparklineDotRadius,
  sparklineGap,
  sparklineHeight,
  sparklineStrokeWidth,
  sparklineWidth
} from '../../../src/theme/visual-tokens.js';

const measure = (text: string) => text.length * 6;

describe('unified sparkline component', () => {
  it('shares the exact same geometry builder between KPI scalars and top-list rows', () => {
    const values = ['10', '25', null, '15', '40'] as const;
    const box = { left: 120, top: 14, width: 64, height: 22, endpointDot: true };

    const direct = buildSparklineGeometry(values, box);
    const projected = buildSparklineSceneMarks({ values, endpointDot: true }, box);

    expect(projected.geometry).toEqual(direct);
    expect(direct.path.split(' ')).toHaveLength(2);
    expect(direct.dots).toHaveLength(1);
    expect(projected.marks).toEqual([
      {
        kind: 'path',
        d: direct.path,
        fill: 'none',
        stroke: DEFAULT_SPARKLINE_COLOR,
        strokeWidth: sparklineStrokeWidth
      },
      {
        kind: 'circle',
        x: direct.dots[0].x,
        y: direct.dots[0].y,
        radius: sparklineDotRadius,
        fill: DEFAULT_SPARKLINE_COLOR,
        stroke: 'none'
      }
    ]);
  });

  it('handles gap breaks, constant flat series, single points, isolated observations, and endpointDot cleanly', () => {
    // Multiple consecutive NULLs break segments without interpolating or dropping to zero.
    const multiGap = buildSparklineGeometry([null, '10', '30', null, null, '20', '40', null]);
    expect(multiGap.path.split(' ')).toHaveLength(2);
    expect(multiGap.dots).toEqual([]);
    expect(multiGap.pointCount).toBe(4);
    expect(multiGap.lastRaw).toBe('40');

    // Trailing null with endpointDot places the dot on the last finite observation ('40').
    const trailingNullDot = buildSparklineGeometry(
      [null, '10', '30', null, null, '20', '40', null],
      { endpointDot: true }
    );
    expect(trailingNullDot.dots).toHaveLength(1);
    expect(trailingNullDot.dots[0].y).toBe(3.5);

    // Constant/flat series centers vertically at height / 2.
    const flat = buildSparklineGeometry(['0', '0', '0'], {
      left: 10,
      top: 20,
      width: 60,
      height: 20
    });
    expect(flat.path).toBe('M12.5,30L40,30L67.5,30');
    expect(flat.dots).toEqual([]);

    // Single-point series emits one centered dot and does NOT duplicate it with endpointDot.
    const single = buildSparklineGeometry(['42'], { endpointDot: true });
    expect(single.path).toBe('');
    expect(single.dots).toEqual([{ x: 48, y: 14 }]);

    // Isolated observations surrounded by gaps are not duplicated by endpointDot.
    const isolated = buildSparklineGeometry([null, '10', null, '20', null], { endpointDot: true });
    expect(isolated.path).toBe('');
    expect(isolated.dots).toHaveLength(2);

    // Mixed series with both connected segments AND an isolated single-point segment between gaps.
    const mixed = buildSparklineSceneMarks(
      { values: ['10', '20', null, '15', null, '25', '35'], endpointDot: true },
      { left: 0, top: 0, width: 96, height: 28 }
    );
    expect(mixed.geometry.path.split(' ')).toHaveLength(2);
    // 1 isolated middle dot ('15') + 1 endpoint dot ('35') = 2 dots, both rendered as crisp 2px circles.
    expect(mixed.geometry.dots).toHaveLength(2);
    expect(mixed.marks.filter((m) => m.kind === 'path')).toHaveLength(1);
    expect(mixed.marks.filter((m) => m.kind === 'circle')).toHaveLength(2);
  });

  it('produces identical dashed empty-baseline geometry for empty and all-null series', () => {
    for (const values of [[], [null, null]] as const) {
      const result = buildSparklineSceneMarks(values, {
        left: 100,
        top: 10,
        width: 60,
        height: 20
      });
      expect(result.geometry.empty).toBe(true);
      expect(result.geometry.emptyLine).toEqual({ x1: 102.5, y1: 20, x2: 157.5, y2: 20 });
      expect(result.ariaLabel).toBe('trend, no data');
      expect(result.marks).toEqual([
        {
          kind: 'path',
          d: 'M102.5,20L157.5,20',
          fill: 'none',
          stroke: SPARKLINE_EMPTY_COLOR,
          strokeWidth: 1,
          dash: SPARKLINE_EMPTY_DASH
        }
      ]);
    }
  });

  it('enforces series identity -line color by default and rejects KPI outcome colors and unsafe paints', () => {
    expect(DEFAULT_SPARKLINE_COLOR).toBe('var(--color-chart-series-1-line)');
    expect(resolveSparklineColor()).toBe('var(--color-chart-series-1-line)');
    expect(resolveSparklineColor(undefined, 'var(--color-chart-series-4)')).toBe(
      'var(--color-chart-series-4-line)'
    );
    expect(
      resolveSparklineColor('var(--color-chart-series-3-line)', 'var(--color-chart-series-4)')
    ).toBe('var(--color-chart-series-3-line)');

    expect(toSparklineLineColor('var(--color-chart-series-2)')).toBe(
      'var(--color-chart-series-2-line)'
    );
    expect(toSparklineLineColor('var(--color-chart-series-2-line)')).toBe(
      'var(--color-chart-series-2-line)'
    );
    expect(toSparklineLineColor('var(--color-chart-semantic-error)')).toBe(
      'var(--color-chart-semantic-error-line)'
    );
    expect(toSparklineLineColor('#206cc4')).toBe('#206cc4');

    // Safe colors: hex and -line tokens.
    for (const safe of [
      '#abc',
      '#abcd',
      '#206cc4',
      '#206cc4ff',
      'var(--color-chart-series-1-line)',
      'var(--color-chart-series-10-line)',
      'var(--color-chart-semantic-info-line)',
      'var(--color-chart-semantic-error-line)'
    ]) {
      expect(isSafeSparklineColor(safe), `should accept ${safe}`).toBe(true);
    }

    // Rejected: KPI outcome tokens, fill-only tokens, text roles, named colors, CSS injection.
    for (const rejected of [
      'var(--color-chart-outcome-good)',
      'var(--color-chart-outcome-bad)',
      'var(--color-chart-outcome-neutral)',
      'var(--color-chart-series-1)',
      'var(--color-chart-semantic-success)',
      'var(--color-text-danger)',
      'var(--color-text-primary)',
      'green',
      'red',
      'url(https://evil.example/x.svg)'
    ]) {
      expect(isSafeSparklineColor(rejected), `must reject ${rejected}`).toBe(false);
      expect(() =>
        parseSparklineInput({ values: ['1', '2'], color: rejected }, 'options.rowSparklines.lag')
      ).toThrow(ChartValidationError);
    }
  });

  it('supports unified SparklineSpec objects and shorthand arrays in top-list options with -line identity color and ARIA trend summary', () => {
    const doc: ChartDocumentInput = {
      version: 1,
      data: {
        fields: [
          { name: 'service', data_type: 'string' },
          { name: 'lag_ms', data_type: 'number' }
        ],
        rows: [
          ['ingestor', '412'],
          ['compactor', '95']
        ]
      },
      spec: {
        visualization: 'top-list',
        encoding: { category: 'service', value: 'lag_ms' }
      },
      options: {
        colors: {
          ingestor: 'var(--color-chart-series-1)',
          compactor: 'var(--color-chart-series-3)'
        },
        rowSparklines: {
          ingestor: {
            values: ['180', '210', null, '380', '412'],
            label: 'Ingestor lag trend',
            endpointDot: true
          },
          compactor: ['80', '90', '95']
        }
      }
    };

    const parsed = parseChartDocument(doc);
    expect(normalizeSparklineSpec(parsed.options!.rowSparklines!.ingestor)).toEqual({
      values: ['180', '210', null, '380', '412'],
      label: 'Ingestor lag trend',
      endpointDot: true
    });
    expect(normalizeSparklineSpec(parsed.options!.rowSparklines!.compactor)).toEqual({
      values: ['80', '90', '95']
    });

    const scene = layoutChart(compileChart(parsed), new Set(), 640, 180, measure);
    const paths = scene.marks.filter((m) => m.kind === 'path');
    const circles = scene.marks.filter((m) => m.kind === 'circle');

    // Both rows paint with their paired `-line` identity token (never fill role).
    expect(paths).toHaveLength(2);
    expect(paths[0].stroke).toBe('var(--color-chart-series-1-line)');
    expect(paths[0].strokeWidth).toBe(sparklineStrokeWidth);
    expect(paths[1].stroke).toBe('var(--color-chart-series-3-line)');
    expect(paths[1].strokeWidth).toBe(sparklineStrokeWidth);

    // ingestor requested endpointDot: true -> single 2px dot with stroke: 'none'.
    expect(circles).toEqual([
      expect.objectContaining({
        radius: sparklineDotRadius,
        fill: 'var(--color-chart-series-1-line)',
        stroke: 'none'
      })
    ]);

    // Tooltip rows carry the shared sparklineAriaLabel summary.
    expect(scene.interactions[0].tooltip.rows).toContainEqual({
      label: 'Trend',
      value: 'Ingestor lag trend',
      color: 'var(--color-chart-series-1-line)'
    });
    expect(scene.interactions[1].tooltip.rows).toContainEqual({
      label: 'Trend',
      value: sparklineAriaLabel({ values: ['80', '90', '95'] }, { pointCount: 3, lastRaw: '95' }),
      color: 'var(--color-chart-series-3-line)'
    });
  });

  it('exposes consistent design token geometry defaults', () => {
    expect(sparklineWidth).toBe(96);
    expect(sparklineHeight).toBe(28);
    expect(sparklineStrokeWidth).toBe(1.5);
    expect(sparklineDotRadius).toBe(2);
    expect(sparklineGap).toBe(10);
  });
});
