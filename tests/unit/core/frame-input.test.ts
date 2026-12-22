import { describe, expect, it } from 'vitest';
import {
  ChartSession,
  SceneHitIndex,
  compileChart,
  layoutChart,
  compileTrace,
  createTraceView,
  layoutTrace,
  type TraceSpan
} from '../../../src/index.js';
import { createApproxMeasureText, renderSceneToSvg } from '../../../src/svg.js';
import scatter from '../../../examples/documents/scatter.json';
import trace from '../../../examples/documents/trace.json';
import pie from '../../../examples/documents/pie.json';

const measure = createApproxMeasureText();
describe('frame input without Canvas or DOM', () => {
  it('shares picking, neighbor order and exact source readings with a custom host', () => {
    const doc = structuredClone(scatter);
    doc.data.rows[1] = ['12.5', '120', 'worker'];
    const scene = layoutChart(compileChart(doc), new Set(), 640, 240, measure);
    const idx = new SceneHitIndex(scene);
    const { target, neighbors } = idx.pick(scene.interactions[0].anchor);
    expect(target?.sources[0][2]).toBe('worker');
    expect(neighbors.map((i) => i.sources[0][2])).toEqual(['api', 'worker']);
    const session = new ChartSession();
    session.setModel(scene);
    session.inspect(target!.key, true);
    expect(session.selected?.sources[0][2]).toBe('worker');
    expect(idx.pick({ x: -1, y: 1 })).toEqual({ target: null, series: null, neighbors: [] });
    expect(renderSceneToSvg(scene)).toContain('<circle');
  });
  it('accepts host-specific path containment', () => {
    const scene = layoutChart(compileChart(pie), new Set(), 640, 240, measure);
    const idx = new SceneHitIndex(scene);
    const first = scene.interactions[0];
    expect(idx.pick(first.anchor).target).toBeNull();
    expect(idx.pick(first.anchor, (m) => m.key === first.key).target).toBe(first);
  });
  it('navigates exact logical spans after clipping their geometry', () => {
    const view = createTraceView(compileTrace(trace));
    const session = new ChartSession<TraceSpan>();
    const scene = layoutTrace(view, 640, 320, measure, { start: 0, end: 0.2, scrollOffset: 0 });
    session.setModel(scene.navigation!);
    expect(scene.interactionByKey.has('trace:tiny')).toBe(false);
    session.inspect('trace:query', false, true);
    const tiny = session.next('next')!;
    expect(tiny.key).toBe('trace:tiny');
    session.inspect(tiny.key, true, true);
    const span = session.selected!.sources[0];
    expect(BigInt(span.endTimeNs) - BigInt(span.startTimeNs)).toBe(1n);
    expect(renderSceneToSvg(scene)).toContain('<svg');
  });
});
