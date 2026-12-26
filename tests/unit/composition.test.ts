import { it, expect } from 'vitest';
import {
  bind,
  snapshot,
  parseViewSpec,
  type ViewNode,
  type ViewSpec,
  type ResultSet
} from '../../src/index.js';
import { renderViewToSvg } from '../../src/svg.js';

const input = (): ResultSet => ({
  fields: [
    { name: 'time', data_type: 'timestamp' },
    { name: 'count', data_type: 'number' }
  ],
  rows: ['0', null, '9007199254740993', null, null, '3'].flatMap((v, i) =>
    i === 3 || i === 4 ? [] : [[new Date(i * 1000).toISOString(), v]]
  )
});
function snap(data = input(), intervalMs = 1000) {
  return snapshot(data, {
    scope: 'repo',
    revision: 'one',
    units: [{ field: 'count', unit: 'events' }],
    semantics: {
      time: {
        kind: 'buckets',
        field: 'time',
        coverage: 'unknown',
        window: { start: 0, end: 6000 },
        intervalMs,
        gapIntervals: [{ start: 3000, end: 4000 }],
        completeThrough: 5000
      }
    }
  });
}
const line = {
  kind: 'chart',
  source: 'a',
  id: 'trend',
  spec: { visualization: 'line', encoding: { x: 'time', y: ['count'] } },
  linkTime: 'x'
} satisfies ViewNode;
const table = {
  kind: 'table',
  source: 'a',
  id: 'rows',
  fields: ['count'],
  linkTime: 'x'
} satisfies ViewNode;
const spec = (...children: ViewNode[]): ViewSpec => ({
  version: 1,
  root: { id: 'group', kind: 'group', direction: 'column', children }
});
it('owns copied source and view inputs, including exact cell strings and field identity', () => {
  const data = input(),
    a = snap(data),
    draft = spec({ ...table, fields: ['count'] });
  data.rows[0][1] = '10';
  const view = bind(draft, { a });
  draft.root.id = 'other';
  expect(view.readTime('rows', 0)).toMatchObject({ scope: 'repo', revision: 'one', rows: [['0']] });
  const r = view.readTime('rows', 2001)!;
  if ('rows' in r) (r.rows as string[][])[0][0] = 'changed';
  expect(view.readTime('rows', 2999)).toMatchObject({
    rows: [['9007199254740993']],
    fields: [{ name: 'count', occurrence: 0 }]
  });
});
it('uses half open windows and keeps explicit gaps, unknowns, NULL and partial readings distinct', () => {
  const view = bind(spec(line, table), { a: snap() });
  for (const id of ['trend', 'rows']) {
    expect(view.readTime(id, -1)).toBeNull();
    expect(view.readTime(id, 6000)).toBeNull();
    expect(view.readTime(id, 1000)).toMatchObject({
      status: 'observed',
      interval: { start: 1000, end: 2000 }
    });
    expect(view.readTime(id, 3999)?.status).toBe('gap');
    expect(view.readTime(id, 4000)?.status).toBe('unknown');
    expect(view.readTime(id, 5000)?.status).toBe('partial');
  }
  expect(view.readTime('rows', 1000)).toMatchObject({ rows: [[null]] });
  expect(() => view.readTime('other', 0)).toThrow(/bucket/);
});
it('validates untrusted trees and paths even on the typed route', () => {
  for (const bad of [
    { sql: 'SELECT 1' },
    { theme: 'dark' },
    { href: '/' },
    { onClick: () => 0 },
    { spec: { ...line.spec, encoding: { x: 'x', y: ['y'], color: 'red' } } }
  ]) {
    expect(() => parseViewSpec(spec({ ...line, ...bad }))).toThrow(/root.children\[0\]/);
  }
  expect(() => bind(spec(line, line), {})).toThrow(/Duplicate/);
  expect(() => bind(spec(line), Object.create({ a: snap() }))).toThrow(/source/);
  expect(() => bind(spec({ ...line, source: 'toString' }), {})).toThrow(/source/);
  expect(() => bind(spec({ ...table, fields: ['x'] }), { a: snap() })).toThrow(
    /root.children\[0\].fields/
  );
  let deep: ViewNode = line;
  for (let i = 0; i < 8; i++) deep = { ...spec(deep).root, id: String(i) };
  expect(() => parseViewSpec({ version: 1, root: deep })).toThrow(/levels/);
  expect(() =>
    parseViewSpec(spec(...Array.from({ length: 64 }, (_, i) => ({ ...line, id: String(i) }))))
  ).toThrow(/64 nodes/);
});
it('requires stable column references and compatible links', () => {
  const data = input();
  data.fields.push(data.fields[1]);
  for (const row of data.rows) row.push('7');
  const a = snapshot(data, { scope: 'dup', revision: '0' });
  expect(() => bind(spec({ ...table, linkTime: undefined }), { a })).toThrow(/Several/);
  const view = bind(
    spec({
      ...table,
      linkTime: undefined,
      fields: [{ name: 'count', occurrence: 1, data_type: 'number' }]
    }),
    { a }
  );
  expect(renderViewToSvg(view, { width: 300, height: 220 })).toContain('>7<');
  expect(() => view.readTime('rows', 0)).toThrow();
  expect(() => bind(spec(line), { a: snapshot(input(), { scope: 'raw', revision: '1' }) })).toThrow(
    /bucketed/
  );
  const linked = bind(spec(line, { ...table, source: 'b' }), { a: snap(), b: snap(input(), 500) });
  expect(linked.readTime('trend', 1500)).toMatchObject({
    interval: { start: 1000, end: 2000 },
    rows: [[expect.any(String), null]]
  });
  expect(linked.readTime('rows', 1500)).toMatchObject({
    interval: { start: 1500, end: 2000 },
    status: 'unknown'
  });
  expect(() => snap(input(), 2000)).toThrow(/aligned/);
});
it('keeps unscaled precision, units and raw cells distinct in tables and metrics', () => {
  const a = snapshot(
    {
      fields: [
        { name: 'size', data_type: 'number' },
        { name: 'ratio', data_type: 'number' }
      ],
      rows: [['9007199254740993', '0.16899757396941']]
    },
    {
      scope: 'metrics',
      revision: '1',
      units: [
        { field: 'size', unit: 'B' },
        { field: 'ratio', decimals: 3 }
      ]
    }
  );
  const values = ['size', 'ratio'];
  const view = bind(
    spec(
      {
        kind: 'chart',
        id: 'kpi',
        source: 'a',
        spec: { visualization: 'big-number', encoding: { values } }
      },
      { kind: 'table', id: 'table', source: 'a', fields: values }
    ),
    { a }
  );
  const svg = renderViewToSvg(view, { width: 800, height: 300 });
  expect(svg).toContain('9,007,199,254,740,993 B');
  expect(svg).toContain('>9007199254740993<');
  expect(svg.match(/>0\.169</g)).toHaveLength(2);
});
it('exports mixed trees with isolated clip ids, escaped text, exact values and explicit size errors', () => {
  const group: ViewNode = {
    kind: 'group',
    direction: 'row',
    id: 'plots',
    children: [line, { ...line, id: 'other' }]
  };
  const view = bind(spec({ kind: 'text', id: 'title', text: '<img> & detail' }, group, table), {
    a: snap()
  });
  const svg = renderViewToSvg(view, {
    width: 900,
    height: 600,
    theme: { mode: 'dark', colors: { surface: '#123456' } }
  });
  expect(svg).toContain('#123456');
  expect(svg).toContain('&lt;img&gt; &amp; detail');
  expect(svg).toContain('9007199254740993');
  expect(svg).toContain('count (events)');
  expect(svg).toContain('>NULL<');
  const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(() => renderViewToSvg(view, { width: 900, height: 110 })).toThrow(/height/);
  expect(() => renderViewToSvg(view, { width: 160, height: 600 })).toThrow(/width/);
});

