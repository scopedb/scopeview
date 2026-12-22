import { bind, snapshot, type ViewSpec } from '../src/index.js';

const hour = 3_600_000;
const start = Date.parse('2026-05-04T08:00:00Z');

export function investigation(final: boolean, visualization: 'line' | 'bar') {
  const requests = snapshot(
    {
      fields: [
        { name: 'Hour', data_type: 'timestamp' },
        { name: 'Requests', data_type: 'number' }
      ],
      rows: [
        ['2026-05-04T08:00:00Z', '184'],
        ['2026-05-04T09:00:00Z', '212'],
        ['2026-05-04T10:00:00Z', '0'],
        ['2026-05-04T11:00:00Z', '156'],
        ['2026-05-04T12:00:00Z', '267'],
        ['2026-05-04T13:00:00Z', final ? '295' : '91']
      ]
    },
    {
      scope: 'checkout/hourly',
      revision: final ? 'r2' : 'r1',
      semantics: {
        time: {
          field: 'Hour',
          kind: 'buckets',
          coverage: 'unknown',
          intervalMs: hour,
          window: { start, end: start + 6 * hour },
          completeThrough: start + (final ? 6 : 5) * hour
        }
      }
    }
  );
  const spec: ViewSpec = {
    version: 1,
    root: {
      id: 'report',
      kind: 'group',
      direction: 'row',
      children: [
        {
          id: 'trend',
          kind: 'chart',
          source: 'requests',
          linkTime: 'hour',
          spec: { visualization, encoding: { x: 'Hour', y: ['Requests'] } }
        },
        {
          id: 'events',
          kind: 'table',
          source: 'requests',
          linkTime: 'hour',
          fields: ['Hour', 'Requests']
        }
      ]
    }
  };
  return { requests, spec, view: bind(spec, { requests }) };
}
