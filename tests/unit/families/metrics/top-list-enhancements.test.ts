import { describe, expect, it } from 'vitest';
import {
  compileChart,
  parseChartDocument,
  type ChartDocumentInput
} from '../../../../src/families/metrics/document.js';
import { layoutChart } from '../../../../src/families/metrics/layout.js';

const measure = (text: string) => text.length * 6;

function topListDoc(
  rows: (string | null)[][],
  options?: ChartDocumentInput['options']
): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'pkg', data_type: 'string' },
        { name: 'publishes', data_type: 'number' }
      ],
      rows
    },
    spec: {
      visualization: 'top-list',
      encoding: { category: 'pkg', value: 'publishes' }
    },
    ...(options === undefined ? {} : { options })
  };
}

describe('top-list rowSparklines and rowLinks', () => {
  it('validates sparkline values and rejects unsafe link URLs', () => {
    const valid = parseChartDocument(
      topListDoc([['react', '120']], {
        rowSparklines: { react: ['10', null, '20', '-5'] },
        rowLinks: {
          react: '/dashboard/npm?pkg=react',
          upper: 'HTTPS://example.com/docs',
          httpUpper: 'HTTP://example.com/a'
        }
      })
    );
    expect(valid.options?.rowSparklines?.react).toEqual(['10', null, '20', '-5']);
    expect(valid.options?.rowLinks?.react).toBe('/dashboard/npm?pkg=react');
    expect(valid.options?.rowLinks?.upper).toBe('HTTPS://example.com/docs');

    for (const badHref of [
      'javascript:alert(1)',
      'data:text/html,<script>1</script>',
      '//evil.example/x',
      '/\\evil.com',
      '/\\\\evil.com',
      '/path\\evil',
      'https:evil.com',
      'http:evil.com',
      'relative-without-slash',
      ''
    ]) {
      expect(() =>
        parseChartDocument(topListDoc([['react', '120']], { rowLinks: { react: badHref } }))
      ).toThrow('options.rowLinks.react');
    }

    expect(() =>
      parseChartDocument(topListDoc([['react', '120']], { rowSparklines: { react: ['bad'] } }))
    ).toThrow('options.rowSparklines.react[0]');
  });

  it('keeps legacy top-list scenes byte-for-byte identical when new options are omitted', () => {
    const rows = [
      ['react', '120'],
      ['vite', '95'],
      ['biome', '0'],
      ['missing', null]
    ];
    const scene = layoutChart(compileChart(topListDoc(rows)), new Set(), 640, 220, measure);
    expect(scene.marks.filter((m) => m.kind === 'path')).toHaveLength(0);
    expect(scene.marks.filter((m) => m.kind === 'circle')).toHaveLength(0);
    expect(scene.interactions.every((i) => i.href === undefined)).toBe(true);
  });

  it('lays out per-row inline sparklines with null breaks, isolated dots, and link metadata', () => {
    const doc = topListDoc(
      [
        ['react', '120'],
        ['vite', '95'],
        ['solo', '42'],
        ['empty', '0']
      ],
      {
        rowSparklines: {
          react: ['10', '20', null, '15', '30'],
          vite: ['-1e308', '0', '1e308'],
          solo: ['42'],
          empty: [null, null]
        },
        rowLinks: {
          react: 'https://www.npmjs.com/package/react',
          vite: '/dashboard/npm?pkg=vite'
        }
      }
    );
    const scene = layoutChart(compileChart(doc), new Set(), 640, 220, measure);
    const paths = scene.marks.filter((m) => m.kind === 'path');
    const circles = scene.marks.filter((m) => m.kind === 'circle');
    // react has 1 path with 2 subpaths (split at null), vite has 1 path, solo has 1 circle dot, empty has 1 dashed placeholder.
    expect(paths).toHaveLength(3);
    expect(paths[0].d.split(' ')).toHaveLength(2);
    expect(paths[0].stroke).toMatch(/-line\)$/);
    expect(paths[1].d).not.toContain('NaN');
    expect(paths[1].stroke).toMatch(/-line\)$/);
    expect(paths[2]).toMatchObject({
      stroke: 'var(--color-chart-absence-border)',
      strokeWidth: 1,
      dash: [3, 3]
    });
    expect(circles).toHaveLength(1);
    expect(circles[0]).toMatchObject({ radius: 2, stroke: 'none' });
    expect(circles[0].fill).toMatch(/-line\)$/);

    // Linked rows carry href, append to tooltip context without overwriting, and show ↗ indicator.
    expect(scene.interactions[0].href).toBe('https://www.npmjs.com/package/react');
    expect(scene.interactions[0].tooltip.context).toBe('https://www.npmjs.com/package/react');
    expect(scene.interactions[0].tooltip.rows).toContainEqual(
      expect.objectContaining({ label: 'Trend', value: 'trend, 4 points, last 30' })
    );
    expect(scene.interactions[3].tooltip.rows).toContainEqual(
      expect.objectContaining({ label: 'Trend', value: 'trend, no data' })
    );
    expect(scene.interactions[1].href).toBe('/dashboard/npm?pkg=vite');
    expect(scene.interactions[2].href).toBeUndefined();
    const labelTexts = scene.marks.filter((m) => m.kind === 'text').map((m) => m.text);
    expect(labelTexts).toContain('react ↗');
    expect(labelTexts).toContain('vite ↗');
    expect(labelTexts).toContain('solo');

    // Very narrow width (<280px) omits sparklines gracefully without breaking layout.
    const narrow = layoutChart(compileChart(doc), new Set(), 240, 220, measure);
    expect(narrow.marks.filter((m) => m.kind === 'path')).toHaveLength(0);
    expect(narrow.interactions[0].href).toBe('https://www.npmjs.com/package/react');
  });

  it('ignores prototype property names like constructor and toString in rowLinks and rowSparklines', () => {
    const doc = topListDoc(
      [
        ['constructor', '120'],
        ['toString', '80'],
        ['__proto__', '40'],
        ['react', '20']
      ],
      {
        rowSparklines: { react: ['1', '2', '3'] },
        rowLinks: { react: '/dashboard/npm' }
      }
    );
    const scene = layoutChart(compileChart(doc), new Set(), 640, 220, measure);
    for (const key of ['constructor', 'toString', '__proto__']) {
      const item = scene.interactions.find((i) => i.tooltip.title === key)!;
      expect(item).toBeDefined();
      expect(item.href).toBeUndefined();
    }
    const reactItem = scene.interactions.find((i) => i.tooltip.title === 'react')!;
    expect(reactItem.href).toBe('/dashboard/npm');
  });
});
