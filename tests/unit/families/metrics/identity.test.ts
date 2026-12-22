import { describe, it, expect } from 'vitest';
import { ChartSession, compileChart, layoutChart } from '../../../../src/index.js';
import { identifyScatter } from '../../../../src/families/metrics/identity.js';
import scatter from '../../../../examples/documents/scatter.json';
import pie from '../../../../examples/documents/pie.json';
import top from '../../../../examples/documents/top-list.json';
import tree from '../../../../examples/documents/treemap.json';
import heatmap from '../../../../examples/documents/heatmap.json';

const layout = (input: ReturnType<typeof compileChart>, width = 640) =>
  layoutChart(input, new Set(), width, 300, (s) => s.length * 6);

describe('metric target identity', () => {
  it('keeps positional keys through relayout but clears selection and hover on replacement', () => {
    for (const doc of [scatter, heatmap]) {
      const session = new ChartSession('compare');
      const compiled = compileChart(doc),
        before = layout(compiled);
      session.setModel(before);
      const key = before.interactions[0].key;
      session.inspect(key, true);
      session.inspect(before.interactions[1].key);
      session.setModel(layout(compiled, 720));
      expect(session.selected?.key).toBe(key);
      expect(session.hovered).toBeTruthy();
      const next = structuredClone(doc);
      next.data.rows.reverse();
      session.setModel(layout(compileChart(next)));
      expect(session.selected).toBeNull();
      expect(session.active).toBeNull();
      expect(session.hovered).toBeNull();
      session.restorePin(key);
      expect(session.selected).toBeNull();
    }
  });
  it('rejects missing, ambiguous and empty IDs without mutating the snapshot', () => {
    const compiled = compileChart(scatter);
    expect(() => identifyScatter(compiled, 'absent')).toThrow('scatterId');
    const duplicate = structuredClone(compileChart(scatter).document);
    duplicate.data.fields.push({ name: 'service', data_type: 'string' });
    for (const row of duplicate.data.rows) row.push('x');
    expect(() => identifyScatter(compileChart(duplicate), 'service')).toThrow('scatterId');
    const empty = structuredClone(scatter);
    empty.data.rows[0][2] = '';
    expect(() => identifyScatter(compileChart(empty), 'service')).toThrow('scatterId');
    const keyed = identifyScatter(compiled, 'service');
    expect(layout(keyed).interactions[0].identityScope).toBeUndefined();
    expect(layout(compiled).interactions[0].identityScope).toBeDefined();
  });
  it('follows a category rather than its rank', () => {
    for (const doc of [pie, top, tree]) {
      const session = new ChartSession();
      const scene = layout(compileChart(doc));
      const target = scene.interactions[0];
      session.setModel(scene);
      session.inspect(target.key, true);
      const next = structuredClone(doc);
      next.data.rows.reverse();
      if (doc === pie) next.data.rows[0][1] = '999999999';
      session.setModel(layout(compileChart(next)));
      expect(session.selected?.sources[0][0]).toBe(target.sources[0][0]);
    }
  });
});
