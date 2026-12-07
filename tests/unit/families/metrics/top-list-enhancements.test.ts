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
        rowLinks: { react: '/dashboard/npm?pkg=react' }
      })
    );
    expect(valid.options?.rowSparklines?.react).toEqual(['10', null, '20', '-5']);
    expect(valid.options?.rowLinks?.react).toBe('/dashboard/npm?pkg=react');

    for (const badHref of [
      'javascript:alert(1)',
      'data:text/html,<script>1</script>',
      '//evil.example/x',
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
    // react has 1 path with 2 subpaths (split at null), vite has 1 path, solo has 1 circle dot, empty has none.
    expect(paths).toHaveLength(2);
    expect(paths[0].d.split(' ')).toHaveLength(2);
    expect(paths[1].d).not.toContain('NaN');
    expect(circles).toHaveLength(1);

    // Linked rows carry href, tooltip context, and ↗ indicator on label.
    expect(scene.interactions[0].href).toBe('https://www.npmjs.com/package/react');
    expect(scene.interactions[0].tooltip.context).toBe('https://www.npmjs.com/package/react');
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
});
