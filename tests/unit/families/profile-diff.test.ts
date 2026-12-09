import { describe, expect, it } from 'vitest';
import { searchHierarchy } from '../../../src/families/hierarchy/layout.js';
import {
  compileProfile,
  createProfileView,
  layoutProfile,
  type ProfileDocument,
  type ProfileFrame
} from '../../../src/families/profile.js';

const measure = (text: string) => text.length * 6;
const profile = (
  frames: ProfileFrame[],
  options?: ProfileDocument['options']
): ProfileDocument => ({
  version: 1,
  kind: 'profile',
  unit: 'samples',
  ...(options ? { options } : {}),
  frames
});
const diff = () =>
  profile([
    { id: 'main', name: 'main', selfWeight: '0', baselineSelfWeight: '0' },
    {
      id: 'parse',
      parentId: 'main',
      name: 'parse',
      file: 'src/Parser.ts',
      selfWeight: '1500',
      baselineSelfWeight: '1200'
    },
    {
      id: 'query',
      parentId: 'main',
      name: 'query',
      selfWeight: '1050',
      baselineSelfWeight: '1200'
    },
    { id: 'idle', parentId: 'main', name: 'idle', selfWeight: '100', baselineSelfWeight: '100' },
    { id: 'new', parentId: 'query', name: 'decodeRow', selfWeight: '50' }
  ]);
const row = (view: ReturnType<typeof createProfileView>, id: string, label: string) =>
  view.byId.get(id)!.interaction.tooltip.rows.find((value) => value.label === label);

describe('differential profiles', () => {
  it('keeps ordinary profiles unchanged', () => {
    const compiled = compileProfile(profile([{ id: 'a', name: 'a', selfWeight: '2' }]));
    expect(compiled.baselineTotalWeight).toBeUndefined();
    expect(compiled.weights.get('a')).toEqual({ self: 2n, total: 2n, start: 0n, end: 2n });
    const view = createProfileView(compiled);
    expect(view.byId.get('a')!.color).toMatch(
      /^color-mix\(in srgb, var\(--color-chart-series-\d+\) \d+%, var\(--color-surface\)\)$/
    );
    expect(view.byId.get('a')!.borderColor).toMatch(/--color-chart-series-\d+-line/);
    expect(row(view, 'a', 'Delta')).toBeUndefined();
    expect(view.flame).toBeUndefined();
  });
  it('computes baseline self and inclusive weights bottom-up', () => {
    const compiled = compileProfile(diff());
    expect(compiled.baselineTotalWeight).toBe(2500n);
    expect(compiled.totalWeight).toBe(2700n);
    expect(compiled.weights.get('main')).toMatchObject({ baselineSelf: 0n, baselineTotal: 2500n });
    expect(compiled.weights.get('query')).toMatchObject({
      self: 1050n,
      total: 1100n,
      baselineSelf: 1200n,
      baselineTotal: 1200n
    });
    expect(compiled.weights.get('new')).toMatchObject({ baselineSelf: 0n, baselineTotal: 0n });
  });
  it('validates baseline weights as unsigned integers', () => {
    const input = diff();
    input.frames[1] = { ...input.frames[1], baselineSelfWeight: '-1' };
    expect(() => compileProfile(input)).toThrow(/frames\[1\]\.baselineSelfWeight/);
  });
  it('reads exact baseline totals and signed deltas', () => {
    const view = createProfileView(compileProfile(diff()));
    expect(row(view, 'parse', 'Baseline total')).toEqual({
      label: 'Baseline total',
      format: 'number',
      value: '1,200 samples'
    });
    expect(row(view, 'parse', 'Delta')).toEqual({
      label: 'Delta',
      format: 'number',
      value: '+300 samples (+25.0%)',
      tone: 'danger'
    });
    expect(row(view, 'query', 'Delta')).toEqual({
      label: 'Delta',
      format: 'number',
      value: '−100 samples (−8.3%)'
    });
    expect(row(view, 'idle', 'Delta')!.value).toBe('0 samples (0.0%)');
    expect(row(view, 'new', 'Delta')!.value).toBe('+50 samples');
  });
  it('colors growth, reduction and unchanged frames with diverging roles', () => {
    const view = createProfileView(compileProfile(diff()));
    expect(view.byId.get('parse')!.color).toContain('--color-chart-heatmap-div-low');
    expect(view.byId.get('query')!.color).toContain('--color-chart-heatmap-div-high');
    expect(view.byId.get('idle')!.color).toContain('--color-chart-semantic-unknown');
    // Larger relative changes use more of the diverging end while preserving surface legibility.
    const share = (id: string) => Number(view.byId.get(id)!.color.match(/ (\d+)%/)![1]);
    expect(share('new')).toBe(44);
    expect(share('parse')).toBeGreaterThan(share('query'));
  });
});

describe('profile orientation', () => {
  const frames = diff().frames.map(({ baselineSelfWeight: _, ...frame }) => frame);
  it('places roots at the bottom in flame orientation', () => {
    const icicle = layoutProfile(
      createProfileView(compileProfile(profile(frames))),
      640,
      240,
      measure
    );
    const flame = layoutProfile(
      createProfileView(compileProfile(profile(frames, { orientation: 'flame' }))),
      640,
      240,
      measure
    );
    const y = (scene: typeof flame, key: string) => scene.interactionByKey.get(key)!.hitRect!.y;
    expect(y(icicle, 'profile:main')).toBeLessThan(y(icicle, 'profile:parse'));
    expect(y(flame, 'profile:main')).toBeGreaterThan(y(flame, 'profile:parse'));
    expect(y(flame, 'profile:main')).toBe(flame.rect!.y + flame.rect!.height - 24);
    expect(y(flame, 'profile:new')).toBe(flame.rect!.y + flame.rect!.height - 72);
    expect(y(icicle, 'profile:main')).toBe(icicle.rect!.y);
  });
  it('rejects unknown orientations', () => {
    expect(() =>
      compileProfile({ ...profile(frames), options: { orientation: 'sideways' } })
    ).toThrow(/options\.orientation/);
  });
});

describe('profile search', () => {
  it('reports matched inclusive weight without double counting nested matches', () => {
    const compiled = compileProfile(diff());
    const result = searchHierarchy(compiled, 'PARSER');
    expect([...result.matchedIds]).toEqual(['parse']);
    expect(result).toMatchObject({
      matchedCount: 1,
      totalCount: 5,
      matchedWeight: 1500n,
      totalWeight: 2700n,
      matchedShare: '55.6%'
    });
    // `main` contains every frame; the nested `parse` match is not added again.
    const nested = searchHierarchy(compiled, 'a');
    expect(nested.matchedIds.has('main')).toBe(true);
    expect(nested.matchedWeight).toBe(2700n);
  });
  it('dims frames outside the match set', () => {
    const compiled = compileProfile(diff());
    const view = createProfileView(
      compiled,
      new Set(),
      searchHierarchy(compiled, 'query').matchedIds
    );
    expect(view.byId.get('query')!.dimmed).toBeUndefined();
    expect(view.byId.get('main')!.dimmed).toBe(true);
    const scene = layoutProfile(view, 640, 240, measure);
    const marks = scene.marks.filter((mark) => mark.key === 'profile:main');
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((mark) => (mark as { opacity?: number }).opacity === 0.28)).toBe(true);
    expect(
      scene.marks
        .filter((mark) => mark.key === 'profile:query')
        .every((mark) => !('opacity' in mark))
    ).toBe(true);
  });
});
