import { describe, expect, it } from 'vitest';
import { SceneHitIndex } from '../../../src/core/hit-test.js';
import type { SceneMark } from '../../../src/core/scene.js';
import { searchHierarchy } from '../../../src/families/hierarchy/layout.js';
import {
  compileTrace,
  computeTraceCriticalPath,
  createTraceView,
  layoutTrace,
  type TraceDocument,
  type TraceSpan
} from '../../../src/families/trace.js';

const measure = (text: string) => text.length * 6;
const barOf = (scene: { marks: readonly SceneMark[] }, key: string) =>
  scene.marks.find(
    (mark) => mark.key === key && mark.kind === 'rect' && mark.fill !== 'transparent'
  ) as Extract<SceneMark, { kind: 'rect' }> & { opacity?: number };
const span = (
  id: string,
  parentId: string | null,
  start: number,
  end: number,
  extra: Partial<TraceSpan> = {}
): TraceSpan => ({
  id,
  name: id,
  ...(parentId ? { parentId } : {}),
  startTimeNs: String(start),
  endTimeNs: String(end),
  ...extra
});
const trace = (options?: TraceDocument['options']): TraceDocument => ({
  version: 1,
  kind: 'trace',
  ...(options ? { options } : {}),
  spans: [
    span('root', null, 0, 100, { service: 'api' }),
    span('a', 'root', 10, 50, { service: 'db' }),
    span('a1', 'a', 15, 45),
    span('b', 'root', 20, 70, {
      events: [
        { timeNs: '30', name: 'retry' },
        { timeNs: '60', name: 'timeout', status: 'error' }
      ]
    }),
    span('c', 'root', 50, 90, { status: 'error' }),
    span('zero', 'root', 95, 95)
  ]
});
const critical = (options?: TraceDocument['options']): TraceDocument => ({
  version: 1,
  kind: 'trace',
  ...(options ? { options } : {}),
  spans: [
    span('root', null, 0, 100),
    span('x', 'root', 10, 40),
    span('y', 'root', 20, 30),
    span('z', 'root', 50, 90, { status: 'error' }),
    span('z1', 'z', 55, 60),
    span('z2', 'z', 60, 85)
  ]
});

describe('trace waterfall layout', () => {
  it('keeps lanes as the default without critical-path paint or rows', () => {
    const compiled = compileTrace(trace()),
      view = createTraceView(compiled);
    expect(view.tree).toBeUndefined();
    expect(view.byId.get('a')!.row).toBe(view.byId.get('c')!.row);
    expect(view.items.some((item) => item.accent || item.label || item.dimmed)).toBe(false);
    expect(
      view.items.some((item) =>
        item.interaction.tooltip.rows.some((row) => row.label === 'Critical path')
      )
    ).toBe(false);
    const scene = layoutTrace(view, 640, 240, measure);
    expect(scene.clipRect).toBe(scene.rect);
    expect(scene.rect!.x).toBe(12);
  });
  it('gives every visible span its own DFS pre-order row', () => {
    const compiled = compileTrace(trace({ layout: 'waterfall' })),
      view = createTraceView(compiled);
    expect(view.tree).toBe(true);
    expect(view.rowCount).toBe(6);
    expect([...view.items].sort((a, b) => a.row - b.row).map((item) => item.id)).toEqual([
      'root',
      'a',
      'a1',
      'b',
      'c',
      'zero'
    ]);
    expect(view.byId.get('a')!.label).toBe('db · a');
    expect(view.byId.get('a1')!.depth).toBe(2);
    const collapsed = createTraceView(compiled, new Set(['a']));
    expect(collapsed.rowCount).toBe(5);
    expect(collapsed.byId.get('b')!.row).toBe(2);
  });
  it('validates options and span events', () => {
    expect(() => compileTrace({ ...trace(), options: { layout: 'tree' } })).toThrow(
      /options\.layout/
    );
    expect(() => compileTrace({ ...trace(), options: { showCriticalPath: 'yes' } })).toThrow(
      /options\.showCriticalPath/
    );
    const bad = trace();
    bad.spans[1] = { ...bad.spans[1], events: [{ timeNs: '1.5', name: 'x' }] };
    expect(() => compileTrace(bad)).toThrow(/spans\[1\]\.events\[0\]\.timeNs/);
    const many = trace();
    many.spans[1] = {
      ...many.spans[1],
      events: Array.from({ length: 65 }, () => ({ timeNs: '20', name: 'x' }))
    };
    expect(() => compileTrace(many)).toThrow(/at most 64 events/);
    expect(compileTrace({ ...trace(), options: { layout: 'lanes' } }).document.options).toEqual({
      layout: 'lanes'
    });
  });
});

