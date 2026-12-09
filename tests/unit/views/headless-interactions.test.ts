import { describe, expect, it } from 'vitest';
import { ChartLinkGroup, type LinkedHighlight } from '../../../src/core/link-group.js';
import type { RangeSelectionBinding } from '../../../src/core/range.js';
import type { ChartScene, SceneInteraction } from '../../../src/core/scene.js';
import type { TimeWindow } from '../../../src/data/time.js';
import {
  bindChartLinks,
  projectTimeCursorNs as bindingProjection
} from '../../../src/elements/link-binding.js';
import {
  buildChartDataset,
  type ChartDocument,
  compileChart,
  createChartSpec,
  type ResultSet
} from '../../../src/index.js';
import {
  enableChartLinks,
  enableRangeSelection,
  getHiddenSeries,
  getSeriesSummaries,
  projectTimeCursorNs,
  setHiddenSeries,
  toggleSeriesVisibility
} from '../../../src/interactions.js';
import {
  type InteractionHost,
  type InteractionOverlay,
  interactionHosts
} from '../../../src/views/interactions.js';
import type { ChartView } from '../../../src/views/view.js';

// Controllers depend only on the InteractionHost contract, so a DOM-free fake host verifies
// gesture arbitration, projection and cleanup without a rendered browser.

function multiSeriesChart() {
  const data: ResultSet = {
    fields: [
      { name: 'Time', data_type: 'timestamp' },
      { name: 'Service', data_type: 'string' },
      { name: 'Count', data_type: 'number' }
    ],
    rows: [
      ['2026-01-01T00:00:00Z', 'api', '10'],
      ['2026-01-01T00:01:00Z', 'api', '30'],
      ['2026-01-01T00:00:00Z', 'db', '5'],
      ['2026-01-01T00:01:00Z', 'db', null],
      ['2026-01-01T00:00:00Z', 'web', '1'],
      ['2026-01-01T00:01:00Z', 'web', '2']
    ]
  };
  const dataset = buildChartDataset(data);
  const document: ChartDocument = {
    version: 1,
    data,
    spec: createChartSpec(dataset, {
      displayType: 'line',
      mapping: {
        kind: 'axis',
        x: 'result-column-0',
        y: ['result-column-2'],
        groupBy: 'result-column-1'
      }
    })
  };
  return compileChart(document);
}

const BUCKET = 100;
function timeScene(start = 0, buckets = 10): ChartScene<unknown> {
  const interactions: SceneInteraction<unknown>[] = Array.from({ length: buckets }, (_, i) => ({
    key: `bucket-${i}`,
    sources: [[String(i)]],
    tooltip: { rows: [{ label: 'count', value: String(i) }] },
    anchor: { x: i * 10 + 5, y: 25 },
    points: [],
    time: { start: start + i * BUCKET, end: start + (i + 1) * BUCKET }
  }));
  const domain = { start, end: start + buckets * BUCKET };
  return {
    width: 100,
    height: 50,
    rect: { x: 0, y: 0, width: 100, height: 50 },
    marks: [],
    xTicks: [],
    yTicks: [],
    hitMode: 'axis',
    interactions,
    interactionByKey: new Map(interactions.map((target) => [target.key, target])),
    ariaLabel: 'test',
    time: { domain, window: domain, intervalMs: BUCKET }
  };
}

class FakeCanvas extends EventTarget {
  style = { touchAction: '' };
  captured = new Set<number>();
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 100, height: 50 };
  }
  setPointerCapture(id: number) {
    this.captured.add(id);
  }
  hasPointerCapture(id: number) {
    return this.captured.has(id);
  }
  releasePointerCapture(id: number) {
    this.captured.delete(id);
  }
}

