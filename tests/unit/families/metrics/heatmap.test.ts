import { describe, expect, it } from 'vitest';
import {
  buildChartDataset,
  ChartValidationError,
  compileChart,
  createChartSpec,
  layoutChart,
  SceneHitIndex,
  type ChartDocumentInput,
  type SceneMark
} from '../../../../src/index.js';

const measure = (text: string) => text.length * 6.5;

function dotaWinrateDoc(overrides: Partial<ChartDocumentInput> = {}): ChartDocumentInput {
  return {
    version: 1,
    title: 'Dota 2 Hero Winrate × Bracket',
    data: {
      fields: [
        { name: 'bracket', data_type: 'string' },
        { name: 'hero', data_type: 'string' },
        { name: 'winrate', data_type: 'number' },
        { name: 'matches', data_type: 'number' }
      ],
      rows: [
        ['Herald', 'Abaddon', '56.4', '412'],
        ['Archon', 'Abaddon', '53.2', '310'],
        ['Immortal', 'Abaddon', '58.0', '12'], // low sample
        ['Herald', 'Invoker', '45.8', '380'],
        ['Archon', 'Invoker', '50.0', '290'], // exact midpoint
        ['Immortal', 'Invoker', '54.1', '210'],
        ['Herald', 'Meepo', '0', '45'], // real zero value (distinct from missing)
        ['Archon', 'Meepo', null, '0'] // explicit NULL
        // ('Immortal', 'Meepo') intentionally absent -> missing cell
      ]
    },
    spec: {
      visualization: 'heatmap',
      encoding: {
        x: 'bracket',
        y: 'hero',
        value: 'winrate',
        sampleSize: 'matches'
      }
    },
    options: {
      colorScale: 'diverging',
      midpoint: 50,
      lowSampleThreshold: 30,
      labels: 'auto',
      values: [{ field: 'winrate', divisor: '1', unit: '%', decimals: 1 }]
    },
    ...overrides
  };
}

