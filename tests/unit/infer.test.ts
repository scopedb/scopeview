import { describe, expect, it } from 'vitest';
import type { ResultSet } from '../../src/data/result.js';
import { compileChart } from '../../src/families/metrics/document.js';
import type { ChartSpec } from '../../src/families/metrics/spec.js';
import {
  availableVisualizations,
  coerceChartSpec,
  fromQueryResult,
  inferChartSpec,
  normalizeDataType
} from '../../src/infer.js';

const compiles = (data: ResultSet, spec: ChartSpec) =>
  compileChart({ version: 1, data, spec }).config.displayType;

const timeseries: ResultSet = {
  fields: [
    { name: 'ts', data_type: 'timestamp' },
    { name: 'level', data_type: 'string' },
    { name: 'count', data_type: 'number' }
  ],
  rows: [
    ['2026-01-01T00:00:00Z', 'info', '10'],
    ['2026-01-01T00:00:00Z', 'error', '2'],
    ['2026-01-01T00:01:00Z', 'info', '12'],
    ['2026-01-01T00:01:00Z', 'error', '1']
  ]
};

describe('normalizeDataType', () => {
  it('maps numeric types case-insensitively, ignoring nullability', () => {
    for (const type of [
      'number',
      'INT',
      'integer',
      'int8',
      'Int64',
      'int128',
      'uint32',
      'UInt64',
      'bigint',
      'smallint',
      'tinyint',
      'float',
      'Float64',
      'double',
      'real',
      'decimal',
      'DECIMAL(18, 4)',
      'numeric(10,2)',
      ' int64? ',
      'int32 NULL',
      'float64 not null',
      'Nullable(Int64)'
    ])
      expect(normalizeDataType(type), type).toBe('number');
  });
  it('maps temporal types', () => {
    for (const type of [
      'timestamp',
      'TIMESTAMPTZ',
      'timestamp_tz',
      'timestamp_ntz',
      'timestamp(6)',
      'datetime',
      'DateTime64(3)',
      'date',
      'timestamp?'
    ])
      expect(normalizeDataType(type), type).toBe('timestamp');
  });
  it('maps everything else to string', () => {
    for (const type of [
      'string',
      'varchar(32)',
      'text',
      'char',
      'boolean',
      'bool',
      'variant',
      'object',
      'array',
      'json',
      'uuid',
      'binary',
      'interval',
      '',
      'integers'
    ])
      expect(normalizeDataType(type), type).toBe('string');
  });
});

describe('fromQueryResult', () => {
  it('converts cells losslessly to strings or null', () => {
    const result = fromQueryResult({
      fields: [
        { name: 'n', data_type: 'int64' },
        { name: 'f', type: 'float64' },
        { name: 's', data_type: 'string' },
        { name: 't', data_type: 'timestamp' },
        { name: 'v', data_type: 'variant' },
        { name: 'b', data_type: 'boolean' }
      ],
      rows: [
        [9007199254740993n, 1.5, 'a', new Date(Date.UTC(2026, 0, 1)), { a: [1, 2] }, true],
        [null, Number.NaN, Number.POSITIVE_INFINITY, '2026-01-01', [1, 'x'], false],
        [undefined, Number.NEGATIVE_INFINITY, null, 0, null, null]
      ]
    });
    expect(result.fields).toEqual([
      { name: 'n', data_type: 'number' },
      { name: 'f', data_type: 'number' },
      { name: 's', data_type: 'string' },
      { name: 't', data_type: 'timestamp' },
      { name: 'v', data_type: 'string' },
      { name: 'b', data_type: 'string' }
    ]);
    expect(result.rows).toEqual([
      ['9007199254740993', '1.5', 'a', '2026-01-01T00:00:00.000Z', '{"a":[1,2]}', 'true'],
      [null, null, 'Infinity', '2026-01-01', '[1,"x"]', 'false'],
      [null, null, null, '1970-01-01T00:00:00.000Z', null, null]
    ]);
  });
  it('accepts columns and produces documents that parse', () => {
    const data = fromQueryResult({
      columns: [
        { name: 'service', type: 'varchar' },
        { name: 'requests', type: 'bigint' }
      ],
      rows: [
        ['api', 120n],
        ['worker', '80'],
        ['idle', Number.NaN],
        ['broken', 'not a number']
      ]
    });
    expect(data.rows).toEqual([
      ['api', '120'],
      ['worker', '80'],
      ['idle', null],
      ['broken', null]
    ]);
    const { spec } = inferChartSpec(data);
    expect(spec).not.toBeNull();
    expect(() => compiles(data, spec!)).not.toThrow();
  });
  it('rejects malformed input', () => {
    expect(() => fromQueryResult({ rows: [] })).toThrow(TypeError);
    expect(() => fromQueryResult({ fields: [{ name: 'a' }], rows: [1] as never })).toThrow(
      TypeError
    );
  });
});

