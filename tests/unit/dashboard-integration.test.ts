import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import schema from '../../schemas/v1/document.schema.json';
import { compileChart, compileProfile, compileTrace, layoutChart } from '../../src/index.js';
import { fromQueryResult, inferChartSpec } from '../../src/infer.js';
import { createApproxMeasureText, renderDocumentToSvg } from '../../src/svg.js';

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateSchema = ajv.compile(schema);

describe('v0.3.0 dashboard & observability cross-module integration', () => {
  it('validates and renders axis charts with timeZone, unitFamily, log/symlog yAxis, y2, thresholds, bands, and compare', () => {
    const doc = {
      version: 1 as const,
      title: 'API Gateway SLO Overview',
      data: {
        fields: [
          { name: 'ts', data_type: 'timestamp' as const },
          { name: 'bytes_in', data_type: 'number' as const },
          { name: 'bytes_prev', data_type: 'number' as const },
          { name: 'p25_ms', data_type: 'number' as const },
          { name: 'p50_ms', data_type: 'number' as const },
          { name: 'p75_ms', data_type: 'number' as const }
        ],
        rows: [
          ['2026-12-09T00:00:00Z', '1048576', '524288', '12', '20', '35'],
          ['2026-12-09T01:00:00Z', '1073741824', '805306368', '18', '45', '110'],
          ['2026-12-09T02:00:00Z', '2147483648', '1073741824', '25', '80', '280']
        ]
      },
      spec: {
        visualization: 'bar' as const,
        encoding: {
          x: 'ts',
          y: ['bytes_in'],
          y2: ['p50_ms'],
          bands: [{ low: 'p25_ms', high: 'p75_ms', series: 'p50_ms', label: 'p25–p75' }]
        }
      },
      semantics: {
        time: {
          kind: 'buckets' as const,
          field: 'ts',
          intervalMs: 3_600_000,
          window: {
            start: Date.parse('2026-12-09T00:00:00Z'),
            end: Date.parse('2026-12-09T03:00:00Z')
          },
          coverage: 'complete' as const
        }
      },
      options: {
        timeZone: 'UTC',
        yAxis: { scale: 'symlog' as const, min: '0' },
        values: [
          { field: 'bytes_in', unitFamily: 'bytes-iec' as const },
          { field: 'bytes_prev', unitFamily: 'bytes-iec' as const },
          { field: 'p50_ms', unitFamily: 'duration-ms' as const }
        ],
        seriesMarks: { p50_ms: 'line' as const },
        compare: [{ field: 'bytes_in', baseline: 'bytes_prev', label: 'vs -1d' }],
        thresholds: [{ value: '1610612736', label: 'Quota 1.5 GiB', tone: 'warning' as const }],
        annotations: [
          {
            time: '2026-12-09T01:00:00Z',
            endTime: '2026-12-09T02:00:00Z',
            label: 'Traffic burst'
          }
        ]
      }
    };

    expect(validateSchema(doc)).toBe(true);
    const compiled = compileChart(doc);
    const scene = layoutChart(compiled, new Set(), 720, 280, createApproxMeasureText(), 'full');

    expect(scene.xTitle).toContain('UTC');
    expect(scene.yTicks.some((t) => /KiB|MiB|GiB|B/.test(t.label))).toBe(true);
    const interaction = scene.interactions.find((i) => i.key.startsWith('time:'));
    expect(
      interaction?.tooltip.rows.some((r) => r.value.includes('MiB') || r.value.includes('GiB'))
    ).toBe(true);
    expect(
      interaction?.tooltip.rows.some((r) => r.label === 'vs -1d' && r.value.includes('▲'))
    ).toBe(true);

    // Ensure y2-owned band expands y2 domain (to cover p75_ms=280) and projects onto y2 coordinates.
    const rightLabels = (scene.labels ?? []).filter(
      (m) => m.kind === 'text' && m.align === 'start'
    );
    expect(rightLabels.some((m) => m.kind === 'text' && /200|250|300/.test(m.text))).toBe(true);
    const bandMark = scene.marks.find(
      (m) => m.kind === 'path' && m.series === 'p50_ms' && m.opacity === 0.16
    );
    expect(bandMark?.kind).toBe('path');
    if (bandMark?.kind === 'path' && scene.rect) {
      const yCoords = [...bandMark.d.matchAll(/[ML][\d.]+,([\d.]+)/g)].map((m) => Number(m[1]));
      // p75_ms=280 at the peak must sit near the top of the plot, not squashed near plot.bottom
      expect(Math.min(...yCoords)).toBeLessThan(scene.rect.y + scene.rect.height * 0.4);
    }

    const svgLight = renderDocumentToSvg(doc, { theme: 'light', includeHeader: true });
    const svgDark = renderDocumentToSvg(doc, { theme: 'dark', includeHeader: true });
    expect(svgLight).toContain('<svg ');
    expect(svgLight).toContain('API Gateway SLO Overview');
    expect(svgDark).toContain('<svg ');
  });

  it('centers daily bar bucket ticks in UTC without emitting a trailing exclusive-end date tick', () => {
    const start = Date.parse('2026-12-03T00:00:00Z');
    const day = 86_400_000;
    const rows = Array.from({ length: 7 }, (_, i) => [
      new Date(start + i * day).toISOString(),
      String((i + 1) * 100)
    ]);
    const doc = {
      version: 1 as const,
      data: {
        fields: [
          { name: 'day', data_type: 'timestamp' as const },
          { name: 'compute', data_type: 'number' as const }
        ],
        rows
      },
      spec: {
        visualization: 'bar' as const,
        encoding: { x: 'day', y: ['compute'] }
      },
      semantics: {
        time: {
          kind: 'buckets' as const,
          field: 'day',
          intervalMs: day,
          window: { start, end: start + 7 * day },
          coverage: 'complete' as const
        }
      },
      options: { timeZone: 'UTC' }
    };
    const scene = layoutChart(
      compileChart(doc),
      new Set(),
      640,
      240,
      createApproxMeasureText(),
      'full'
    );
    const labels = scene.xTicks.map((t) => t.label);
    expect(labels).toContain('Dec 3');
    expect(labels).toContain('Dec 9');
    expect(labels).not.toContain('Dec 10');
  });

  it('validates trace waterfall + span events and differential flame profile against JSON Schema and SVG', () => {
    const traceDoc = {
      version: 1 as const,
      kind: 'trace' as const,
      title: 'Checkout request',
      options: { layout: 'waterfall' as const, showCriticalPath: true },
      spans: [
        {
          id: 'root',
          name: 'POST /checkout',
          service: 'edge',
          startTimeNs: '1000000000',
          endTimeNs: '1050000000',
          events: [{ timeNs: '1010000000', name: 'auth.verified', status: 'ok' as const }]
        },
        {
          id: 'db',
          parentId: 'root',
          name: 'INSERT orders',
          service: 'scopedb',
          startTimeNs: '1015000000',
          endTimeNs: '1048000000',
          status: 'error' as const,
          events: [{ timeNs: '1045000000', name: 'deadlock', status: 'error' as const }]
        }
      ]
    };
    expect(validateSchema(traceDoc)).toBe(true);
    const compiledTrace = compileTrace(traceDoc);
    expect(compiledTrace.criticalPath.has('db')).toBe(true);
    expect(renderDocumentToSvg(traceDoc, { theme: 'dark' })).toContain('<svg ');

    const profileDoc = {
      version: 1 as const,
      kind: 'profile' as const,
      unit: 'samples',
      options: { orientation: 'flame' as const },
      frames: [
        { id: 'main', name: 'main', selfWeight: '10', baselineSelfWeight: '10' },
        {
          id: 'scan',
          parentId: 'main',
          name: 'scan_segment',
          selfWeight: '190',
          baselineSelfWeight: '80'
        }
      ]
    };
    expect(validateSchema(profileDoc)).toBe(true);
    const compiledProfile = compileProfile(profileDoc);
    expect(compiledProfile.baselineTotalWeight).toBe(90n);
    expect(renderDocumentToSvg(profileDoc)).toContain('<svg ');
  });

  it('infers chart spec from raw ScopeDB query results and exports SVG via CLI', () => {
    const result = fromQueryResult({
      columns: [
        { name: 'query_id', data_type: 'uuid' },
        { name: 'bucket', data_type: 'timestamptz' },
        { name: 'scanned_bytes', data_type: 'uint64' }
      ],
      rows: [
        ['111', '2026-12-09T00:00:00Z', 1024n],
        ['222', '2026-12-09T01:00:00Z', 4096n]
      ]
    });
    const inferred = inferChartSpec(result);
    expect(inferred.scenario).toBe('timeseries');
    expect(inferred.spec?.visualization).toBe('line');

    const svgOut = execFileSync(
      process.execPath,
      ['node/cli.mjs', 'render', 'examples/documents/bar.json', '--format', 'svg', '-o', '-'],
      { encoding: 'utf8' }
    );
    expect(svgOut.trim().startsWith('<svg ')).toBe(true);
    expect(readFileSync('schemas/v1/document.schema.json', 'utf8')).toContain('"unitFamily"');
  });
});
