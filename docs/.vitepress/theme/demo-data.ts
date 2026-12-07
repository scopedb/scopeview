import type {
  MetricComponentOptions,
  EntityComponentOptions
} from '../../../src/families/component-options.js';
import { buildChartDataset } from '../../../src/families/metrics/dataset.js';
import { createChartSpec, fieldRef } from '../../../src/families/metrics/spec.js';
import type { ChartDocument } from '../../../src/families/metrics/document.js';
import type { ChartDataType, ResultSet } from '../../../src/data/result.js';
import type { TraceDocument } from '../../../src/families/trace.js';
import type { ProfileDocument } from '../../../src/families/profile.js';
import type { ScalarValue } from '../../../src/scalar.js';

export type DemoFamily =
  | 'line'
  | 'bar'
  | 'area'
  | 'scatter'
  | 'heatmap'
  | 'donut'
  | 'treemap'
  | 'ranked'
  | 'value'
  | 'trace'
  | 'profile';

export type DemoComponent = 'chart' | 'trace' | 'flame';

export function demoComponent(family: DemoFamily): DemoComponent {
  return family === 'trace' ? 'trace' : family === 'profile' ? 'flame' : 'chart';
}

export function demoUI(family: DemoFamily): MetricComponentOptions & EntityComponentOptions {
  if (family === 'trace' || family === 'profile') return {};
  return { axes: 'minimal', legend: ['line', 'area', 'scatter', 'donut'].includes(family) };
}

export function demoHostStyle(
  surface: 'light' | 'dark',
  family: DemoFamily
): Record<string, string> {
  const height =
    family === 'heatmap'
      ? '284px'
      : family === 'donut'
        ? '272px'
        : family === 'trace' || family === 'profile'
          ? '260px'
          : family === 'ranked'
            ? '256px'
            : '232px';
  return {
    'color-scheme': surface,
    ...(family === 'value' ? {} : { '--scope-chart-height': height }),
    ...(surface === 'dark'
      ? {
          '--color-text-primary': '#eef1f6',
          '--color-text-secondary': '#c2ccd9',
          '--color-text-tertiary': '#a3aec1',
          '--color-text-brand': '#77b4f1',
          '--color-text-danger': '#fa8796',
          '--color-surface': '#1a2029',
          '--color-surface-hover': '#2a3441',
          '--color-surface-pressed': '#374252',
          '--color-border': '#465362',
          '--color-border-light': '#333d4b'
        }
      : {
          '--color-text-primary': '#202b38',
          '--color-text-secondary': '#4e5b6e',
          '--color-text-tertiary': '#5f6c7e',
          '--color-surface': '#ffffff',
          '--color-border': '#dce3eb',
          '--color-border-light': '#edf0f4'
        })
  };
}

export const families: { value: DemoFamily; label: string; description: string }[] = [
  {
    value: 'line',
    label: 'Line',
    description: 'Hourly query and ingestion activity with a hatched outage gap and deploy rule.'
  },
  {
    value: 'bar',
    label: 'Bar',
    description: 'Read requests by service, including a real zero.'
  },
  {
    value: 'area',
    label: 'Area',
    description: 'Stacked service traffic across an explicit maintenance gap and deploy event.'
  },
  {
    value: 'scatter',
    label: 'Scatter',
    description: 'Inspect latency and CPU, including overlapping observations.'
  },
  {
    value: 'heatmap',
    label: 'Heatmap',
    description:
      'Diverging midpoint matrix with low-sample diagonal hatching, SQL NULL, and missing cells.'
  },
  {
    value: 'donut',
    label: 'Donut',
    description: 'Eight services with collision-free consistent colors and bent-elbow leader lines.'
  },
  {
    value: 'treemap',
    label: 'Treemap',
    description: 'Compare service volumes through proportional cells.'
  },
  {
    value: 'ranked',
    label: 'Top list',
    description:
      'Ranked services with inline row sparklines, validated row links, and exact counts.'
  },
  {
    value: 'value',
    label: 'Value',
    description: 'Composite KPI scalars with directional outcome deltas and inline SVG sparklines.'
  },
  {
    value: 'trace',
    label: 'Trace',
    description: 'Parallel spans with exact nanosecond timestamps.'
  },
  {
    value: 'profile',
    label: 'Flame graph',
    description: 'Inclusive widths computed from supplied self weights.'
  }
];

