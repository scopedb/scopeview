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
  expect(() =>
    bind(spec(line, { ...table, source: 'b' }), { a: snap(), b: snap(input(), 500) })
  ).toThrow(/Incompatible/);
  expect(() => snap(input(), 2000)).toThrow(/aligned/);
  const shifted = snapshot(
    {
      fields: [
        { name: 'time', data_type: 'timestamp' },
        { name: 'count', data_type: 'number' }
      ],
      rows: [
        [new Date(500).toISOString(), '4'],
        [new Date(1500).toISOString(), '9']
      ]
    },
    {
      scope: 'repo',
      revision: 'shifted',
      semantics: {
        time: {
          kind: 'buckets',
          field: 'time',
          coverage: 'complete',
          window: { start: 500, end: 2500 },
          intervalMs: 1000,
          originMs: 500
        }
      }
    }
  );
  const shiftedView = bind(spec(table), { a: shifted });
  expect(shiftedView.readTime('rows', 1499)).toMatchObject({
    status: 'observed',
    interval: { start: 500, end: 1500 },
    rows: [['4']]
  });
  expect(shiftedView.readTime('rows', 1500)).toMatchObject({
    status: 'observed',
    interval: { start: 1500, end: 2500 },
    rows: [['9']]
  });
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