describe('trace critical path', () => {
  it('walks backward through the children that determine completion', () => {
    const compiled = compileTrace(critical());
    // z determines completion; before z starts, x is the last active child and hides y.
    expect([...compiled.criticalPath].sort()).toEqual(['root', 'x', 'z', 'z1', 'z2']);
    expect(computeTraceCriticalPath(compiled.hierarchy, compiled.timings)).toEqual(
      compiled.criticalPath
    );
  });
  it('chooses the latest-ending root and handles deep chains iteratively', () => {
    const spans = [span('early', null, 0, 10), span('late', null, 5, 20_000)];
    for (let i = 0; i < 5000; i++)
      spans.push(span(`d${i}`, i ? `d${i - 1}` : 'late', 6 + i, 19_000));
    const compiled = compileTrace({ version: 1, kind: 'trace', spans });
    expect(compiled.criticalPath.has('early')).toBe(false);
    expect(compiled.criticalPath.has('d4999')).toBe(true);
  });
  it('adds a reading row and a 2px accent only when enabled', () => {
    const waterfall = createTraceView(compileTrace(critical({ layout: 'waterfall' })));
    const root = waterfall.byId.get('root')!;
    expect(root.interaction.tooltip.rows).toContainEqual({ label: 'Critical path', value: 'Yes' });
    expect(root.accent).toBe('var(--color-text-brand)');
    expect(waterfall.byId.get('z')!.accent).toBe('var(--color-chart-semantic-error-line)');
    expect(waterfall.byId.get('y')!.accent).toBeUndefined();
    expect(
      waterfall.byId.get('y')!.interaction.tooltip.rows.some((row) => row.label === 'Critical path')
    ).toBe(false);
    const scene = layoutTrace(waterfall, 640, 240, measure);
    const accents = scene.marks.filter(
      (mark) => mark.kind === 'rect' && mark.height === 2 && !mark.key
    );
    expect(accents).toHaveLength(5);
    const bar = barOf(scene, 'trace:root');
    expect(accents[0]).toMatchObject({ x: bar.x, y: bar.y, width: bar.width });
    const off = createTraceView(
      compileTrace(critical({ layout: 'waterfall', showCriticalPath: false }))
    );
    expect(off.items.some((item) => item.accent)).toBe(false);
    const lanes = createTraceView(compileTrace(critical({ showCriticalPath: true })));
    expect(lanes.byId.get('x')!.accent).toBe('var(--color-text-brand)');
  });
});