const serviceColors = {
  Query: 'var(--color-chart-series-1)',
  Ingest: 'var(--color-chart-series-2)',
  Gateway: 'var(--color-chart-series-3)',
  Storage: 'var(--color-chart-series-5)',
  Archive: 'var(--color-chart-series-7)'
};
const serviceRows: (string | null)[][] = [
  ['Query', '43820'],
  ['Ingest', '18640'],
  ['Gateway', '12520'],
  ['Storage', '8940'],
  ['Archive', '0']
];
const donutRows: (string | null)[][] = [
  ['Query', '43820'],
  ['Ingest', '21640'],
  ['Gateway', '15520'],
  ['Storage', '11940'],
  ['Compaction', '8420'],
  ['Planner', '6180'],
  ['Catalog', '4310'],
  ['Auth', '2890']
];
const heatmapRows: (string | null)[][] = [
  ['us-east', 'Query', '68.4', '420'],
  ['us-west', 'Query', '62.1', '385'],
  ['eu-west', 'Query', '54.8', '310'],
  ['ap-south', 'Query', '49.6', '240'],
  ['sa-east', 'Query', '41.2', '18'],
  ['us-east', 'Ingest', '59.3', '350'],
  ['us-west', 'Ingest', '52.0', '295'],
  ['eu-west', 'Ingest', '46.5', '210'],
  ['ap-south', 'Ingest', '38.9', '165'],
  ['sa-east', 'Ingest', '34.2', '14'],
  ['us-east', 'Gateway', '64.0', '510'],
  ['us-west', 'Gateway', '57.2', '440'],
  ['eu-west', 'Gateway', '50.0', '330'],
  ['ap-south', 'Gateway', '43.7', '22'],
  ['sa-east', 'Gateway', null, '0'],
  ['us-east', 'Storage', '55.6', '275'],
  ['us-west', 'Storage', '48.2', '190'],
  ['eu-west', 'Storage', '39.5', '145'],
  ['ap-south', 'Storage', '32.4', '95']
];
const hour = 3_600_000;
const start = Date.UTC(2026, 9, 2);
const queryCounts: (number | null)[] = [
  2120,
  2240,
  2350,
  2480,
  2410,
  2290,
  2460,
  2620,
  2740,
  null,
  null,
  null,
  2980,
  3200,
  3410,
  3350,
  3290,
  3540,
  3610,
  3500,
  3420,
  3700,
  3890,
  4020
];
const ingestCounts: (number | null)[] = [
  1210,
  1290,
  1410,
  1360,
  1480,
  1570,
  1520,
  1640,
  1730,
  null,
  null,
  null,
  1800,
  2020,
  2100,
  2040,
  2150,
  2220,
  2300,
  2270,
  2410,
  2490,
  2580,
  2620
];

const topListSparklines = {
  Query: {
    values: ['31200', '34800', '37100', '39400', '41900', '43820'],
    endpointDot: true
  },
  Ingest: {
    values: ['14200', '15100', '16300', '15900', '17400', '18640'],
    endpointDot: true
  },
  Gateway: {
    values: ['9800', '10400', null, '11200', '11900', '12520'],
    endpointDot: true
  },
  Storage: {
    values: ['7100', '7600', '8200', '8050', '8600', '8940'],
    endpointDot: true
  },
  Archive: {
    values: ['0', '0', '0', '0', '0', '0'],
    endpointDot: true
  }
};
const topListLinks = {
  Query: '/examples.html?family=line#live-gallery',
  Ingest: '/examples.html?family=area#live-gallery',
  Gateway: '/examples.html?family=heatmap#live-gallery',
  Storage: '/examples.html?family=trace#live-gallery'
};

const scalarValues: ScalarValue[] = [
  {
    label: 'Requests / min',
    value: '83920',
    delta: {
      value: '0.124',
      format: 'percent',
      label: 'vs prev 1h',
      polarity: 'higher-is-better'
    },
    sparkline: {
      values: ['68400', '71200', '74800', null, '79100', '81500', '83920'],
      endpointDot: true
    }
  },
  {
    label: 'p95 latency',
    value: '142.8',
    display: { divisor: '1', unit: 'ms', decimals: 1 },
    delta: {
      value: '-18.4',
      display: { divisor: '1', unit: 'ms', decimals: 1 },
      label: 'vs prev 1h',
      polarity: 'lower-is-better'
    },
    sparkline: {
      values: ['178', '172', '165', '161', '154', '148', '142.8'],
      color: 'var(--color-chart-series-2-line)',
      endpointDot: true
    }
  },
  {
    label: 'Error rate',
    value: '0.42',
    display: { divisor: '1', unit: '%', decimals: 2 },
    delta: {
      value: '0.0014',
      format: 'percent',
      label: 'vs prev 1h',
      polarity: 'lower-is-better'
    },
    sparkline: {
      values: ['0.28', '0.31', '0.30', '0.35', '0.39', '0.42'],
      color: 'var(--color-chart-series-3-line)',
      endpointDot: true
    }
  }
];