describe('2D Matrix Heatmap (heatmap)', () => {
  it('compiles, resolves specs, and round-trips createChartSpec cleanly', () => {
    const doc = dotaWinrateDoc();
    const compiled = compileChart(doc);
    expect(compiled.config.displayType).toBe('heatmap');
    expect(compiled.config.mapping.kind).toBe('heatmap');
    expect(compiled.series).toHaveLength(1);
    expect(compiled.series[0].name).toBe('winrate');

    const dataset = buildChartDataset(doc.data);
    const roundTripped = createChartSpec(dataset, compiled.config);
    expect(roundTripped.visualization).toBe('heatmap');
    if (roundTripped.visualization !== 'heatmap') throw new Error('expected heatmap');
    expect(roundTripped.encoding.x.name).toBe('bracket');
    expect(roundTripped.encoding.y.name).toBe('hero');
    expect(roundTripped.encoding.value.name).toBe('winrate');
    expect(roundTripped.encoding.sampleSize?.name).toBe('matches');
  });

  it('rejects invalid encodings, duplicate (x, y) cells, negative sample sizes, and sequential+midpoint', () => {
    // Numeric X axis
    expect(() =>
      compileChart(
        dotaWinrateDoc({
          spec: {
            visualization: 'heatmap',
            encoding: { x: 'winrate', y: 'hero', value: 'matches' }
          }
        })
      )
    ).toThrow(/categorical/);

    // Same column for X and Y
    expect(() =>
      compileChart(
        dotaWinrateDoc({
          spec: {
            visualization: 'heatmap',
            encoding: { x: 'bracket', y: 'bracket', value: 'winrate' }
          }
        })
      )
    ).toThrow(/different columns/);

    // Sample size same as value
    expect(() =>
      compileChart(
        dotaWinrateDoc({
          spec: {
            visualization: 'heatmap',
            encoding: { x: 'bracket', y: 'hero', value: 'winrate', sampleSize: 'winrate' }
          }
        })
      )
    ).toThrow(/different column/);

    // Duplicate (x, y) pair
    const dup = dotaWinrateDoc();
    dup.data.rows.push(['Herald', 'Abaddon', '51.0', '50']);
    expect(() => compileChart(dup)).toThrow(/repeated \(X, Y\)/);

    // Negative sample size
    const negSample = dotaWinrateDoc();
    negSample.data.rows[0][3] = '-1';
    expect(() => compileChart(negSample)).toThrow(/non-negative/);

    // Sequential color scale with explicit midpoint
    const seqMid = dotaWinrateDoc();
    seqMid.options = { colorScale: 'sequential', midpoint: 50 };
    expect(() => compileChart(seqMid)).toThrow(ChartValidationError);

    // Negative lowSampleThreshold
    const negThresh = dotaWinrateDoc();
    negThresh.options = { lowSampleThreshold: -10 };
    expect(() => compileChart(negThresh)).toThrow(ChartValidationError);
  });

  it('renders diverging cells around midpoint, distinguishes zero vs explicit NULL vs absent missing, and hatches low-sample cells', () => {
    const scene = layoutChart(compileChart(dotaWinrateDoc()), new Set(), 720, 320, measure);

    expect(scene.emphasis).toBe('matrix');
    expect(scene.ariaLabel).toContain('Heatmap of winrate by bracket and hero');
    expect(scene.ariaLabel).toContain('sample size matches');

    // 3 heroes × 3 brackets = 9 cells in row-major order
    expect(scene.interactions).toHaveLength(9);

    const rectByKey = (key: string) =>
      scene.marks.find(
        (m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect' && m.key === key
      )!;
    const textByKey = (key: string) =>
      scene.marks.find(
        (m): m is Extract<SceneMark, { kind: 'text' }> => m.kind === 'text' && m.key === key
      );

    // (Abaddon, Herald) = 56.4% (above midpoint -> high side, solid, not hatched)
    const abaddonHerald = rectByKey('cell:0:0');
    expect(abaddonHerald.fill).toContain('heatmap-div-high');
    expect(abaddonHerald.hatch).toBeUndefined();
    expect(textByKey('cell:0:0')?.text).toBe('56.4 %');
    expect(textByKey('cell:0:0')?.contrastAgainst).toBe(abaddonHerald.fill);

    // (Abaddon, Immortal) = 58.0%, n = 12 < 30 -> low-sample diagonal hatch!
    const lowSampleCell = rectByKey('cell:0:2');
    expect(lowSampleCell.hatch).toBe(true);
    const lowSampleTooltip = scene.interactionByKey.get('cell:0:2')!.tooltip;
    expect(lowSampleTooltip.title).toBe('Abaddon · Immortal');
    expect(lowSampleTooltip.rows).toContainEqual({
      label: 'Status',
      value: 'Partial data (n = 12 < 30)',
      tone: 'warning'
    });

    // (Invoker, Archon) = 50.0% -> exact neutral midpoint
    const midCell = rectByKey('cell:1:1');
    expect(midCell.fill).toBe('var(--color-chart-heatmap-div-mid)');

    // (Meepo, Herald) = 0 -> real numeric value on low end of scale, NOT missing!
    const zeroCell = rectByKey('cell:2:0');
    expect(zeroCell.fill).toBe('var(--color-chart-heatmap-div-low)');
    expect(zeroCell.dash).toBeUndefined();
    expect(textByKey('cell:2:0')?.text).toBe('0.0 %');
    expect(scene.interactionByKey.get('cell:2:0')!.tooltip.rows[0].value).toBe('0.0 %');

    // (Meepo, Archon) = explicit NULL -> dashed missing cell + em-dash, retains source row!
    const nullCell = rectByKey('cell:2:1');
    expect(nullCell.fill).toBe('var(--color-chart-heatmap-missing-fill)');
    expect(nullCell.dash).toEqual([4, 3]);
    expect(nullCell.strokeWidth).toBe(1.25);
    expect(textByKey('cell:2:1')?.text).toBe('\u2014');
    const nullInteraction = scene.interactionByKey.get('cell:2:1')!;
    expect(nullInteraction.sources).toHaveLength(1);
    expect(nullInteraction.tooltip.context).toBe('Missing value');
    expect(nullInteraction.tooltip.rows[0].value).toBe('NULL');

    // (Meepo, Immortal) = absent (x, y) pair -> dashed missing cell + em-dash, empty sources!
    const absentCell = rectByKey('cell:2:2');
    expect(absentCell.fill).toBe('var(--color-chart-heatmap-missing-fill)');
    expect(absentCell.dash).toEqual([4, 3]);
    expect(absentCell.strokeWidth).toBe(1.25);
    expect(textByKey('cell:2:2')?.text).toBe('\u2014');
    const absentInteraction = scene.interactionByKey.get('cell:2:2')!;
    expect(absentInteraction.sources).toHaveLength(0);
    expect(absentInteraction.tooltip.context).toBe('No data');
    expect(absentInteraction.tooltip.rows[0].value).toBe('No data');

    // Color legend bar with gradient stops + neutral hatched Low sample & dashed No data swatches
    const gradientBar = scene.marks.find(
      (m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect' && !!m.gradient?.length
    );
    expect(gradientBar?.gradient).toHaveLength(5);
    const lowSampleSwatch = scene.marks.find(
      (m): m is Extract<SceneMark, { kind: 'rect' }> =>
        m.kind === 'rect' && !m.key && m.hatch === true
    );
    expect(lowSampleSwatch).toBeDefined();
    expect(lowSampleSwatch!.fill).not.toContain('heatmap-div');
    expect(lowSampleSwatch!.fill).not.toContain('heatmap-seq');
    const legendTexts = scene.marks
      .filter((m): m is Extract<SceneMark, { kind: 'text' }> => m.kind === 'text' && !m.key)
      .map((m) => m.text);
    expect(legendTexts.some((t) => t.includes('Low sample'))).toBe(true);
    expect(legendTexts).toContain('No data');
    expect(legendTexts).toContain('50.0 %');

    // Hit-testability + crosshair row/col highlight bands
    const hitIndex = new SceneHitIndex(scene);
    for (const interaction of scene.interactions) {
      expect(hitIndex.hit(interaction.anchor)?.key).toBe(interaction.key);
      expect(interaction.crosshair?.row.width).toBeGreaterThan(0);
      expect(interaction.crosshair?.col.height).toBeGreaterThan(0);
    }
  });

  it('supports sequential scale, negative values with Unicode U+2212 minus, custom locale, and labels: none', () => {
    const doc: ChartDocumentInput = {
      version: 1,
      data: {
        fields: [
          { name: 'region', data_type: 'string' },
          { name: 'service', data_type: 'string' },
          { name: 'delta_ms', data_type: 'number' }
        ],
        rows: [
          ['us-east', 'gateway', '-12.5'],
          ['eu-west', 'gateway', '0'],
          ['us-east', 'auth', '45.25'],
          ['eu-west', 'auth', '120.5']
        ]
      },
      spec: {
        visualization: 'heatmap',
        encoding: { x: 'region', y: 'service', value: 'delta_ms' }
      },
      options: {
        colorScale: 'sequential',
        locale: 'de-DE',
        labels: 'auto',
        values: [{ field: 'delta_ms', divisor: '1', unit: 'ms', decimals: 1 }]
      }
    };

    const scene = layoutChart(compileChart(doc), new Set(), 640, 260, measure);
    const rect0 = scene.marks.find(
      (m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect' && m.key === 'cell:0:0'
    )!;
    const rectLast = scene.marks.find(
      (m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect' && m.key === 'cell:1:1'
    )!;
    expect(rect0.fill).toBe('var(--color-chart-heatmap-seq-low)');
    expect(rectLast.fill).toBe('var(--color-chart-heatmap-seq-high)');

    // Unified locale + U+2212 minus sign in cell labels AND tooltips
    const text0 = scene.marks.find(
      (m): m is Extract<SceneMark, { kind: 'text' }> => m.kind === 'text' && m.key === 'cell:0:0'
    )!;
    expect(text0.text).toBe('\u221212,5 ms');
    expect(scene.interactionByKey.get('cell:0:0')!.tooltip.rows[0].value).toBe('\u221212,5 ms');

    // Gradient bar uses 3 sequential stops
    const gradientBar = scene.marks.find(
      (m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect' && !!m.gradient?.length
    );
    expect(gradientBar?.gradient).toHaveLength(3);

    // labels: 'none' suppresses numeric inside-cell labels while preserving tooltips
    const noLabelDoc: ChartDocumentInput = {
      ...doc,
      options: { ...doc.options, labels: 'none' }
    };
    const noLabelScene = layoutChart(compileChart(noLabelDoc), new Set(), 640, 260, measure);
    expect(noLabelScene.marks.filter((m) => m.kind === 'text' && !!m.key)).toHaveLength(0);
    expect(noLabelScene.interactionByKey.get('cell:0:0')!.tooltip.rows[0].value).toBe(
      '\u221212,5 ms'
    );
  });

  it('handles empty rows, all-NULL matrices, and single constant value cleanly', () => {
    const empty = dotaWinrateDoc();
    empty.data.rows = [];
    const emptyCompiled = compileChart(empty);
    expect(emptyCompiled.series).toEqual([]);
    const emptyScene = layoutChart(emptyCompiled, new Set(), 400, 240, measure);
    expect(emptyScene.marks).toEqual([]);
    expect(emptyScene.interactions).toEqual([]);

    const allNull = dotaWinrateDoc();
    allNull.data.rows = [
      ['Herald', 'Abaddon', null, '0'],
      ['Immortal', 'Abaddon', null, '0']
    ];
    const allNullScene = layoutChart(compileChart(allNull), new Set(), 480, 220, measure);
    expect(allNullScene.interactions).toHaveLength(2);
    // No gradient bar when there are zero numeric values, only No data legend swatch
    expect(allNullScene.marks.some((m) => m.kind === 'rect' && !!m.gradient?.length)).toBe(false);

    const constant = dotaWinrateDoc();
    constant.data.rows = [
      ['Herald', 'Abaddon', '50', '100'],
      ['Immortal', 'Abaddon', '50', '100']
    ];
    const constScene = layoutChart(compileChart(constant), new Set(), 480, 220, measure);
    const cellRects = constScene.marks.filter(
      (m): m is Extract<SceneMark, { kind: 'rect' }> => m.kind === 'rect' && !!m.key
    );
    expect(cellRects.every((r) => r.fill === 'var(--color-chart-heatmap-div-mid)')).toBe(true);
  });
});