describe('trace waterfall scene', () => {
  const view = createTraceView(compileTrace(trace({ layout: 'waterfall' })));
  const scene = layoutTrace(view, 640, 240, measure);
  it('reserves a tree column with indentation, disclosure and a divider', () => {
    const gutter = Math.min(220, Math.round(640 * 0.32));
    expect(scene.rect!.x).toBe(12 + gutter);
    expect(scene.clipRect).toEqual({ ...scene.rect!, x: 12, width: scene.rect!.width + gutter });
    const texts = scene.marks.filter((mark) => mark.kind === 'text');
    expect(texts.find((mark) => mark.text === '▾ api · root')).toMatchObject({
      x: 12,
      fill: 'var(--color-text-primary)'
    });
    expect(texts.find((mark) => mark.text === 'a1')).toMatchObject({ x: 32 });
    expect(
      scene.marks.some(
        (mark) =>
          mark.kind === 'rect' && mark.width === 1 && mark.fill === 'var(--color-chart-grid)'
      )
    ).toBe(true);
    const compiled = compileTrace(trace({ layout: 'waterfall' }));
    const folded = layoutTrace(createTraceView(compiled, new Set(['a'])), 640, 240, measure);
    expect(folded.marks.some((mark) => mark.kind === 'text' && mark.text === '▸ db · a')).toBe(
      true
    );
  });
  it('writes compact durations beside bars when the pane leaves room', () => {
    const texts = scene.marks.filter((mark) => mark.kind === 'text');
    expect(texts.some((mark) => mark.text === '40 ns')).toBe(true);
    expect(texts.every((mark) => mark.x < scene.width)).toBe(true);
  });
  it('makes the whole row, including zero-width spans, a hit target', () => {
    const zero = scene.interactionByKey.get('trace:zero')!;
    expect(zero.hitRect).toEqual({
      x: 12,
      y: zero.hitRect!.y,
      width: scene.rect!.x + scene.rect!.width - 12,
      height: view.rowHeight
    });
    const hits = new SceneHitIndex(scene);
    expect(hits.hit({ x: 20, y: zero.hitRect!.y + 5 })?.key).toBe('trace:zero');
    expect(
      hits.hit({ x: 20, y: scene.interactionByKey.get('trace:a1')!.hitRect!.y + 5 })?.key
    ).toBe('trace:a1');
  });
  it('paints span events as circles and lists them in the reading', () => {
    const circles = scene.marks.filter((mark) => mark.kind === 'circle');
    expect(circles).toHaveLength(2);
    expect(circles[0]).toMatchObject({
      radius: 2.5,
      fill: 'var(--color-surface)',
      stroke: 'var(--color-text-primary)'
    });
    expect(circles[1]).toMatchObject({ fill: 'var(--color-chart-semantic-error-line)' });
    const b = scene.interactionByKey.get('trace:b')!;
    expect(circles[0].y).toBe(b.anchor.y);
    const rows = b.tooltip.rows;
    expect(rows).toContainEqual({ label: 'Events', value: '2', format: 'number' });
    expect(rows).toContainEqual({ label: 'timeout', value: '60', format: 'code', tone: 'danger' });
    const zoomed = layoutTrace(view, 640, 240, measure, { start: 0, end: 0.5, scrollOffset: 0 });
    expect(zoomed.marks.filter((mark) => mark.kind === 'circle')).toHaveLength(1);
  });
  it('falls back to in-bar labels without a tree column on narrow surfaces', () => {
    const narrow = layoutTrace(view, 320, 240, measure);
    expect(narrow.rect!.x).toBe(12);
    expect(narrow.clipRect).toBe(narrow.rect);
    expect(narrow.marks.some((mark) => mark.kind === 'text' && mark.text === 'root')).toBe(true);
    expect(narrow.interactionByKey.get('trace:zero')!.hitRect).toBeUndefined();
  });
});

describe('trace search', () => {
  it('matches names, services and attributes case-insensitively and dims the rest', () => {
    const input = trace({ layout: 'waterfall' });
    input.spans[2] = { ...input.spans[2], attributes: { 'db.statement': 'SELECT 1', rows: 42 } };
    const compiled = compileTrace(input);
    const result = searchHierarchy(compiled, ' DB ');
    expect([...result.matchedIds]).toEqual(['a']);
    expect(searchHierarchy(compiled, 'select').matchedIds).toEqual(new Set(['a1']));
    expect(searchHierarchy(compiled, '42').matchedCount).toBe(1);
    expect(searchHierarchy(compiled, '').matchedCount).toBe(0);
    expect(result.totalCount).toBe(6);
    expect(result.matchedWeight).toBeUndefined();
    const view = createTraceView(compiled, new Set(), result.matchedIds);
    expect(view.byId.get('a')!.dimmed).toBeUndefined();
    expect(view.byId.get('b')!.dimmed).toBe(true);
    const scene = layoutTrace(view, 640, 240, measure);
    const bar = (key: string) => barOf(scene, key);
    expect(bar('trace:b').opacity).toBe(0.28);
    expect(bar('trace:a').opacity).toBeUndefined();
    expect(createTraceView(compiled, new Set(), null).items.some((item) => item.dimmed)).toBe(
      false
    );
  });
});
