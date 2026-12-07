import { describe, expect, it } from 'vitest';
import { resultColumnId as id } from '../../../../src/data/result.js';
import {
  resolveAutoSemanticFamily,
  semanticFamily,
  semanticPaint
} from '../../../../src/theme/colors.js';
import { buildChartDataset } from '../../../../src/families/metrics/dataset.js';
import { buildSeriesInfo, CHART_PALETTE } from '../../../../src/families/metrics/series.js';

const distribution = { kind: 'distribution' as const, category: id(0), value: id(1) };
const axis = { kind: 'axis' as const, x: id(0), y: [id(1)] };
function dataset(field: string, values: (string | null)[], amounts = values.map(() => '1')) {
  const rows = values.map((value, i) => [value, amounts[i]]);
  return buildChartDataset({
    fields: [
      { name: field, data_type: 'string' },
      { name: 'count', data_type: 'number' }
    ],
    rows
  });
}
const color = (role: string) => `var(--color-chart-semantic-${role})`;

describe('chart color strategies', () => {
  it('recognizes field roles, not arbitrary substrings or observed category values', () => {
    for (const field of [
      'level',
      'log.level',
      '@log_level',
      'severity',
      'event.status',
      'http.status_code'
    ])
      expect(semanticFamily(field)).not.toBeNull();
    for (const field of ['service', 'status_text', 'level_count', 'error_rate', 'severity_score'])
      expect(semanticFamily(field)).toBeNull();
    const ordinary = buildSeriesInfo(dataset('service', ['ERROR']), distribution);
    expect(ordinary[0].color).not.toBe(color('error'));
    expect(
      buildSeriesInfo(dataset('service', ['ERROR']), distribution, undefined, 'semantic')[0].color
    ).toBe(color('error'));
  });

  it('uses stable meaning-bearing colors for levels, aliases and independent subsets', () => {
    const values = ['INFO', ' warn ', 'ERROR', 'FATAL', 'debug', 'trace', 'vendor-custom'];
    const all = buildSeriesInfo(dataset('level', values), distribution);
    expect(all.map((item) => item.color)).toEqual(
      ['info', 'warning', 'error', 'critical', 'debug', 'trace', 'unknown'].map(color)
    );
    const subset = buildSeriesInfo(dataset('level', ['ERROR', 'INFO']), distribution);
    expect(subset).toEqual([all[2], all[0]]);
    expect(semanticPaint('warning', 'level')).toEqual(semanticPaint('WARN', 'level'));
    expect(semanticPaint('fatal', 'level').color).not.toBe(semanticPaint('error', 'level').color);
    expect(semanticPaint('__proto__', 'status').color).toBe(color('unknown'));
  });

  it('handles status words and HTTP families without treating numeric log levels as HTTP', () => {
    const values = [
      'success',
      'FAILED',
      'pending',
      'running',
      'cancelled',
      '200',
      '302',
      '404',
      '503',
      '600'
    ];
    expect(
      buildSeriesInfo(dataset('status', values), distribution).map((item) => item.color)
    ).toEqual(
      [
        'success',
        'error',
        'warning',
        'info',
        'unknown',
        'success',
        'info',
        'warning',
        'error',
        'unknown'
      ].map(color)
    );
    expect(semanticPaint('404', 'level').color).toBe(color('unknown'));
    expect(semanticPaint('2', 'level').color).toBe(color('unknown'));
  });

  it('keeps NULL, empty and literal NULL as distinct neutral breakdown identities', () => {
    const rows = [null, '', 'NULL', 'INFO'].map((value, i) => [
      `2026-09-15T0${i}:00:00Z`,
      value,
      '1'
    ]);
    const source = buildChartDataset({
      fields: [
        { name: 'time', data_type: 'timestamp' },
        { name: 'level', data_type: 'string' },
        { name: 'count', data_type: 'number' }
      ],
      rows
    });
    const mapping = { kind: 'axis' as const, x: id(0), y: [id(2)], groupBy: id(1) };
    const series = buildSeriesInfo(source, mapping);
    expect(series.map((item) => item.name)).toEqual(['INFO', '"NULL"', '""', 'NULL']);
    expect(series.map((item) => item.color)).toEqual([
      color('info'),
      color('unknown'),
      color('unknown'),
      color('unknown')
    ]);
  });

  it('ranks totals with deterministic ties, preserves category order and supports explicit overrides', () => {
    const source = dataset('service', ['worker', 'api', 'edge'], ['5', '10', '10']);
    const ranked = buildSeriesInfo(source, axis, undefined, 'ranked')[0].categories!;
    expect(ranked.map((item) => item.name)).toEqual(['worker', 'api', 'edge']);
    expect(ranked.map((item) => item.color)).toEqual([
      CHART_PALETTE[2],
      CHART_PALETTE[0],
      CHART_PALETTE[1]
    ]);
    const reverse = buildSeriesInfo(
      dataset('service', ['edge', 'api', 'worker'], ['10', '10', '5']),
      distribution,
      undefined,
      'ranked'
    );
    expect(Object.fromEntries(reverse.map((item) => [item.name, item.color]))).toEqual(
      Object.fromEntries(ranked.map((item) => [item.name, item.color]))
    );
    const semantic = buildSeriesInfo(
      dataset('level', ['ERROR', 'INFO']),
      distribution,
      new Map([['ERROR', CHART_PALETTE[2]]])
    );
    expect(semantic.map((item) => item.color)).toEqual([CHART_PALETTE[2], color('info')]);
  });

  it('recognizes OpenTelemetry, camelCase, and HTTP field conventions and value variants', () => {
    for (const field of [
      'severity_text',
      'severityText',
      'otel.severity_text',
      'attributes.severity_text',
      'severity_name',
      'level_name',
      'levelname',
      'logLevel',
      'lvl',
      'log_lvl',
      'sev'
    ]) {
      expect(semanticFamily(field)).toBe('level');
    }
    for (const field of [
      'http.response.status_code',
      'HTTPStatusCode',
      'statusCode',
      'http_code'
    ]) {
      expect(semanticFamily(field)).toBe('http');
    }
    for (const field of [
      'rpc.grpc.status_code',
      'grpc.status_code',
      'grpc_status',
      'grpcStatusCode',
      'grpc.code'
    ]) {
      expect(semanticFamily(field)).toBe('grpc');
    }
    for (const field of ['severity_number', 'service, status', 'relevel', 'status_id']) {
      expect(semanticFamily(field)).toBeNull();
    }

    expect(buildSeriesInfo(dataset('severity_text', ['INFO']), distribution)[0].color).toBe(
      color('info')
    );

    expect(semanticPaint('INFO2', 'level').color).toBe(color('info'));
    expect(semanticPaint('WARN3', 'level').color).toBe(color('warning'));
    expect(semanticPaint('ERROR4', 'level').color).toBe(color('error'));
    expect(semanticPaint('FATAL2', 'level').color).toBe(color('critical'));
    expect(semanticPaint('DEBUG2', 'level').color).toBe(color('debug'));
    expect(semanticPaint('TRACE2', 'level')).toMatchObject({
      color: color('trace'),
      lineType: 'dashed'
    });
    expect(semanticPaint('LOG_LEVEL_WARN', 'level').color).toBe(color('warning'));
    expect(semanticPaint('STATUS_CODE_OK', 'http').color).toBe(color('success'));
    expect(semanticPaint('STATUS_CODE_ERROR', 'http').color).toBe(color('error'));
    expect(semanticPaint('STATUS_CODE_UNSET', 'http').color).toBe(color('unknown'));
    expect(semanticPaint('2xx', 'http').color).toBe(color('success'));
    expect(semanticPaint('4XX', 'status').color).toBe(color('warning'));
    expect(semanticPaint('5xx', 'http').color).toBe(color('error'));
    expect(semanticPaint('2xx', 'level').color).toBe(color('unknown'));
    expect(semanticPaint('timed out', 'status').color).toBe(color('error'));
    expect(semanticPaint('in-progress', 'status').color).toBe(color('info'));
  });

  it('falls back to categorical colors when an explicit semantic field only holds non-semantic values', () => {
    const businessStatus = buildSeriesInfo(
      dataset('status', ['draft', 'published', 'archived']),
      distribution
    );
    expect(businessStatus.every((item) => item.color !== color('unknown'))).toBe(true);
    expect(
      businessStatus.every((item) => (CHART_PALETTE as readonly string[]).includes(item.color))
    ).toBe(true);

    const axisStatus = buildSeriesInfo(dataset('status', ['draft', 'published', 'archived']), axis);
    expect(axisStatus[0].categories).toBeUndefined();
    expect(axisStatus[0].color).toBe(CHART_PALETTE[0]);

    const tiers = buildSeriesInfo(dataset('level', ['gold', 'silver', 'bronze']), distribution);
    expect(tiers.every((item) => item.color !== color('unknown'))).toBe(true);

    const forced = buildSeriesInfo(
      dataset('status', ['draft', 'published']),
      distribution,
      undefined,
      'semantic'
    );
    expect(forced.map((item) => item.color)).toEqual([color('unknown'), color('unknown')]);

    expect(
      buildSeriesInfo(dataset('status_code', ['STATUS_CODE_UNSET']), distribution)[0].color
    ).toBe(color('unknown'));
    expect(
      buildSeriesInfo(dataset('severity_text', [null]), distribution, undefined, 'auto', true)[0]
        .color
    ).toBe(color('unknown'));
  });

  it('infers semantic palettes via cohort consensus on arbitrary fields without false positives', () => {
    const customLevels = buildSeriesInfo(
      dataset('kind', ['INFO', 'WARN', 'ERROR', 'AUDIT']),
      distribution
    );
    expect(customLevels.map((item) => item.color)).toEqual(
      ['info', 'warning', 'error', 'unknown'].map(color)
    );

    const axisCustomLevels = buildSeriesInfo(dataset('kind', ['INFO', 'WARN', 'ERROR']), axis);
    expect(axisCustomLevels[0].categories?.map((item) => item.color)).toEqual(
      ['info', 'warning', 'error'].map(color)
    );

    const withNullAndOther = buildSeriesInfo(
      dataset('custom_col', ['INFO', 'WARN', 'ERROR', null, '', 'Other']),
      distribution,
      new Map([['Other', color('unknown')]]),
      'auto',
      true
    );
    expect(withNullAndOther.map((item) => item.color)).toEqual(
      ['info', 'warning', 'error', 'unknown', 'unknown', 'unknown'].map(color)
    );

    expect(
      buildSeriesInfo(dataset('response_code', ['200', '404', '500']), distribution).map(
        (item) => item.color
      )
    ).toEqual(['success', 'warning', 'error'].map(color));
    expect(
      buildSeriesInfo(dataset('status_class', ['2xx', '4xx', '5xx']), distribution).map(
        (item) => item.color
      )
    ).toEqual(['success', 'warning', 'error'].map(color));

    expect(
      buildSeriesInfo(
        dataset('span_result', ['STATUS_CODE_OK', 'STATUS_CODE_UNSET']),
        distribution
      ).map((item) => item.color)
    ).toEqual([color('success'), color('unknown')]);
    expect(resolveAutoSemanticFamily('span_result', ['STATUS_CODE_UNSET', 'CANCELLED'])).toBeNull();

    expect(resolveAutoSemanticFamily('service', ['api', 'worker', 'alert'])).toBeNull();
    expect(resolveAutoSemanticFamily('service', ['ERROR'])).toBeNull();
    expect(resolveAutoSemanticFamily('service', ['ERROR', ' error '])).toBeNull();
    expect(resolveAutoSemanticFamily('packet_size', ['128', '256', '512'])).toBeNull();
    expect(
      resolveAutoSemanticFamily('latency_bucket', ['100', '200', '300', '400', '500'])
    ).toBeNull();
    expect(resolveAutoSemanticFamily(undefined, ['error', 'warning'])).toBeNull();

    const metricOnly = buildChartDataset({
      fields: [
        { name: 'time', data_type: 'timestamp' },
        { name: 'error', data_type: 'number' },
        { name: 'warning', data_type: 'number' }
      ],
      rows: [['2026-09-15T00:00:00Z', '10', '4']]
    });
    const metricSeries = buildSeriesInfo(metricOnly, {
      kind: 'axis',
      x: id(0),
      y: [id(1), id(2)]
    });
    expect(
      metricSeries.every((item) => (CHART_PALETTE as readonly string[]).includes(item.color))
    ).toBe(true);
  });

  it('honors explicit series and category overrides on categorical axes consistently with distribution charts', () => {
    const metricOverride = buildSeriesInfo(
      dataset('kind', ['INFO', 'ERROR']),
      axis,
      new Map([['count', '#123456']])
    );
    expect(metricOverride[0].color).toBe('#123456');
    expect(metricOverride[0].categories).toBeUndefined();

    const mixedOverride = buildSeriesInfo(
      dataset('kind', ['INFO', 'ERROR']),
      axis,
      new Map([
        ['count', '#123456'],
        ['ERROR', '#ff0000']
      ])
    );
    expect(mixedOverride[0].color).toBe('#123456');
    expect(mixedOverride[0].categories?.map((item) => [item.name, item.color])).toEqual([
      ['ERROR', '#ff0000']
    ]);

    const customOverride = new Map([['custom', '#123456']]);
    const donutSeries = buildSeriesInfo(
      dataset('kind', ['INFO', 'WARN', 'custom']),
      distribution,
      customOverride
    );
    const axisSeries = buildSeriesInfo(
      dataset('kind', ['INFO', 'WARN', 'custom']),
      axis,
      customOverride
    );
    expect(donutSeries.map((item) => item.color)).toEqual([
      color('info'),
      color('warning'),
      '#123456'
    ]);
    expect(axisSeries[0].categories?.map((item) => item.color)).toEqual(
      donutSeries.map((item) => item.color)
    );

    const manyServices = Array.from({ length: 2_000 }, (_, i) => `svc-${i}`);
    const ordinaryOverride = buildSeriesInfo(
      dataset('service', manyServices),
      axis,
      new Map([['svc-0', '#123456']])
    );
    expect(ordinaryOverride[0].color).toBe(CHART_PALETTE[0]);
    expect(ordinaryOverride[0].categories).toHaveLength(1);
    expect(ordinaryOverride[0].categories?.[0]).toMatchObject({ name: 'svc-0', color: '#123456' });
  });

  it('keeps painted semantic colors stable before and after filtering on explicit semantic fields', () => {
    for (const [allValues, filteredValue, expectedRole] of [
      [['ERROR', 'ERROR4'], 'ERROR4', 'error'],
      [['INFO', 'DEBUG'], 'DEBUG', 'debug'],
      [['INFO', 'TRACE'], 'TRACE', 'trace']
    ] as const) {
      const before = buildSeriesInfo(dataset('status', [...allValues]), distribution);
      const after = buildSeriesInfo(dataset('status', [filteredValue]), distribution);
      expect(before[1].color).toBe(color(expectedRole));
      expect(after[0].color).toBe(before[1].color);
    }
  });

  it('rejects round numeric bucket cohorts while preserving mixed HTTP codes and explicit HTTP/gRPC fields', () => {
    for (const buckets of [
      ['100', '200', '300', '400', '500'],
      ['200', '300', '400', '500'],
      ['200', '400', '500'],
      ['200', '500']
    ]) {
      expect(resolveAutoSemanticFamily('latency_bucket', buckets)).toBeNull();
    }

    expect(
      buildSeriesInfo(dataset('http.status_code', ['200', '400', '500']), distribution).map(
        (item) => item.color
      )
    ).toEqual(['success', 'warning', 'error'].map(color));

    expect(
      buildSeriesInfo(dataset('outcome', ['OK', 'failed', '200', '500']), distribution).map(
        (item) => item.color
      )
    ).toEqual(['success', 'error', 'success', 'error'].map(color));
    expect(
      buildSeriesInfo(dataset('outcome', ['OK', 'failed', '100', '300']), distribution).map(
        (item) => item.color
      )
    ).toEqual(['success', 'error', 'info', 'info'].map(color));

    const grpcPairs = [
      ['0', 'OK', 'success'],
      ['1', 'CANCELLED', 'unknown'],
      ['2', 'UNKNOWN', 'error'],
      ['3', 'INVALID_ARGUMENT', 'warning'],
      ['4', 'DEADLINE_EXCEEDED', 'error'],
      ['5', 'NOT_FOUND', 'warning'],
      ['6', 'ALREADY_EXISTS', 'warning'],
      ['7', 'PERMISSION_DENIED', 'warning'],
      ['8', 'RESOURCE_EXHAUSTED', 'warning'],
      ['9', 'FAILED_PRECONDITION', 'warning'],
      ['10', 'ABORTED', 'error'],
      ['11', 'OUT_OF_RANGE', 'warning'],
      ['12', 'UNIMPLEMENTED', 'error'],
      ['13', 'INTERNAL', 'error'],
      ['14', 'UNAVAILABLE', 'error'],
      ['15', 'DATA_LOSS', 'error'],
      ['16', 'UNAUTHENTICATED', 'warning']
    ] as const;
    for (const [code, name, expectedRole] of grpcPairs) {
      expect(semanticPaint(code, 'grpc')).toEqual(semanticPaint(name, 'grpc'));
      expect(semanticPaint(code, 'grpc').color).toBe(color(expectedRole));
    }
    expect(
      buildSeriesInfo(dataset('rpc.grpc.status_code', ['0', '1', '7', '14']), distribution).map(
        (item) => item.color
      )
    ).toEqual(['success', 'unknown', 'warning', 'error'].map(color));
    expect(buildSeriesInfo(dataset('rpc.grpc.status_code', ['1']), distribution)[0].color).toBe(
      color('unknown')
    );

    for (const field of ['retry_count', 'status', 'level']) {
      const result = buildSeriesInfo(dataset(field, ['0', '7', '14']), distribution);
      expect(
        result.every((item) => (CHART_PALETTE as readonly string[]).includes(item.color))
      ).toBe(true);
    }
  });

  it('orders grouped semantic axis series calm-to-severe while keeping distribution value-descending', () => {
    const groupedAxis = (field: string, values: (string | null)[]) =>
      buildChartDataset({
        fields: [
          { name: 'time', data_type: 'timestamp' },
          { name: field, data_type: 'string' },
          { name: 'count', data_type: 'number' }
        ],
        rows: values.map((v, i) => [`2026-10-01T00:0${i}:00Z`, v, String((i + 1) * 10)])
      });
    const mapping = { kind: 'axis' as const, x: id(0), y: [id(2)], groupBy: id(1) };

    expect(
      buildSeriesInfo(
        groupedAxis('severity_text', [
          'Other',
          'FATAL',
          'INFO2',
          null,
          'ERROR',
          'INFO',
          'WARN',
          'DEBUG',
          'TRACE'
        ]),
        mapping,
        new Map([['Other', 'var(--color-chart-semantic-unknown)']])
      ).map((item) => item.name)
    ).toEqual(['TRACE', 'DEBUG', 'INFO', 'INFO2', 'WARN', 'ERROR', 'FATAL', 'Other', 'NULL']);

    const recolored = buildSeriesInfo(
      groupedAxis('severity_text', ['ERROR', 'INFO', 'WARN']),
      mapping,
      new Map([['INFO', 'var(--color-chart-series-3)']])
    );
    expect(recolored.map((item) => item.name)).toEqual(['INFO', 'WARN', 'ERROR']);
    expect(recolored[0].color).toBe('var(--color-chart-series-3)');

    expect(
      buildSeriesInfo(
        groupedAxis('http.response.status_code', [
          '503',
          '404',
          '200',
          '304',
          '101',
          '400',
          '201',
          '500'
        ]),
        mapping
      ).map((item) => item.name)
    ).toEqual(['101', '200', '201', '304', '400', '404', '500', '503']);

    expect(
      buildSeriesInfo(
        groupedAxis('rpc.grpc.status_code', ['13', '404', '0', '5', '1', '14', '3']),
        mapping
      ).map((item) => item.name)
    ).toEqual(['0', '3', '5', '13', '14', '404', '1']);

    expect(
      buildSeriesInfo(groupedAxis('tag', ['ERROR', 'INFO', 'WARN']), mapping).map(
        (item) => item.name
      )
    ).toEqual(['INFO', 'WARN', 'ERROR']);

    expect(
      buildSeriesInfo(
        dataset('severity_text', ['ERROR', 'INFO', 'WARN'], ['100', '50', '25']),
        distribution
      ).map((item) => item.name)
    ).toEqual(['ERROR', 'INFO', 'WARN']);
  });

  it('keeps default consistent colors pairwise distinct within a chart while preserving cross-chart identity', () => {
    // Previously, ParquetScan and HashAgg both hashed to CHART_PALETTE[0] under field "stage".
    const stages = ['ParquetScan', 'HashJoin', 'HashAgg', 'Sort + Output'];
    const amounts = ['420', '280', '195', '105'];
    const donut = buildSeriesInfo(dataset('stage', stages, amounts), distribution);
    expect(donut).toHaveLength(4);
    expect(new Set(donut.map((item) => item.color)).size).toBe(4);
    expect(donut.map((item) => item.color)).toEqual(
      buildSeriesInfo(dataset('stage', stages, amounts), distribution, undefined, 'consistent').map(
        (item) => item.color
      )
    );

    // Row-order invariance: reversing rows keeps the exact same category-to-color mapping.
    const reversed = buildSeriesInfo(
      dataset('stage', [...stages].reverse(), [...amounts].reverse()),
      distribution
    );
    expect(Object.fromEntries(reversed.map((item) => [item.name, item.color]))).toEqual(
      Object.fromEntries(donut.map((item) => [item.name, item.color]))
    );

    // Non-colliding categories retain their exact FNV-1a hash slot across different charts,
    // even when other categories in the chart collide and probe past their home slot.
    const soloJoin = buildSeriesInfo(dataset('stage', ['HashJoin']), distribution);
    const soloSort = buildSeriesInfo(dataset('stage', ['Sort + Output']), distribution);
    const soloSpill = buildSeriesInfo(dataset('stage', ['Spill']), distribution);
    const byName = Object.fromEntries(donut.map((item) => [item.name, item.color]));
    expect(byName.HashJoin).toBe(soloJoin[0].color);
    expect(byName['Sort + Output']).toBe(soloSort[0].color);
    const withSpill = buildSeriesInfo(
      dataset('stage', ['ParquetScan', 'HashAgg', 'Spill']),
      distribution
    );
    expect(new Set(withSpill.map((item) => item.color)).size).toBe(3);
    expect(withSpill.find((item) => item.name === 'Spill')?.color).toBe(soloSpill[0].color);

    // Exactly 10 distinct categories fill all 10 palette slots with no duplicates.
    const ten = buildSeriesInfo(
      dataset(
        'stage',
        Array.from({ length: CHART_PALETTE.length }, (_, i) => `stage-${i}`)
      ),
      distribution
    );
    expect(new Set(ten.map((item) => item.color)).size).toBe(CHART_PALETTE.length);

    // More than 10 categories wrap cleanly and balance reuse across every palette slot.
    const twelve = buildSeriesInfo(
      dataset(
        'stage',
        Array.from({ length: CHART_PALETTE.length + 2 }, (_, i) => `stage-${i}`)
      ),
      distribution
    );
    expect(twelve).toHaveLength(CHART_PALETTE.length + 2);
    const usage = new Map<string, number>();
    for (const item of twelve) usage.set(item.color, (usage.get(item.color) ?? 0) + 1);
    expect(usage.size).toBe(CHART_PALETTE.length);
    expect([...usage.values()].every((count) => count >= 1 && count <= 2)).toBe(true);

    // Explicit palette overrides (fill or -line tokens) reserve their slot during probing,
    // while overrides for absent categories do not displace visible ones.
    const overrideProbed = buildSeriesInfo(
      dataset('stage', stages, amounts),
      distribution,
      new Map([
        ['Sort + Output', CHART_PALETTE[0]],
        ['absent-stage', CHART_PALETTE[7]]
      ])
    );
    expect(new Set(overrideProbed.map((item) => item.color)).size).toBe(4);
    expect(overrideProbed.find((item) => item.name === 'Sort + Output')?.color).toBe(
      CHART_PALETTE[0]
    );
    expect(overrideProbed.find((item) => item.name === 'HashJoin')?.color).toBe(soloJoin[0].color);

    const lineTokenOverride = buildSeriesInfo(
      dataset('stage', ['HashAgg', 'Sort + Output']),
      distribution,
      new Map([['Sort + Output', 'var(--color-chart-series-1-line)']])
    );
    expect(lineTokenOverride[0].color).toBe(CHART_PALETTE[1]);
    expect(lineTokenOverride[1].color).toBe('var(--color-chart-series-1-line)');

    // 8-slice donut under default strategy (colorStrategy omitted) produces 8 pairwise-distinct colors.
    const services = [
      'query-engine',
      'ingest-worker',
      'compactor',
      'auth-proxy',
      'scheduler',
      'gc-sweep',
      'wal-flush',
      'meta-sync'
    ];
    const counts = ['428', '192', '84', '36', '26', '18', '14', '11'];
    const eightSlice = buildSeriesInfo(dataset('service', services, counts), distribution);
    expect(eightSlice).toHaveLength(8);
    expect(new Set(eightSlice.map((item) => item.color)).size).toBe(8);
    const eightSliceReversed = buildSeriesInfo(
      dataset('service', [...services].reverse(), [...counts].reverse()),
      distribution
    );
    expect(Object.fromEntries(eightSliceReversed.map((item) => [item.name, item.color]))).toEqual(
      Object.fromEntries(eightSlice.map((item) => [item.name, item.color]))
    );
  });
});
