import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChartValidationError,
  compileChart,
  compileProfile,
  compileTrace,
  layoutChart,
  layoutProfile,
  layoutTrace,
  createProfileView,
  createTraceView,
  parseChartDocument,
  type ChartDocumentInput
} from '../../../src/index.js';
import { defineTheme } from '../../../src/theme/config.js';
import {
  isSafeSparklineColor,
  validateSparklineValues
} from '../../../src/views/scalar-sparkline.js';
import { SECURITY_CORPUS } from './corpus.js';

const measure = (text: string) => text.length * 6;

function baseTopList(
  rows: (string | null)[][],
  options?: ChartDocumentInput['options']
): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'category', data_type: 'string' },
        { name: 'value', data_type: 'number' }
      ],
      rows
    },
    spec: {
      visualization: 'top-list',
      encoding: { category: 'category', value: 'value' }
    },
    ...(options ? { options } : {})
  };
}

function baseTimeLine(options?: ChartDocumentInput['options']): ChartDocumentInput {
  return {
    version: 1,
    data: {
      fields: [
        { name: 'ts', data_type: 'timestamp' },
        { name: 'value', data_type: 'number' }
      ],
      rows: [
        ['2026-12-07T00:00:00Z', '10'],
        ['2026-12-07T00:01:00Z', '20'],
        ['2026-12-07T00:02:00Z', '15']
      ]
    },
    spec: {
      visualization: 'line',
      encoding: { x: 'ts', y: ['value'] }
    },
    ...(options ? { options } : {})
  };
}