it('styles static table labels and numeric alignment without exporting action colors', () => {
  const view = bind(spec({ id: 'heading', kind: 'text', text: 'Counts' }, table), { a: snap() });
  const svg = renderViewToSvg(view, {
    width: 600,
    height: 320,
    theme: { colors: { mutedText: '#176456', accent: '#7535ab' } }
  });
  expect(svg).toMatch(/font-weight="600"[^>]*>Counts</);
  expect(svg).toMatch(/text-anchor="end"[^>]*fill="#176456"[^>]*>count \(events\)</);
  expect(svg).toMatch(/text-anchor="end"[^>]*>9007199254740993</);
  expect(svg).not.toContain('#7535ab');
});

it('validates bento grids, panel metadata, safe chart options, unit families, and barFields', () => {
  const valid = parseViewSpec({
    version: 1,
    root: {
      id: 'dash',
      kind: 'grid',
      columns: 12,
      children: [
        {
          ...line,
          id: 'c1',
          span: 6,
          title: 'Request Rate',
          description: 'Aligned 1s buckets',
          height: 220,
          legend: ['last', 'max'],
          options: {
            stack: true,
            yAxis: { min: '0', softMax: '100' },
            thresholds: [{ value: '80', label: 'Warn', tone: 'warning' }],
            annotations: [{ time: '1970-01-01T00:00:02Z', label: 'Deploy' }]
          }
        },
        {
          ...table,
          id: 't1',
          span: 6,
          title: 'Details',
          barFields: ['count']
        }
      ]
    }
  });
  expect(valid.root.kind).toBe('grid');

  // Span rules and grid column bounds
  expect(() => parseViewSpec(spec({ ...line, span: 6 }))).toThrow(/root\.children\[0\]\.span/);
  expect(() =>
    parseViewSpec({
      version: 1,
      root: { id: 'g', kind: 'grid', columns: 6, children: [{ ...line, span: 7 }] }
    })
  ).toThrow(/root\.children\[0\]\.span/);
  expect(() =>
    parseViewSpec({ version: 1, root: { id: 'g', kind: 'grid', columns: 13, children: [line] } })
  ).toThrow(/root\.columns/);

  // Height and legend bounds
  expect(() => parseViewSpec(spec({ ...line, height: 80 }))).toThrow(/root\.children\[0\]\.height/);
  expect(() => parseViewSpec(spec({ ...line, height: 1500 }))).toThrow(/height/);
  expect(() => parseViewSpec(spec({ ...line, legend: [] as never }))).toThrow(/legend/);
  expect(() => parseViewSpec(spec({ ...line, legend: ['last', 'last'] }))).toThrow(/Duplicate/);

  // Disallowed interactive / URL / chrome chart options stay rejected on untrusted ViewSpecs
  for (const unsafeOption of [
    { rowLinks: { a: 'https://example.com' } },
    { interactive: false },
    { presentation: 'sparkline' },
    { rowSparklines: { a: ['1', '2'] } },
    { values: [{ field: 'count', unitFamily: 'bytes-iec' }] },
    { sql: 'SELECT 1' }
  ]) {
    expect(() => parseViewSpec(spec({ ...line, options: unsafeOption as never }))).toThrow(
      /root\.children\[0\]\.options/
    );
  }

  // Unit family and divisor validation on snapshot()
  const byteData: ResultSet = {
    fields: [
      { name: 'time', data_type: 'timestamp' },
      { name: 'bytes', data_type: 'number' },
      { name: 'host', data_type: 'string' }
    ],
    rows: [
      ['1970-01-01T00:00:00Z', '1024', 'mac'],
      ['1970-01-01T00:00:01Z', '2097152', 'linux']
    ]
  };
  expect(() =>
    snapshot(byteData, {
      scope: 's',
      revision: '1',
      units: [{ field: 'bytes', divisor: '1024', unitFamily: 'bytes-iec' }]
    })
  ).toThrow(/not both/);
  expect(() =>
    snapshot(byteData, {
      scope: 's',
      revision: '1',
      units: [{ field: 'bytes', unit: 'B', unitFamily: 'bytes-iec' }]
    })
  ).toThrow(/unitFamily/);

  const byteSnap = snapshot(byteData, {
    scope: 's',
    revision: '1',
    units: [{ field: 'bytes', unitFamily: 'bytes-iec', decimals: 1 }]
  });
  // barFields must reference a visible numeric column
  expect(() =>
    bind(spec({ id: 't', kind: 'table', source: 'b', fields: ['host'], barFields: ['host'] }), {
      b: byteSnap
    })
  ).toThrow(/barFields\[0\]/);
  expect(() =>
    bind(spec({ id: 't', kind: 'table', source: 'b', fields: ['host'], barFields: ['bytes'] }), {
      b: byteSnap
    })
  ).toThrow(/barFields\[0\]/);

  // Bento grid SVG export renders panel titles, unique ids, and QuantityDisplay cells
  const gridView = bind(
    {
      version: 1,
      root: {
        id: 'bento',
        kind: 'grid',
        columns: 12,
        children: [
          {
            id: 'mem',
            kind: 'chart',
            source: 'b',
            span: 6,
            title: 'Memory <RSS>',
            spec: { visualization: 'line', encoding: { x: 'time', y: ['bytes'] } },
            options: { thresholds: [{ value: '1048576', label: '1 MiB', tone: 'warning' }] }
          },
          {
            id: 'mem2',
            kind: 'chart',
            source: 'b',
            span: 6,
            title: 'Memory Copy',
            spec: { visualization: 'bar', encoding: { x: 'time', y: ['bytes'] } }
          },
          {
            id: 'hosts',
            kind: 'table',
            source: 'b',
            span: 12,
            title: 'Host Breakdown',
            fields: ['host', 'bytes'],
            barFields: ['bytes']
          }
        ]
      }
    },
    { b: byteSnap }
  );
  const svg = renderViewToSvg(gridView, { width: 960, height: 480 });
  expect(svg).toContain('Memory &lt;RSS&gt;');
  expect(svg).toContain('Host Breakdown');
  expect(svg).toContain('1.0 KiB');
  expect(svg).toContain('2.0 MiB');
  const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  expect(new Set(ids).size).toBe(ids.length);
});
