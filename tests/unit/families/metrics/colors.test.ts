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
    expect(series.map((item) => item.name)).toEqual(['NULL', '""', '"NULL"', 'INFO']);
    expect(series.slice(0, 3).map((item) => item.color)).toEqual([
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
      'grpc.status_code',
      'http_code'
    ]) {
      expect(semanticFamily(field)).toBe('http');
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
});