export function demoScalarValues(): ScalarValue[] {
  return structuredClone(scalarValues);
}

function result(fields: [string, ChartDataType][], rows: (string | null)[][]): ResultSet {
  return {
    fields: fields.map(([name, data_type]) => ({ name, data_type })),
    rows
  };
}

function metricDocument(family: Exclude<DemoFamily, 'trace' | 'profile'>): ChartDocument {
  const temporal = family === 'line' || family === 'area';
  const data = temporal
    ? result(
        [
          ['Time', 'timestamp'],
          ['Service', 'string'],
          ['Requests', 'number']
        ],
        queryCounts.flatMap((value, index) => {
          const time = new Date(start + index * hour).toISOString();
          const ingest = ingestCounts[index];
          return [
            [time, 'Query', value === null ? null : String(value)],
            [time, 'Ingest', ingest === null ? null : String(ingest)]
          ];
        })
      )
    : family === 'heatmap'
      ? result(
          [
            ['Region', 'string'],
            ['Service', 'string'],
            ['Hit rate', 'number'],
            ['Queries', 'number']
          ],
          heatmapRows.map((row) => [...row])
        )
      : family === 'scatter'
        ? result(
            [
              ['Latency (ms)', 'number'],
              ['CPU (%)', 'number'],
              ['Service', 'string']
            ],
            [
              ...Array.from({ length: 18 }, (_, index) => [
                String(18 + index * 4),
                String(14 + ((index * 7) % 23) + index * 2),
                ['Query', 'Ingest', 'Gateway'][index % 3]
              ]),
              ['86', '52', 'Ingest']
            ]
          )
        : family === 'donut'
          ? result(
              [
                ['Service', 'string'],
                ['Requests', 'number']
              ],
              donutRows.map((row) => [...row])
            )
          : family === 'value'
            ? result([['Requests', 'number']], [['83920']])
            : result(
                [
                  ['Service', 'string'],
                  ['Requests', 'number']
                ],
                serviceRows.map((row) => [...row])
              );
  const dataset = buildChartDataset(data);
  return {
    version: 1,
    title: {
      line: 'Request activity',
      area: 'Traffic by service',
      bar: 'Requests by service',
      scatter: 'Latency and CPU',
      heatmap: 'Cache hit rate by region & service',
      donut: 'Request share across services',
      treemap: 'Service volumes',
      ranked: 'Service ranking',
      value: 'Total requests'
    }[family],
    description: temporal
      ? 'Query and ingestion · 24h window with outage gap and deploy marker'
      : family === 'heatmap'
        ? 'Diverging 50% midpoint · n < 30 hatched · sa-east Gateway = NULL · sa-east Storage = absent'
        : family === 'donut'
          ? '8 services · collision-free consistent colors and bent leader lines'
          : family === 'ranked'
            ? 'Service requests · inline sparklines and navigable row links'
            : family === 'scatter'
              ? 'Service observations · latency in ms, CPU in %'
              : 'Service requests · synthetic snapshot',
    data,
    spec: createChartSpec(dataset, {
      displayType:
        family === 'donut'
          ? 'pie'
          : family === 'ranked'
            ? 'top-list'
            : family === 'value'
              ? 'big-number'
              : family,
      mapping: temporal
        ? { kind: 'axis', x: 'result-column-0', groupBy: 'result-column-1', y: ['result-column-2'] }
        : family === 'heatmap'
          ? {
              kind: 'heatmap',
              x: 'result-column-0',
              y: 'result-column-1',
              value: 'result-column-2',
              sampleSize: 'result-column-3'
            }
          : family === 'scatter'
            ? {
                kind: 'scatter',
                x: 'result-column-0',
                y: 'result-column-1',
                color: 'result-column-2'
              }
            : family === 'bar'
              ? { kind: 'axis', x: 'result-column-0', y: ['result-column-1'] }
              : family === 'value'
                ? { kind: 'aggregate', values: ['result-column-0'] }
                : { kind: 'distribution', category: 'result-column-0', value: 'result-column-1' }
    }),
    options:
      family === 'heatmap'
        ? {
            colorScale: 'diverging',
            midpoint: 50,
            lowSampleThreshold: 30,
            labels: 'auto',
            values: [
              { field: fieldRef(dataset, 'result-column-2'), divisor: '1', unit: '%', decimals: 1 }
            ]
          }
        : family === 'donut'
          ? {
              labels: 'auto'
            }
          : {
              colors: serviceColors,
              labels: ['bar', 'treemap', 'ranked'].includes(family) ? 'auto' : 'none',
              ...(family === 'area' ? { stack: true } : {}),
              ...(temporal
                ? {
                    annotations: [
                      {
                        time: new Date(start + 16 * hour).toISOString(),
                        label: 'Deploy v2.4',
                        description: 'Canary rollout completed across query nodes'
                      }
                    ]
                  }
                : {}),
              ...(family === 'ranked'
                ? {
                    rowSparklines: structuredClone(topListSparklines),
                    rowLinks: { ...topListLinks }
                  }
                : {})
            },
    ...(temporal
      ? {
          semantics: {
            time: {
              kind: 'buckets' as const,
              field: fieldRef(dataset, 'result-column-0'),
              intervalMs: hour,
              coverage: 'complete' as const,
              valueKind: 'count' as const,
              window: { start, end: start + queryCounts.length * hour },
              completeThrough: start + queryCounts.length * hour,
              gapIntervals: [
                {
                  start: start + 9 * hour,
                  end: start + 12 * hour,
                  label: 'Outage'
                }
              ]
            }
          }
        }
      : {})
  };
}