describe('inferChartSpec', () => {
  it('reads a single numeric row as key figures', () => {
    const data: ResultSet = {
      fields: [
        { name: 'p50', data_type: 'number' },
        { name: 'p99', data_type: 'number' },
        { name: 'max', data_type: 'number' },
        { name: 'min', data_type: 'number' },
        { name: 'count', data_type: 'number' }
      ],
      rows: [['1', '2', '3', '0', '9']]
    };
    const inference = inferChartSpec(data);
    expect(inference.scenario).toBe('single-aggregate');
    expect(inference.confidence).toBe('high');
    expect(inference.spec).toEqual({
      visualization: 'big-number',
      encoding: {
        values: ['p50', 'p99', 'max', 'min'].map((name) => ({
          name,
          occurrence: 0,
          data_type: 'number'
        }))
      }
    });
    expect(compiles(data, inference.spec!)).toBe('big-number');
  });

  it('splits a single time-series measure by a low-cardinality category', () => {
    const inference = inferChartSpec(timeseries);
    expect(inference.scenario).toBe('timeseries');
    expect(inference.confidence).toBe('high');
    expect(inference.spec).toEqual({
      visualization: 'line',
      encoding: {
        x: { name: 'ts', occurrence: 0, data_type: 'timestamp' },
        y: [{ name: 'count', occurrence: 0, data_type: 'number' }],
        series: { name: 'level', occurrence: 0, data_type: 'string' }
      }
    });
    expect(compiles(timeseries, inference.spec!)).toBe('line');
  });

  it('prefers varying timestamps and plots several measures together', () => {
    const data: ResultSet = {
      fields: [
        { name: 'snapshot_at', data_type: 'timestamp' },
        { name: 'bucket', data_type: 'timestamp' },
        { name: 'request_id', data_type: 'number' },
        { name: 'p50', data_type: 'number' },
        { name: 'p99', data_type: 'number' }
      ],
      rows: [
        ['2026-02-01T00:00:00Z', '2026-01-01T00:00:00Z', '1', '5', '9'],
        ['2026-02-01T00:00:00Z', '2026-01-01T00:01:00Z', '2', '6', '9'],
        ['2026-02-01T00:00:00Z', '2026-01-01T00:02:00Z', '3', '4', '9']
      ]
    };
    const inference = inferChartSpec(data);
    expect(inference.scenario).toBe('timeseries');
    expect(inference.spec).toEqual({
      visualization: 'line',
      encoding: {
        x: { name: 'bucket', occurrence: 0, data_type: 'timestamp' },
        y: [
          { name: 'p50', occurrence: 0, data_type: 'number' },
          { name: 'p99', occurrence: 0, data_type: 'number' }
        ]
      }
    });
    expect(compiles(data, inference.spec!)).toBe('line');
  });

  it('detects a unique two-dimensional matrix', () => {
    const data: ResultSet = {
      fields: [
        { name: 'region', data_type: 'string' },
        { name: 'tier', data_type: 'string' },
        { name: 'latency', data_type: 'number' }
      ],
      rows: [
        ['us', 'free', '1'],
        ['us', 'paid', '2'],
        ['eu', 'free', '3'],
        ['eu', 'paid', '4']
      ]
    };
    const inference = inferChartSpec(data);
    expect(inference.scenario).toBe('heatmap');
    expect(inference.spec).toEqual({
      visualization: 'heatmap',
      encoding: {
        x: { name: 'region', occurrence: 0, data_type: 'string' },
        y: { name: 'tier', occurrence: 0, data_type: 'string' },
        value: { name: 'latency', occurrence: 0, data_type: 'number' }
      }
    });
    expect(compiles(data, inference.spec!)).toBe('heatmap');
  });

  it('compares measures as a relationship, skipping identifiers', () => {
    const data: ResultSet = {
      fields: [
        { name: 'userId', data_type: 'number' },
        { name: 'kind', data_type: 'string' },
        { name: 'latency', data_type: 'number' },
        { name: 'throughput', data_type: 'number' },
        { name: 'bytes', data_type: 'number' }
      ],
      rows: [
        ['1', 'a', '1', '2', '10'],
        ['2', 'b', '2', '3', '20'],
        ['3', 'a', '3', '1', '30']
      ]
    };
    const inference = inferChartSpec(data);
    expect(inference.scenario).toBe('relationship');
    expect(inference.spec).toEqual({
      visualization: 'scatter',
      encoding: {
        x: { name: 'latency', occurrence: 0, data_type: 'number' },
        y: { name: 'throughput', occurrence: 0, data_type: 'number' },
        size: { name: 'bytes', occurrence: 0, data_type: 'number' },
        color: { name: 'kind', occurrence: 0, data_type: 'string' }
      }
    });
    expect(compiles(data, inference.spec!)).toBe('scatter');
  });

  it('ranks a short non-negative distribution', () => {
    const data: ResultSet = {
      fields: [
        { name: 'service', data_type: 'string' },
        { name: 'requests', data_type: 'number' }
      ],
      rows: [
        ['api', '120'],
        ['worker', '80'],
        ['idle', '0'],
        ['missing', null]
      ]
    };
    const inference = inferChartSpec(data);
    expect(inference.scenario).toBe('distribution');
    expect(inference.spec?.visualization).toBe('top-list');
    expect(compiles(data, inference.spec!)).toBe('top-list');
  });

  it('falls back to categorical bars for signed or long results', () => {
    const data: ResultSet = {
      fields: [
        { name: 'service', data_type: 'string' },
        { name: 'delta', data_type: 'number' }
      ],
      rows: [
        ['api', '-3'],
        ['worker', '4']
      ]
    };
    const inference = inferChartSpec(data);
    expect(inference.scenario).toBe('categorical');
    expect(inference.spec).toEqual({
      visualization: 'bar',
      encoding: {
        x: { name: 'service', occurrence: 0, data_type: 'string' },
        y: [{ name: 'delta', occurrence: 0, data_type: 'number' }]
      }
    });
    expect(compiles(data, inference.spec!)).toBe('bar');
  });

  it('uses a table when nothing encodes the result', () => {
    for (const data of [
      {
        fields: [
          { name: 'trace_id', data_type: 'string' },
          { name: 'message', data_type: 'string' }
        ],
        rows: [
          ['a', 'x'],
          ['b', 'y']
        ]
      },
      {
        fields: [
          { name: 'session_uuid', data_type: 'string' },
          { name: 'id', data_type: 'number' }
        ],
        rows: [
          ['a', '1'],
          ['b', '2']
        ]
      }
    ] satisfies ResultSet[]) {
      const inference = inferChartSpec(data);
      expect(inference).toMatchObject({ scenario: 'table-only', spec: null, confidence: 'low' });
    }
  });

  it('disambiguates duplicate field names with occurrences', () => {
    const data: ResultSet = {
      fields: [
        { name: 'ts', data_type: 'timestamp' },
        { name: 'value', data_type: 'number' },
        { name: 'value', data_type: 'number' }
      ],
      rows: [
        ['2026-01-01T00:00:00Z', '1', '2'],
        ['2026-01-01T00:01:00Z', '2', '3']
      ]
    };
    const { spec } = inferChartSpec(data);
    expect(spec?.visualization).toBe('line');
    if (spec?.visualization !== 'line') return;
    expect(spec.encoding.y.map((ref) => ref.occurrence)).toEqual([0, 1]);
    expect(compiles(data, spec)).toBe('line');
  });

  it('is deterministic', () => {
    expect(JSON.stringify(inferChartSpec(timeseries))).toBe(
      JSON.stringify(inferChartSpec(structuredClone(timeseries)))
    );
  });
});

