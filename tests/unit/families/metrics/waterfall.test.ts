import { describe, expect, it } from 'vitest';
import { compileChart, layoutChart, type ChartDocumentInput } from '../../../../src/index.js';
import { renderDocumentToSvg } from '../../../../src/svg.js';

const measure = (text: string) => text.length * 6.5;

const billingBridge = (extraOptions?: ChartDocumentInput['options']): ChartDocumentInput => ({
  version: 1,
  kind: 'metric',
  title: 'Monthly Cloud Cost Bridge',
  data: {
    fields: [
      { name: 'step', data_type: 'string' },
      { name: 'amount', data_type: 'number' },
      { name: 'step_kind', data_type: 'string' }
    ],
    rows: [
      ['Base Plan', '500', 'total'],
      ['Compute', '620', 'delta'],
      ['Storage', '190', 'delta'],
      ['Subtotal', null, 'subtotal'],
      ['Committed Discount', '-260', 'delta'],
      ['Net Total', null, 'total']
    ]
  },
  spec: {
    visualization: 'waterfall',
    encoding: { category: 'step', value: 'amount', kind: 'step_kind' }
  },
  options: {
    waterfallPolarity: 'lower-is-better',
    values: [{ field: 'amount', unitFamily: 'currency-usd', decimals: 0 }],
    ...extraOptions
  }
});

describe('metric cumulative waterfall chart', () => {
  it('computes floating positive/negative step bars, auto-summed subtotals/totals, and dashed connector bridges', () => {
    const compiled = compileChart(billingBridge());
    const scene = layoutChart(compiled, new Set(), 720, 320, measure);
    expect(scene.rect).not.toBeNull();
    expect(scene.xTicks.map((t) => t.label)).toEqual([
      'Base Plan',
      'Compute',
      'Storage',
      'Subtotal',
      'Committed Discount',
      'Net Total'
    ]);

    const bars = scene.marks.filter((m) => m.kind === 'rect' && m.key?.startsWith('waterfall:'));
    expect(bars).toHaveLength(6);

    // Connector bridges connect consecutive bars
    const bridges = scene.marks.filter((m) => m.kind === 'path' && m.dash?.join(',') === '3,3');
    expect(bridges.length).toBe(5);

    // Verify exact running totals in tooltips
    const subtotalTip = scene.interactionByKey.get('waterfall:3')!.tooltip;
    expect(subtotalTip.context).toBe('Subtotal');
    expect(subtotalTip.rows[0].value).toBe('$1,310');

    const discountTip = scene.interactionByKey.get('waterfall:4')!.tooltip;
    expect(discountTip.context).toBe('Decrease');
    expect(discountTip.rows.find((r) => r.label === 'Change')?.value).toBe('−$260');
    expect(discountTip.rows.find((r) => r.label === 'Running total')?.value).toBe('$1,050');

    const netTip = scene.interactionByKey.get('waterfall:5')!.tooltip;
    expect(netTip.context).toBe('Total');
    expect(netTip.rows[0].value).toBe('$1,050');

    // Direct signed step labels
    const labelTexts = (scene.labels ?? []).map((l) => (l.kind === 'text' ? l.text : ''));
    expect(labelTexts).toContain('+$620');
    expect(labelTexts).toContain('−$260');
    expect(labelTexts).toContain('$1,050');
  });

  it('supports 2-column SQL results via options.waterfallTotals and renders cleanly to SVG in light and dark themes', () => {
    const doc: ChartDocumentInput = {
      version: 1,
      data: {
        fields: [
          { name: 'stage', data_type: 'string' },
          { name: 'latency_ms', data_type: 'number' }
        ],
        rows: [
          ['Baseline p95', '180'],
          ['Index Pruning', '-65'],
          ['Cache Misses', '25'],
          ['Current p95', '140']
        ]
      },
      spec: {
        visualization: 'waterfall',
        encoding: { category: 'stage', value: 'latency_ms' }
      },
      options: {
        waterfallTotals: ['Baseline p95', 'Current p95'],
        waterfallPolarity: 'lower-is-better',
        thresholds: [{ value: '150', label: 'SLO', tone: 'warning' }],
        values: [{ field: 'latency_ms', unitFamily: 'duration-ms', decimals: 0 }]
      }
    };
    const lightSvg = renderDocumentToSvg(doc, { width: 680, height: 280, theme: 'light' });
    const darkSvg = renderDocumentToSvg(doc, { width: 680, height: 280, theme: 'dark' });
    expect(lightSvg).toContain('<svg');
    expect(lightSvg).toContain('−65 ms');
    expect(darkSvg).toContain('+25 ms');
  });

  it('validates waterfall encodings and options', () => {
    expect(() =>
      compileChart({
        version: 1,
        data: {
          fields: [
            { name: 'a', data_type: 'number' },
            { name: 'b', data_type: 'number' }
          ],
          rows: [['1', '2']]
        },
        spec: { visualization: 'waterfall', encoding: { category: 'a', value: 'b' } }
      })
    ).toThrow(/categorical/);
  });
});