const origin = 1790643600000000001n;
const time = (offset: bigint) => (origin + offset).toString();
const trace: TraceDocument = {
  version: 1,
  kind: 'trace',
  title: 'Query execution',
  description: '100 ms · parallel storage workers',
  coverage: 'complete',
  spans: [
    {
      id: 'query',
      name: 'SELECT · logs',
      service: 'query',
      startTimeNs: time(0n),
      endTimeNs: time(100_000_000n)
    },
    {
      id: 'parse',
      parentId: 'query',
      name: 'parse SQL',
      service: 'query',
      startTimeNs: time(0n),
      endTimeNs: time(10_000_001n)
    },
    {
      id: 'worker-a',
      parentId: 'query',
      name: 'scan · worker A',
      service: 'storage',
      startTimeNs: time(12_000_000n),
      endTimeNs: time(76_000_000n)
    },
    {
      id: 'read',
      parentId: 'worker-a',
      name: 'read object',
      service: 'storage',
      startTimeNs: time(14_000_000n),
      endTimeNs: time(60_000_000n)
    },
    {
      id: 'worker-b',
      parentId: 'query',
      name: 'scan · worker B',
      service: 'storage',
      startTimeNs: time(20_000_000n),
      endTimeNs: time(84_000_000n)
    },
    {
      id: 'retry',
      parentId: 'worker-b',
      name: 'retry · timeout',
      service: 'storage',
      status: 'error',
      startTimeNs: time(40_000_000n),
      endTimeNs: time(48_000_000n)
    },
    {
      id: 'merge',
      parentId: 'query',
      name: 'merge results',
      service: 'query',
      startTimeNs: time(86_000_000n),
      endTimeNs: time(100_000_000n)
    }
  ]
};
const profile: ProfileDocument = {
  version: 1,
  kind: 'profile',
  title: 'Query CPU profile',
  description: '100 samples · exact self and inclusive weights',
  unit: 'samples',
  frames: [
    { id: 'query', name: 'executeQuery', selfWeight: '10' },
    { id: 'scan', parentId: 'query', name: 'scanSegments', selfWeight: '15' },
    {
      id: 'decode',
      parentId: 'scan',
      name: 'decodeBatch',
      selfWeight: '45',
      file: 'decoder.ts',
      line: 42
    },
    { id: 'filter', parentId: 'scan', name: 'evaluatePredicate', selfWeight: '20' },
    { id: 'merge', parentId: 'query', name: 'mergeResults', selfWeight: '10' }
  ]
};

export function demoDocument(family: DemoFamily): ChartDocument | TraceDocument | ProfileDocument {
  if (family === 'trace') return structuredClone(trace);
  if (family === 'profile') return structuredClone(profile);
  return metricDocument(family);
}