describe('security input corpus', () => {
  it('rejects every unsafe URL in options.rowLinks with runtime/JSON-schema parity', () => {
    const schema = JSON.parse(readFileSync(resolve('schemas/v1/document.schema.json'), 'utf8')) as {
      $defs: {
        metricOptions: {
          properties: {
            rowLinks: { additionalProperties: { pattern: string } };
          };
        };
      };
    };
    const schemaPattern = new RegExp(
      schema.$defs.metricOptions.properties.rowLinks.additionalProperties.pattern
    );

    for (const badUrl of SECURITY_CORPUS.unsafeUrls) {
      expect(
        () => parseChartDocument(baseTopList([['svc', '10']], { rowLinks: { svc: badUrl } })),
        `runtime must reject unsafe URL: ${JSON.stringify(badUrl)}`
      ).toThrow(ChartValidationError);
      expect(
        schemaPattern.test(badUrl),
        `JSON schema pattern must also reject unsafe URL: ${JSON.stringify(badUrl)}`
      ).toBe(false);
    }

    for (const goodUrl of SECURITY_CORPUS.safeUrls) {
      const parsed = parseChartDocument(
        baseTopList([['svc', '10']], { rowLinks: { svc: goodUrl } })
      );
      expect(parsed.options?.rowLinks?.svc).toBe(goodUrl);
      expect(
        schemaPattern.test(goodUrl),
        `JSON schema pattern must accept safe URL: ${JSON.stringify(goodUrl)}`
      ).toBe(true);
    }
  });

  it('rejects every unsafe color across options.colors, annotations, sparkline, and theme', () => {
    for (const badColor of SECURITY_CORPUS.unsafeColors) {
      expect(
        () => parseChartDocument(baseTopList([['svc', '10']], { colors: { svc: badColor } })),
        `options.colors must reject ${JSON.stringify(badColor)}`
      ).toThrow(ChartValidationError);

      expect(
        () =>
          parseChartDocument(
            baseTimeLine({
              annotations: [{ time: '2026-12-07T00:01:00Z', color: badColor }]
            })
          ),
        `options.annotations[0].color must reject ${JSON.stringify(badColor)}`
      ).toThrow(ChartValidationError);

      expect(
        isSafeSparklineColor(badColor),
        `scalar sparkline color must reject ${JSON.stringify(badColor)}`
      ).toBe(false);

      expect(
        () =>
          parseChartDocument(
            baseTopList([['svc', '10']], {
              rowSparklines: { svc: { values: ['1', '2'], color: badColor } }
            })
          ),
        `options.rowSparklines.svc.color must reject ${JSON.stringify(badColor)}`
      ).toThrow(ChartValidationError);

      expect(
        () => defineTheme({ palette: [badColor] }),
        `theme.palette must reject ${JSON.stringify(badColor)}`
      ).toThrow(ChartValidationError);

      expect(
        () => defineTheme({ colors: { text: badColor } }),
        `theme.colors.text must reject ${JSON.stringify(badColor)}`
      ).toThrow(ChartValidationError);
    }
  });

  it('rejects every unsafe font family in defineTheme', () => {
    for (const badFont of SECURITY_CORPUS.unsafeFonts) {
      expect(
        () => defineTheme({ fontFamily: badFont }),
        `theme.fontFamily must reject ${JSON.stringify(badFont)}`
      ).toThrow(ChartValidationError);
    }
  });

  it('isolates prototype keys across rowLinks, rowSparklines, colors, categories, and series', () => {
    const rows = SECURITY_CORPUS.prototypeKeys.map((key, i) => [key, String((i + 1) * 10)]);
    const doc = baseTopList(rows, {
      rowLinks: { safe: '/dashboard/safe' },
      rowSparklines: { safe: ['1', '2', '3'] },
      colors: { safe: '#123456' }
    });
    const compiled = compileChart(doc);
    const scene = layoutChart(compiled, new Set(), 640, 260, measure);

    // Inherited Object.prototype methods must never leak as links or sparklines.
    expect(scene.interactions.every((item) => item.href === undefined)).toBe(true);
    expect(scene.marks.filter((m) => m.kind === 'path')).toHaveLength(0);
    // Object.prototype must remain completely unpolluted.
    expect(Object.prototype).not.toHaveProperty('polluted');

    // Explicit own prototype-named keys in options.colors / rowLinks are stored safely without mutating Object.prototype.
    const explicitColors: Record<string, string> = Object.create(null);
    const explicitLinks: Record<string, string> = Object.create(null);
    for (const key of SECURITY_CORPUS.prototypeKeys) {
      explicitColors[key] = '#224466';
      explicitLinks[key] = '/ok';
    }
    const compiledExplicit = compileChart(
      baseTopList(rows, { colors: explicitColors, rowLinks: explicitLinks })
    );
    const sceneExplicit = layoutChart(compiledExplicit, new Set(), 640, 260, measure);
    expect(sceneExplicit.interactions).toHaveLength(SECURITY_CORPUS.prototypeKeys.length);
    for (const item of sceneExplicit.interactions) {
      expect(item.href).toBe('/ok');
    }
  });

  it('handles hostile text payloads across labels, gaps, annotations, trace, and profile without crashing', () => {
    const rows = SECURITY_CORPUS.hostileText.map((payload, i) => [payload, String(100 - i)]);
    const topScene = layoutChart(
      compileChart({
        ...baseTopList(rows),
        title: SECURITY_CORPUS.hostileText[0],
        description: SECURITY_CORPUS.hostileText[1]
      }),
      new Set(),
      640,
      360,
      measure
    );
    expect(topScene.interactions).toHaveLength(SECURITY_CORPUS.hostileText.length);
    expect(topScene.marks.every((m) => (m.kind === 'rect' ? Number.isFinite(m.width) : true))).toBe(
      true
    );

    const timeDoc: ChartDocumentInput = {
      ...baseTimeLine({
        annotations: SECURITY_CORPUS.hostileText.slice(0, 8).map((label, i) => ({
          time: Date.UTC(2026, 11, 7, 0, 0, 0) + i * 15_000,
          label,
          description: label,
          kind: i % 2 === 0 ? 'line' : 'point',
          ...(i % 2 === 1 ? { value: '15' } : {})
        }))
      }),
      semantics: {
        time: {
          kind: 'points',
          field: 'ts',
          gapIntervals: [
            {
              start: Date.UTC(2026, 11, 7, 0, 0, 30),
              end: Date.UTC(2026, 11, 7, 0, 1, 0),
              label: SECURITY_CORPUS.hostileText[5]
            }
          ]
        }
      }
    };
    const timeScene = layoutChart(compileChart(timeDoc), new Set(), 640, 240, measure);
    expect(timeScene.gaps).toHaveLength(1);
    expect(timeScene.annotations?.length).toBeGreaterThan(0);

    // Trace & profile tolerate hostile names/labels cleanly.
    const trace = compileTrace({
      version: 1,
      kind: 'trace',
      title: SECURITY_CORPUS.hostileText[0],
      spans: SECURITY_CORPUS.hostileText.slice(0, 5).map((name, i) => ({
        id: `s${i}`,
        ...(i > 0 ? { parentId: 's0' } : {}),
        name,
        service: SECURITY_CORPUS.hostileText[5],
        startTimeNs: String(i * 1000),
        endTimeNs: String(i * 1000 + 500)
      }))
    });
    const traceScene = layoutTrace(createTraceView(trace, new Set()), 640, 240, measure, {
      start: 0,
      end: 1,
      scrollOffset: 0
    });
    expect(traceScene.marks.length).toBeGreaterThan(0);

    const profile = compileProfile({
      version: 1,
      kind: 'profile',
      title: SECURITY_CORPUS.hostileText[1],
      unit: 'samples',
      frames: SECURITY_CORPUS.hostileText.slice(0, 5).map((name, i) => ({
        id: `f${i}`,
        ...(i > 0 ? { parentId: 'f0' } : {}),
        name,
        selfWeight: '10'
      }))
    });
    const profileScene = layoutProfile(createProfileView(profile, new Set()), 640, 240, measure, {
      start: 0,
      end: 1,
      scrollOffset: 0
    });
    expect(profileScene.marks.length).toBeGreaterThan(0);
  });

  it('rejects over-limit strings and hostile non-numeric sparkline values consistently', () => {
    const over = SECURITY_CORPUS.overLimitText;
    expect(() => parseChartDocument({ ...baseTopList([['a', '1']]), title: over })).toThrow(
      ChartValidationError
    );
    expect(() => parseChartDocument({ ...baseTopList([['a', '1']]), description: over })).toThrow(
      ChartValidationError
    );
    expect(() => parseChartDocument(baseTopList([[over, '1']]))).toThrow(ChartValidationError);
    expect(() =>
      parseChartDocument(
        baseTimeLine({ annotations: [{ time: '2026-12-07T00:01:00Z', label: over }] })
      )
    ).toThrow(ChartValidationError);
    expect(() =>
      parseChartDocument({
        ...baseTimeLine(),
        semantics: {
          time: {
            kind: 'points',
            field: 'ts',
            gapIntervals: [
              {
                start: Date.UTC(2026, 11, 7, 0, 0, 30),
                end: Date.UTC(2026, 11, 7, 0, 1, 0),
                label: over
              }
            ]
          }
        }
      })
    ).toThrow(ChartValidationError);

    for (const nonNumeric of ['NaN', 'Infinity', '-Infinity', '<script>', '1;alert(1)', '']) {
      expect(() => validateSparklineValues([nonNumeric])).toThrow(TypeError);
      expect(() =>
        parseChartDocument(baseTopList([['svc', '10']], { rowSparklines: { svc: [nonNumeric] } }))
      ).toThrow(ChartValidationError);
    }
  });
});