describe('availableVisualizations and coerceChartSpec', () => {
  it('lists only valid visualizations', () => {
    expect(availableVisualizations(timeseries)).toEqual([
      'line',
      'area',
      'bar',
      'pie',
      'top-list',
      'treemap',
      'waterfall'
    ]);
    const distribution: ResultSet = {
      fields: [
        { name: 'service', data_type: 'string' },
        { name: 'requests', data_type: 'number' }
      ],
      rows: [
        ['api', '120'],
        ['worker', '80']
      ]
    };
    expect(availableVisualizations(distribution)).toEqual([
      'line',
      'area',
      'bar',
      'pie',
      'top-list',
      'treemap',
      'waterfall'
    ]);
    const kpi: ResultSet = { fields: [{ name: 'n', data_type: 'number' }], rows: [['1']] };
    expect(availableVisualizations(kpi)).toEqual(['big-number']);
  });

  it('builds valid specs for every available visualization', () => {
    for (const visualization of availableVisualizations(timeseries)) {
      const spec = coerceChartSpec(timeseries, visualization);
      expect(spec?.visualization).toBe(visualization);
      expect(compiles(timeseries, spec!)).toBe(visualization);
    }
    expect(coerceChartSpec(timeseries, 'scatter')).toBeNull();
    expect(coerceChartSpec(timeseries, 'big-number')).toBeNull();
    expect(coerceChartSpec(timeseries, 'nope' as never)).toBeNull();
  });

  it('preserves compatible bindings from the previous spec', () => {
    const previous = inferChartSpec(timeseries).spec!;
    expect(coerceChartSpec(timeseries, 'area', previous)).toEqual({
      ...previous,
      visualization: 'area'
    });
    const data: ResultSet = {
      fields: [
        { name: 'region', data_type: 'string' },
        { name: 'tier', data_type: 'string' },
        { name: 'a', data_type: 'number' },
        { name: 'b', data_type: 'number' }
      ],
      rows: [
        ['us', 'free', '1', '5'],
        ['us', 'paid', '2', '6'],
        ['eu', 'free', '3', '7'],
        ['eu', 'paid', '4', '8']
      ]
    };
    const heatmap: ChartSpec = {
      visualization: 'heatmap',
      encoding: {
        x: { name: 'tier', occurrence: 0, data_type: 'string' },
        y: { name: 'region', occurrence: 0, data_type: 'string' },
        value: { name: 'b', occurrence: 0, data_type: 'number' }
      }
    };
    const bar = coerceChartSpec(data, 'bar', heatmap);
    expect(bar).toEqual({
      visualization: 'bar',
      encoding: {
        x: { name: 'tier', occurrence: 0, data_type: 'string' },
        y: [{ name: 'b', occurrence: 0, data_type: 'number' }],
        series: { name: 'region', occurrence: 0, data_type: 'string' }
      }
    });
    expect(compiles(data, bar!)).toBe('bar');
    const back = coerceChartSpec(data, 'heatmap', bar);
    expect(back).toEqual(heatmap);
    const scatter = coerceChartSpec(data, 'scatter', heatmap);
    expect(scatter?.visualization === 'scatter' && scatter.encoding.x.name).toBe('b');
  });

  it('ignores previous fields that are missing from the result', () => {
    const previous: ChartSpec = {
      visualization: 'line',
      encoding: {
        x: { name: 'gone', occurrence: 0, data_type: 'timestamp' },
        y: [{ name: 'count', occurrence: 3, data_type: 'number' }]
      }
    };
    const spec = coerceChartSpec(timeseries, 'bar', previous);
    expect(spec?.visualization).toBe('bar');
    expect(compiles(timeseries, spec!)).toBe('bar');
  });
});