function fakeView(options: { scene?: ChartScene<unknown> | null; chart?: boolean } = {}) {
  const view = {} as ChartView;
  const canvas = new FakeCanvas();
  const overlay: InteractionOverlay = {};
  const watchers = new Set<(target: SceneInteraction<unknown> | null) => void>();
  const cleanups: (() => void)[] = [];
  let hidden = new Set<string>();
  let hiddenWrites = 0;
  let quiet = 0;
  const state = {
    scene: options.scene === undefined ? timeScene() : options.scene,
    compiled: options.chart ? multiSeriesChart() : undefined
  };
  const host: InteractionHost = {
    select: () => {},
    cleanup: (callback) => cleanups.push(callback),
    canvas: canvas as unknown as HTMLElement,
    scene: () => state.scene,
    watch: (listener) => {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
    paint: (next) => Object.assign(overlay, next),
    quiet: () => quiet++,
    hidden: (names) => {
      if (names) {
        hidden = new Set(names);
        hiddenWrites++;
      }
      return new Set(hidden);
    },
    ...(state.compiled ? { chart: () => state.compiled! } : {})
  };
  interactionHosts.set(view, host);
  return {
    view,
    canvas,
    overlay,
    state,
    get quiet() {
      return quiet;
    },
    get hiddenWrites() {
      return hiddenWrites;
    },
    /** Simulate a reading change or render notification. */
    read(key: string | null) {
      const target = key === null ? null : (state.scene?.interactionByKey.get(key) ?? null);
      for (const watch of [...watchers]) watch(target as SceneInteraction<unknown> | null);
    },
    watchers,
    dispose() {
      for (const cleanup of cleanups) cleanup();
      interactionHosts.delete(view);
    }
  };
}

function pointer(type: string, x: number, init: Partial<PointerEvent> = {}) {
  return Object.assign(new Event(type, { cancelable: true }), {
    clientX: x,
    clientY: 25,
    button: 0,
    isPrimary: true,
    pointerId: 1,
    pointerType: 'mouse',
    ...init
  });
}
function key(name: string, init: Partial<KeyboardEvent> = {}) {
  return Object.assign(new Event('keydown', { cancelable: true }), {
    key: name,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...init
  });
}

describe('headless series visibility and summaries', () => {
  it('toggles, isolates and restores series through the view host', () => {
    const fake = fakeView({ chart: true });
    expect([...getHiddenSeries(fake.view)]).toEqual([]);
    expect([...toggleSeriesVisibility(fake.view, 'db')]).toEqual(['db']);
    expect([...toggleSeriesVisibility(fake.view, 'db')]).toEqual([]);
    expect([...toggleSeriesVisibility(fake.view, 'api', 'isolate')].sort()).toEqual(['db', 'web']);
    // Isolating the sole visible series restores every series.
    expect([...toggleSeriesVisibility(fake.view, 'api', 'isolate')]).toEqual([]);
    // Unknown names never reach the session.
    const writes = fake.hiddenWrites;
    expect([...toggleSeriesVisibility(fake.view, 'missing')]).toEqual([]);
    expect(fake.hiddenWrites).toBe(writes);
    setHiddenSeries(fake.view, ['web', 'missing']);
    expect([...getHiddenSeries(fake.view)]).toEqual(['web']);
    const copy = getHiddenSeries(fake.view) as Set<string>;
    copy.add('api');
    expect([...getHiddenSeries(fake.view)]).toEqual(['web']);
  });

  it('reports exact legend readings with paint roles and hidden state', () => {
    const fake = fakeView({ chart: true });
    setHiddenSeries(fake.view, ['db']);
    const summaries = getSeriesSummaries(fake.view);
    expect(summaries.map(({ name, hidden }) => [name, hidden])).toEqual([
      ['api', false],
      ['db', true],
      ['web', false]
    ]);
    const api = summaries[0];
    expect(api.color).toBeTruthy();
    expect(api.lineType).toMatch(/solid|dashed/);
    expect(api.readings).toEqual({ last: '30', avg: '20.00', sum: '40', min: '10', max: '30' });
    // NULL samples are excluded from arithmetic; the last sample still reports NULL.
    expect(summaries[1].readings.last).toBe('NULL');
    expect(summaries[1].readings.sum).toBe('5');
  });

  it('rejects scalars and non-metric views', () => {
    expect(() => getHiddenSeries({} as ChartView)).toThrow(/active chart view/);
    expect(() => getSeriesSummaries(fakeView().view)).toThrow(/Series visibility/);
  });
});

describe('headless range selection', () => {
  function binding(overrides: Partial<RangeSelectionBinding> = {}) {
    const commits: TimeWindow[] = [];
    const previews: (TimeWindow | null)[] = [];
    let dismissed = 0;
    const value: RangeSelectionBinding = {
      snapshot: {},
      value: null,
      onCommit: (window) => commits.push(window),
      onPreview: (window) => previews.push(window),
      onDismiss: () => dismissed++,
      ...overrides
    };
    return {
      value,
      commits,
      previews,
      get dismissed() {
        return dismissed;
      }
    };
  }

  it('brushes snapped buckets with the pointer and suppresses the trailing click', () => {
    const fake = fakeView();
    const range = binding();
    const stop = enableRangeSelection(fake.view, range.value);
    expect(fake.canvas.style.touchAction).toBe('pan-y');
    fake.canvas.dispatchEvent(pointer('pointerdown', 12));
    const move = pointer('pointermove', 37);
    let propagated = false;
    fake.canvas.addEventListener('pointermove', () => {
      propagated = true;
    });
    fake.canvas.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(true);
    expect(propagated).toBe(false);
    expect(fake.quiet).toBe(1);
    expect(fake.overlay.range).toEqual({ start: 100, end: 400 });
    fake.canvas.dispatchEvent(pointer('pointerup', 37));
    expect(range.commits).toEqual([{ start: 100, end: 400 }]);
    expect(range.previews.at(-1)).toBeNull();
    // The controlled value is still null, so the committed preview is not retained locally.
    expect(fake.overlay.range).toBeNull();
    const click = new Event('click', { cancelable: true });
    fake.canvas.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    stop();
    expect(fake.canvas.style.touchAction).toBe('');
  });

  it('ignores short drags and presses outside the plot', () => {
    const fake = fakeView();
    const range = binding();
    enableRangeSelection(fake.view, range.value);
    fake.canvas.dispatchEvent(pointer('pointerdown', 10));
    fake.canvas.dispatchEvent(pointer('pointermove', 12));
    fake.canvas.dispatchEvent(pointer('pointerup', 12));
    fake.canvas.dispatchEvent(pointer('pointerdown', 150));
    fake.canvas.dispatchEvent(pointer('pointermove', 180));
    expect(range.commits).toEqual([]);
    expect(fake.overlay.range ?? null).toBeNull();
  });

  it('adjusts with Shift+Arrow, commits with Enter and cancels or dismisses with Escape', () => {
    const fake = fakeView();
    const range = binding();
    enableRangeSelection(fake.view, range.value);
    const arrow = key('ArrowRight', { shiftKey: true });
    let reached = false;
    fake.canvas.addEventListener('keydown', () => {
      reached = true;
    });
    fake.canvas.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(true);
    expect(reached).toBe(false);
    expect(fake.overlay.range).toEqual({ start: 0, end: 200 });
    fake.canvas.dispatchEvent(key('Escape'));
    expect(fake.overlay.range).toBeNull();
    expect(range.dismissed).toBe(0);
    fake.canvas.dispatchEvent(key('ArrowRight', { shiftKey: true }));
    fake.canvas.dispatchEvent(key('ArrowRight', { shiftKey: true }));
    fake.canvas.dispatchEvent(key('Enter'));
    expect(range.commits).toEqual([{ start: 0, end: 300 }]);
    // The host accepts the commit by re-binding the controlled value.
    const stop = enableRangeSelection(fake.view, { ...range.value, value: range.commits[0] });
    expect(fake.overlay.range).toEqual({ start: 0, end: 300 });
    fake.canvas.dispatchEvent(key('Escape'));
    expect(range.dismissed).toBe(1);
    // Plain arrows stay with inspection navigation when no preview is pending.
    const plain = key('ArrowLeft');
    fake.canvas.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    fake.dispose();
    expect(fake.overlay.range).toBeNull();
    stop();
  });

  it('rejects controlled values outside the executed buckets and waits for a scene', () => {
    const fake = fakeView();
    expect(() =>
      enableRangeSelection(fake.view, binding({ value: { start: 5, end: 120 } }).value)
    ).toThrow(TypeError);
    const pending = fakeView({ scene: null });
    const range = binding({ value: { start: 100, end: 300 } });
    enableRangeSelection(pending.view, range.value);
    expect(pending.overlay.range ?? null).toBeNull();
    pending.state.scene = timeScene();
    pending.read(null);
    expect(pending.overlay.range).toEqual({ start: 100, end: 300 });
  });
});

describe('headless dashboard links', () => {
  it('publishes local temporal readings and projects peer cursors with linked readouts', () => {
    const group = new ChartLinkGroup();
    const a = fakeView();
    const b = fakeView({ scene: timeScene(0, 20) });
    const readouts: (string | null)[] = [];
    const stopA = enableChartLinks(a.view, group, { id: 'a' });
    enableChartLinks(b.view, group, {
      id: 'b',
      onLinkedInspect: ({ cursorTimeNs, target }) =>
        readouts.push(cursorTimeNs && `${cursorTimeNs}:${target?.key}`)
    });
    expect(readouts).toEqual([]);
    a.read('bucket-3');
    expect(group.state.cursorTimeNs).toBe('300000000');
    expect(b.overlay.linked).toEqual({ inspectionKey: null, cursor: 0.15 });
    expect(readouts).toEqual(['300000000:bucket-3']);
    // Renders repeat the same reading without republishing.
    a.read('bucket-3');
    expect(readouts).toHaveLength(1);
    a.read(null);
    expect(group.state.cursorTimeNs).toBeNull();
    expect(b.overlay.linked).toBeNull();
    expect(readouts).toEqual(['300000000:bucket-3', null]);
    // The peer projects against its own domain; out-of-domain cursors paint nothing.
    b.read('bucket-15');
    expect(a.overlay.linked).toBeNull();
    b.read('bucket-5');
    expect(a.overlay.linked).toEqual({ inspectionKey: null, cursor: 0.5 });
    stopA();
    expect(a.overlay.linked).toBeNull();
    b.read('bucket-6');
    expect(a.overlay.linked).toBeNull();
  });

  it('reprojects when the scene changes and disconnects with the view', () => {
    const group = new ChartLinkGroup();
    const a = fakeView();
    enableChartLinks(a.view, group, { id: 'a' });
    const peer = group.connect('peer', () => {});
    peer.cursor('250000000');
    expect(a.overlay.linked?.cursor).toBe(0.25);
    a.state.scene = timeScene(0, 5);
    a.read(null);
    expect(a.overlay.linked?.cursor).toBe(0.5);
    a.dispose();
    expect(a.overlay.linked).toBeNull();
    expect(() => group.connect('a', () => {})).not.toThrow();
  });

  it('syncs committed range windows when requested', () => {
    const group = new ChartLinkGroup();
    const a = fakeView();
    const b = fakeView();
    enableChartLinks(a.view, group, { id: 'a', syncWindow: true });
    enableChartLinks(b.view, group, { id: 'b', syncWindow: true });
    enableRangeSelection(a.view, { snapshot: {}, value: null, onCommit: () => {} });
    a.canvas.dispatchEvent(key('ArrowRight', { shiftKey: true }));
    a.canvas.dispatchEvent(key('Enter'));
    expect(group.state.window).toEqual({ startTimeNs: '0', endTimeNs: '200000000' });
    expect(b.overlay.range).toEqual({ start: 0, end: 200 });
  });

  it('projects nanosecond cursors exactly and rejects invalid domains', () => {
    expect(projectTimeCursorNs('1500000', { start: 0, end: 3 })).toBe(0.5);
    expect(projectTimeCursorNs('-1000000', { start: -2, end: 0 })).toBe(0.5);
    expect(projectTimeCursorNs(null, { start: 0, end: 1 })).toBeNull();
    expect(projectTimeCursorNs('5000000', { start: 0, end: 1 })).toBeNull();
    expect(projectTimeCursorNs('1', { start: 1, end: 1 })).toBeNull();
    expect(projectTimeCursorNs('x', { start: 0, end: 1 })).toBeNull();
    expect(projectTimeCursorNs('1', undefined)).toBeNull();
    expect(bindingProjection).toBe(projectTimeCursorNs);
  });
});

describe('element link binding auto-projection', () => {
  class Target extends EventTarget {
    linkedHighlight: LinkedHighlight | null = null;
    timeDomain = { start: 0, end: 1000 };
  }
  it('publishes cursorTimeMs and projects peers against the target time domain', () => {
    const group = new ChartLinkGroup();
    const target = new Target();
    const binding = bindChartLinks(target, group, { id: 'element' });
    target.dispatchEvent(new CustomEvent('scope-inspect', { detail: { cursorTimeMs: 250 } }));
    expect(group.state.cursorTimeNs).toBe('250000000');
    const peer = group.connect('peer', () => {});
    peer.cursor('750000000');
    expect(target.linkedHighlight).toEqual({ inspectionKey: null, cursor: 0.75 });
    binding.disconnect();
  });
});
