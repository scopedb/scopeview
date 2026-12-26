import { test, expect } from '@playwright/test';
import type { BoundView, Reading } from '../../src/index.js';
import type { MountedView } from '../../src/browser.js';

declare global {
  interface Window {
    composed: {
      ui: MountedView;
      first: BoundView;
      pair: BoundView;
      other: BoundView;
      events: (Reading | null)[];
    };
  }
}
test.beforeEach(async ({ page }) => {
  await page.goto('/tests/browser/fixtures/blank.html');
  await page.evaluate(async () => {
    const entry = '/src/index.ts',
      browser = '/src/browser.ts';
    const { bind, snapshot, parseViewSpec } = await import(entry);
    const { mount } = await import(browser);
    const host = document.createElement('div');
    host.id = 'app';
    document.body.append(host);
    const make = (scope: string, revision: string, tail?: string) =>
      snapshot(
        {
          fields: [
            { name: 'time', data_type: 'timestamp' },
            { name: 'count', data_type: 'number' }
          ],
          rows: Array.from({ length: tail ? 4 : 3 }, (_, i) => [
            new Date(i * 3600000).toISOString(),
            i === 3 ? tail : String(i)
          ])
        },
        {
          scope,
          revision,
          semantics: {
            time: {
              kind: 'buckets',
              field: 'time',
              intervalMs: 3600000,
              window: { start: 0, end: 14400000 },
              coverage: 'unknown',
              gapIntervals: tail ? [] : [{ start: 10800000, end: 14400000 }]
            }
          }
        }
      );
    const trend = (id: string) => ({
      id,
      kind: 'chart',
      source: id,
      linkTime: 'events',
      spec: { visualization: 'line', encoding: { x: 'time', y: ['count'] } }
    });
    const first = bind(
      { version: 1, root: trend('github') },
      { github: make('github', '1', '10') }
    );
    const spec = parseViewSpec({
      version: 1,
      root: {
        id: 'desk',
        kind: 'group',
        direction: 'column',
        children: [
          { id: 'title', kind: 'text', text: '<img> & charts' },
          {
            id: 'compare',
            kind: 'group',
            direction: 'row',
            children: [trend('github'), trend('bluesky')]
          },
          { id: 'values', kind: 'table', source: 'github', linkTime: 'events', fields: ['count'] }
        ]
      }
    });
    const paired = (scope: string) =>
      bind(spec, { github: make(scope, '2', '9007199254740993'), bluesky: make('bluesky', '1') });
    const pair = paired('github'),
      other = paired('different');
    const events: (Reading | null)[] = [];
    const ui = mount(host, first, { onSelect: (r: Reading | null) => events.push(r) });
    window.composed = { ui, first, pair, other, events };
  });
});
test('reparents a selected chart and links exact data across chart and table without replaying user events', async ({
  page
}) => {
  const canvas = page.locator('[data-node=github] .canvas');
  await canvas.press('End');
  await canvas.press('Enter');
  const out = page.locator('[data-node=github] output');
  await expect(out).toContainText('03:00');
  expect(
    await page.evaluate(async () => {
      const { ui, pair, first } = window.composed;
      const next = ui.update(pair);
      return [ui.current === first, await next, ui.current === pair];
    })
  ).toEqual([true, true, true]);
  await expect(canvas).toBeFocused();
  await expect(out).toHaveText('1970-01-01 03:00 UTC · 1 h · count 9,007,199,254,740,993');
  await expect(page.locator('[data-node=values] output')).toBeHidden();
  await expect(page.locator('[data-node=bluesky] output')).toContainText('Missing data');
  await expect(page.locator('tr[data-active]')).toHaveText('9007199254740993');
  await expect(page.locator('#app img')).toHaveCount(0);
  await page.evaluate(() => {
    window.composed.ui.theme = 'dark';
  });
  await expect(out).toContainText('03:00');
  expect(await page.evaluate(() => window.composed.events.length)).toBe(1);
  await page.evaluate(() => window.composed.ui.update(window.composed.other));
  await expect(out).toBeHidden();
  expect(await page.evaluate(() => window.composed.events)).toMatchObject([
    { revision: '1', rows: [[expect.any(String), '10']] },
    null
  ]);
  await page.getByRole('button', { name: '0', exact: true }).click();
  await expect(out).toContainText('count 0');
  await page.keyboard.press('Escape');
  await expect(out).toBeHidden();
});
test('newer updates win, failure preserves the last commit and disposal cancels pending work', async ({
  page
}) => {
  expect(
    await page.evaluate(async () => {
      const { ui, first, pair, other } = window.composed;
      const winners = await Promise.all([ui.update(other), ui.update(pair)]);
      let failed = false;
      try {
        await ui.update({} as BoundView);
      } catch {
        failed = true;
      }
      return [...winners, failed, ui.current === pair, ui.current !== first];
    })
  ).toEqual([false, true, true, true, true]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#app .canvas')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(
    await page.evaluate(() => {
      const { ui, first } = window.composed;
      const pending = ui.update(first);
      ui.dispose();
      ui.dispose();
      return pending;
    })
  ).toBe(false);
  await expect(page.locator('#app > *')).toHaveCount(0);
});

test('independent mounts page large tables and link the hidden time column across page boundaries', async ({
  page
}) => {
  await page.evaluate(async () => {
    const entry = '/src/index.ts',
      browser = '/src/browser.ts';
    const { bind, snapshot } = await import(entry);
    const { mount } = await import(browser);
    const data = snapshot(
      {
        fields: [
          { name: 't', data_type: 'timestamp' },
          { name: 'v', data_type: 'number' }
        ],
        rows: Array.from({ length: 101 }, (_, i) => [new Date(i * 1000).toISOString(), String(i)])
      },
      {
        scope: 'x',
        revision: '1',
        semantics: { time: { kind: 'buckets', intervalMs: 1000, field: 't', coverage: 'unknown' } }
      }
    );
    const view = bind(
      {
        version: 1,
        root: {
          id: 'group',
          kind: 'group',
          direction: 'column',
          children: [
            {
              id: 'plot',
              kind: 'chart',
              linkTime: 't',
              source: 'data',
              spec: { visualization: 'line', encoding: { x: 't', y: ['v'] } }
            },
            { id: 'data', kind: 'table', linkTime: 't', source: 'data', fields: ['v'] }
          ]
        }
      },
      { data }
    );
    for (const id of ['left', 'right']) {
      const el = document.createElement('section');
      el.id = id;
      document.body.append(el);
      mount(el, view);
    }
  });
  const left = page.locator('#left'),
    right = page.locator('#right');
  await expect(left.locator('tbody tr')).toHaveCount(100);
  await left.locator('.canvas').press('End');
  await left.locator('.canvas').press('Enter');
  await expect(left.locator('tbody tr[data-active]')).toHaveText('100');
  await expect(right.locator('tbody tr')).toHaveCount(100);
  await expect(right.locator('tbody tr[data-active]')).toHaveCount(0);
  await left.getByRole('button', { name: 'Previous' }).click();
  await expect(left.locator('tbody tr')).toHaveCount(100);
});

test('host controls can add a second chart without dismissing the selected hour', async ({
  page
}) => {
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Compare';
    button.addEventListener('click', () => window.composed.ui.update(window.composed.pair));
    document.body.append(button);
  });
  const plot = page.locator('[data-node=github] .canvas');
  await plot.press('End');
  await plot.press('Enter');
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.locator('[data-node=bluesky] output')).toContainText('Missing data');
  expect(await page.evaluate(() => window.composed.events.length)).toBe(1);
});

test('composed defaults, accent and inherited tokens keep the same data and keyboard selection', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(async () => {
    const { ui, pair } = window.composed;
    const app = document.getElementById('app')!;
    app.style.setProperty('--color-text-brand', '#114488');
    app.style.setProperty('--scope-chart-height', '188px');
    await ui.update(pair);
  });
  const canvas = page.locator('[data-node=github] .canvas');
  const output = page.locator('[data-node=github] output');
  await expect(canvas).toHaveCSS('height', '188px');
  await canvas.press('End');
  await canvas.press('Enter');
  await expect(output).toHaveCSS('border-inline-start-color', 'rgb(17, 68, 136)');
  const current = page.locator('[data-node=values] tr[data-active] td');
  await expect(current).toHaveCSS('text-align', 'end');
  await expect(current).toHaveCSS('font-weight', '600');
  await expect(current).toHaveText('9007199254740993');
  await page.evaluate(() => {
    window.composed.ui.theme = {
      mode: 'dark',
      colors: { accent: '#f0c370', mutedText: '#ead9bd', surface: '#151619' },
      fontSize: 15
    };
  });
  await expect(output).toHaveCSS('border-inline-start-color', 'rgb(240, 195, 112)');
  await expect(page.locator('#app th')).toHaveCSS('color', 'rgb(234, 217, 189)');
  await expect(canvas).toHaveCSS('outline-color', 'rgb(240, 195, 112)');
  await expect(current).toHaveCSS('font-size', '15px');
  expect(
    await output.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
    )
  ).toBe(true);
  expect(
    await page.evaluate(() => {
      const { ui, events } = window.composed;
      const before = ui.theme;
      try {
        ui.theme = { colors: { accent: 'invalid' } };
      } catch {
        return ui.theme === before && events.length === 1;
      }
      return false;
    })
  ).toBe(true);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => {
    window.composed.ui.theme = 'system';
  });
  await expect(output).toHaveCSS('border-inline-start-color', 'rgb(17, 68, 136)');
  await expect(page.locator('#app > .scopeview-view')).toHaveCSS(
    'background-color',
    'rgb(26, 32, 41)'
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('#app > .scopeview-view')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)'
  );
  await expect(current).toHaveText('9007199254740993');
});
test('timestamp presentation preserves precision, offsets and exact raw readings', async ({
  page
}) => {
  await page.evaluate(async () => {
    const entry = '/src/index.ts';
    const { snapshot, bind } = await import(entry);
    const data = snapshot(
      {
        fields: [
          { name: 'timestamp', data_type: 'timestamp' },
          { name: 'value', data_type: 'number' }
        ],
        rows: [
          ['2026-12-22T03:00:00Z', '0'],
          ['2026-12-22T03:00:00.000123Z', null],
          ['2026-12-22T08:00:00+05:00', '9']
        ]
      },
      { scope: 'test', revision: 'v1' }
    );
    await window.composed.ui.update(
      bind(
        {
          version: 1,
          root: {
            kind: 'group',
            direction: 'column',
            id: 'summary',
            children: [
              { kind: 'text', text: 'Observed', id: 'heading' },
              { kind: 'table', id: 'log', source: 'data', fields: ['timestamp', 'value'] }
            ]
          }
        },
        { data }
      )
    );
  });
  await expect(page.locator('[data-node=heading]')).toHaveCSS('font-size', '14px');
  const times = page.locator('#app tbody button');
  await expect(times).toHaveText([
    '2026-12-22 03:00 UTC',
    '2026-12-22T03:00:00.000123Z',
    '2026-12-22T08:00:00+05:00'
  ]);
  await expect(times.first().locator('time')).toHaveAttribute('datetime', '2026-12-22T03:00:00Z');
  await times.first().click();
  expect(await page.evaluate(() => window.composed.events[0])).toMatchObject({
    rows: [['2026-12-22T03:00:00Z', '0']]
  });
});

test('the host can clear a composed selection once without disposing the surface', async ({
  page
}) => {
  await page.evaluate(() => window.composed.ui.update(window.composed.pair));
  await page.getByRole('button', { name: '0', exact: true }).press('Enter');
  await expect(page.locator('tr[data-active]')).toHaveText('0');
  await page.evaluate(() => {
    window.composed.ui.clearSelection();
    window.composed.ui.clearSelection();
  });
  await expect(page.locator('tr[data-active]')).toHaveCount(0);
  expect(await page.evaluate(() => window.composed.events)).toMatchObject([
    { node: 'values' },
    null
  ]);
});

test('bento grid cards reconcile in place with solo legend state, unit formatting, and barFields', async ({
  page
}) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.evaluate(async () => {
    const entry = '/src/index.ts',
      browser = '/src/browser.ts';
    const { bind, snapshot } = await import(entry);
    const { mount } = await import(browser);
    const host = document.createElement('div');
    host.id = 'dash';
    document.body.append(host);
    const makeSeries = (rev: string, mult: number) =>
      snapshot(
        {
          fields: [
            { name: 'time', data_type: 'timestamp' },
            { name: 'host', data_type: 'string' },
            { name: 'bytes', data_type: 'number' }
          ],
          rows: [
            ['2026-01-01T00:00:00Z', 'alpha', String(1024 * mult)],
            ['2026-01-01T00:01:00Z', 'alpha', String(2048 * mult)],
            ['2026-01-01T00:00:00Z', 'beta', String(4096 * mult)],
            ['2026-01-01T00:01:00Z', 'beta', String(4096 * mult)]
          ]
        },
        {
          scope: 'fleet',
          revision: rev,
          units: [{ field: 'bytes', unitFamily: 'bytes-iec', decimals: 1 }],
          semantics: {
            time: {
              kind: 'buckets',
              field: 'time',
              intervalMs: 60000,
              window: {
                start: Date.parse('2026-01-01T00:00:00Z'),
                end: Date.parse('2026-01-01T00:02:00Z')
              },
              coverage: 'complete'
            }
          }
        }
      );
    const viewSpec = {
      version: 1 as const,
      root: {
        id: 'grid',
        kind: 'grid' as const,
        columns: 12,
        children: [
          {
            id: 'mem',
            kind: 'chart' as const,
            source: 'fleet',
            span: 6,
            linkTime: 't',
            title: 'Memory RSS',
            description: 'Live per-host bytes',
            height: 180,
            legend: ['last', 'max'] as ('last' | 'max')[],
            spec: {
              visualization: 'line' as const,
              encoding: { x: 'time', y: ['bytes'], series: 'host' }
            },
            options: { thresholds: [{ value: '3072', label: 'Warn', tone: 'warning' as const }] }
          },
          {
            id: 'hosts',
            kind: 'table' as const,
            source: 'fleet',
            span: 6,
            title: 'Host Table',
            fields: ['host', 'bytes'],
            barFields: ['bytes']
          }
        ]
      }
    };
    const v1 = bind(viewSpec, { fleet: makeSeries('1', 1) });
    const v2 = bind(viewSpec, { fleet: makeSeries('2', 2) });
    const ui = mount(host, v1, {
      surface: 'cards',
      onSelect: (r: Reading | null) => window.composed.events.push(r)
    });
    (window as unknown as Record<string, unknown>).dash = { ui, v1, v2 };
  });

  const dash = page.locator('#dash');
  await expect(dash.locator('> .scopeview-view')).toHaveAttribute('data-surface', 'cards');
  await expect(dash.locator('[data-node=mem] .panel-title')).toHaveText('Memory RSS');
  await expect(dash.locator('[data-node=mem] .panel-desc')).toHaveText('Live per-host bytes');
  await expect(dash.locator('[data-node=mem] .canvas')).toHaveCSS('height', '180px');
  await expect(dash.locator('[data-node=hosts] td.bar').first()).toHaveText('1.0 KiB');
  await expect(dash.locator('[data-node=hosts] td.bar').nth(2)).toHaveText('4.0 KiB');

  // Solo 'alpha' in the legend and verify default theme resolves real swatch paint
  const alphaBtn = dash.locator('[data-node=mem] .legend-item', { hasText: 'alpha' });
  const betaBtn = dash.locator('[data-node=mem] .legend-item', { hasText: 'beta' });
  for (const btn of [alphaBtn, betaBtn]) {
    expect(
      await btn.locator('.legend-swatch').evaluate((el) => {
        const cs = getComputedStyle(el);
        return cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none';
      })
    ).toBe(true);
  }
  await alphaBtn.click();
  await expect(alphaBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(betaBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(dash.locator('[data-node=mem] .legend-reset')).toHaveText('Show all');

  // Reconcile in place: same <canvas> element identity AND hidden series survive update()
  const sameCanvas = await page.evaluate(async () => {
    const w = window as unknown as {
      dash: { ui: MountedView; v2: BoundView };
    };
    const getCanvas = () =>
      document
        .querySelector('#dash > .scopeview-view')!
        .shadowRoot!.querySelector('[data-node=mem] .scopeview-view')!
        .shadowRoot!.querySelector('canvas');
    const before = getCanvas();
    const ok = await w.dash.ui.update(w.dash.v2);
    const after = getCanvas();
    return ok && before !== null && before === after;
  });
  expect(sameCanvas).toBe(true);
  await expect(dash.locator('[data-node=hosts] td.bar').first()).toHaveText('2.0 KiB');
  await expect(betaBtn).toHaveAttribute('aria-pressed', 'false');

  // The pin follows the visible series, including after a refresh and legend changes.
  await dash.locator('.canvas').press('End');
  await dash.locator('.canvas').press('Enter');
  const reading = dash.locator('[data-node=mem] output');
  await expect(reading).toContainText('alpha 4.0 KiB');
  await expect(reading).not.toContainText('beta');
  expect(await page.evaluate(() => window.composed.events.at(-1))).toMatchObject({
    rows: [[expect.any(String), 'alpha', '4096']]
  });
  await page.evaluate(() => {
    const { ui, v1 } = (window as unknown as { dash: { ui: MountedView; v1: BoundView } }).dash;
    return ui.update(v1);
  });
  await expect(reading).toContainText('alpha 2.0 KiB');
  await dash.locator('.legend-item').nth(1).click();
  await expect(reading).toContainText('beta 4.0 KiB');
  await expect(reading).not.toContainText('alpha');

  // Show all restores every series
  await dash.locator('[data-node=mem] .legend-reset').click();
  await expect(betaBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(dash.locator('[data-node=mem] .legend-reset')).toHaveCount(0);

  await expect(reading).toContainText('alpha 2.0 KiB');
  await expect(reading).toContainText('beta 4.0 KiB');

  await dash.locator('[data-node=hosts] tbody button').nth(2).click();
  expect(await page.evaluate(() => window.composed.events.at(-1))).toMatchObject({
    rows: [['beta', '4096']]
  });

  // Container query collapses grid cleanly below 640px without horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('linked hover cursor, brush range selection, refreshing bar, and hover-pause deferral work together', async ({
  page
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.evaluate(async () => {
    const entry = '/src/index.ts',
      browser = '/src/browser.ts';
    const { bind, snapshot } = await import(entry);
    const { mount } = await import(browser);
    const host = document.createElement('div');
    host.id = 'live';
    document.body.append(host);
    const base = Date.parse('2026-01-01T00:00:00Z');
    const makeSnap = (scope: string, rev: string, offset: number) =>
      snapshot(
        {
          fields: [
            { name: 't', data_type: 'timestamp' },
            { name: 'v', data_type: 'number' }
          ],
          rows: Array.from({ length: 10 }, (_, i) => [
            new Date(base + i * 60000).toISOString(),
            String(offset + i * 5)
          ])
        },
        {
          scope,
          revision: rev,
          semantics: {
            time: {
              kind: 'buckets',
              field: 't',
              intervalMs: 60000,
              window: { start: base, end: base + 10 * 60000 },
              coverage: 'complete'
            }
          }
        }
      );
    const viewSpec = {
      version: 1 as const,
      root: {
        id: 'g',
        kind: 'grid' as const,
        columns: 12,
        children: [
          {
            id: 'cpu',
            kind: 'chart' as const,
            source: 'cpu',
            span: 6,
            linkTime: 'sync',
            height: 180,
            spec: { visualization: 'line' as const, encoding: { x: 't', y: ['v'] } }
          },
          {
            id: 'mem',
            kind: 'chart' as const,
            source: 'mem',
            span: 6,
            linkTime: 'sync',
            height: 180,
            spec: { visualization: 'line' as const, encoding: { x: 't', y: ['v'] } }
          }
        ]
      }
    };
    const v1 = bind(viewSpec, { cpu: makeSnap('cpu', '1', 10), mem: makeSnap('mem', '1', 20) });
    const v2 = bind(viewSpec, { cpu: makeSnap('cpu', '2', 50), mem: makeSnap('mem', '2', 60) });
    const v3 = bind(viewSpec, { cpu: makeSnap('cpu', '3', 80), mem: makeSnap('mem', '3', 90) });
    const cursors: { timeMs: number | null; linkTime: string }[] = [];
    const ranges: unknown[] = [];
    const pendingLog: boolean[] = [];
    const ui = mount(host, v1, {
      onCursorChange: (c: { timeMs: number | null; linkTime: string }) => cursors.push(c),
      onRangeSelect: (r: unknown) => ranges.push(r),
      onPendingChange: (p: boolean) => pendingLog.push(p)
    });
    (window as unknown as Record<string, unknown>).live = {
      ui,
      v1,
      v2,
      v3,
      cursors,
      ranges,
      pendingLog
    };
  });

  // 1. Non-blocking refreshing indicator
  await page.evaluate(() => {
    const w = window as unknown as { live: { ui: MountedView } };
    w.live.ui.refreshing = true;
  });
  const liveView = page.locator('#live > .scopeview-view');
  await expect(liveView).toHaveAttribute('data-refreshing', '');
  await expect(liveView).toHaveAttribute('aria-busy', 'true');

  // 2. Hover chart A -> linked cursor fires, and deferWhileInspecting holds v2 until pointer leaves
  const cpuCanvas = page.locator('#live [data-node=cpu] .canvas');
  const box = (await cpuCanvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as unknown as {
          live: { cursors: { timeMs: number | null; linkTime: string }[] };
        };
        return w.live.cursors.find((c) => c.timeMs !== null) ?? null;
      })
    )
    .toMatchObject({ linkTime: 'sync', timeMs: expect.any(Number) });

  const deferredState = await page.evaluate(async () => {
    const w = window as unknown as {
      live: {
        ui: MountedView;
        v1: BoundView;
        v2: BoundView;
        pendingLog: boolean[];
        promise?: Promise<boolean>;
      };
    };
    w.live.promise = w.live.ui.update(w.live.v2, { deferWhileInspecting: true });
    await Promise.resolve();
    await Promise.resolve();
    return {
      pending: w.live.ui.pendingUpdate,
      stillV1: w.live.ui.current === w.live.v1,
      pendingLog: [...w.live.pendingLog]
    };
  });
  expect(deferredState).toEqual({ pending: true, stillV1: true, pendingLog: [true] });

  // Leaving the chart automatically commits the deferred v2 update and clears cursor
  await page.mouse.move(5, 5);
  const flushed = await page.evaluate(async () => {
    const w = window as unknown as {
      live: { ui: MountedView; v2: BoundView; promise: Promise<boolean>; pendingLog: boolean[] };
    };
    const committed = await w.live.promise;
    return {
      committed,
      pending: w.live.ui.pendingUpdate,
      nowV2: w.live.ui.current === w.live.v2,
      pendingLog: [...w.live.pendingLog]
    };
  });
  expect(flushed).toEqual({
    committed: true,
    pending: false,
    nowV2: true,
    pendingLog: [true, false]
  });

  // 3. Explicit flushPending() commits immediately even while hovering
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as unknown as {
          live: { cursors: { timeMs: number | null }[] };
        };
        return w.live.cursors.at(-1)?.timeMs ?? null;
      })
    )
    .not.toBeNull();
  const manualFlush = await page.evaluate(async () => {
    const w = window as unknown as { live: { ui: MountedView; v3: BoundView } };
    const p = w.live.ui.update(w.live.v3, { deferWhileInspecting: true });
    await Promise.resolve();
    await Promise.resolve();
    const ok = w.live.ui.flushPending();
    return { ok, resolved: await p, nowV3: w.live.ui.current === w.live.v3 };
  });
  expect(manualFlush).toEqual({ ok: true, resolved: true, nowV3: true });

  // A deferred refresh must let the brush commit against its original revision.
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5, { steps: 6 });
  expect(
    await page.evaluate(async () => {
      const w = window as unknown as {
        live: { ui: MountedView; v2: BoundView; promise: Promise<boolean> };
      };
      w.live.promise = w.live.ui.update(w.live.v2, { deferWhileInspecting: true });
      await Promise.resolve();
      return w.live.ui.pendingUpdate;
    })
  ).toBe(true);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as unknown as { live: { ranges: unknown[] } };
        return w.live.ranges.at(-1) ?? null;
      })
    )
    .toMatchObject({
      node: 'cpu',
      source: 'cpu',
      linkTime: 'sync',
      scope: 'cpu',
      revision: '3',
      range: { start: expect.any(Number), end: expect.any(Number) }
    });
  const validRange = await page.evaluate(() => {
    const w = window as unknown as {
      live: { ranges: { range: { start: number; end: number } }[] };
    };
    const r = w.live.ranges.at(-1)!.range;
    return r.end > r.start;
  });
  expect(validRange).toBe(true);
  expect(
    await page.evaluate(async () => {
      const { ui, promise, v2 } = (
        window as unknown as { live: { ui: MountedView; promise: Promise<boolean>; v2: BoundView } }
      ).live;
      return (await promise) && ui.current === v2;
    })
  ).toBe(true);
});

test('links the same instant across native buckets and formats quantities without changing source rows', async ({
  page
}) => {
  await page.evaluate(async () => {
    const entry = '/src/index.ts';
    const { bind, snapshot } = await import(entry);
    const metrics = [
      { name: 'mem', data_type: 'number' },
      { name: 'cpu', data_type: 'number' }
    ];
    const values = ['927989760', '0.16899757396941'];
    const units = [
      { field: 'mem', unitFamily: 'bytes-iec', decimals: 1 },
      { field: 'cpu', unit: 'cores', decimals: 3 }
    ];
    const data = (scope: string, intervalMs: number, starts: number[], start = 0) =>
      snapshot(
        {
          fields: [{ name: 't', data_type: 'timestamp' }, ...metrics],
          rows: starts.map((t) => [new Date(t).toISOString(), ...values])
        },
        {
          scope,
          revision: '1',
          units,
          semantics: {
            time: {
              kind: 'buckets',
              field: 't',
              intervalMs,
              window: { start, end: 60000 },
              coverage: 'unknown'
            }
          }
        }
      );
    const line = (id: string) => ({
      kind: 'chart',
      id,
      source: id,
      linkTime: 'incident',
      spec: { visualization: 'line', encoding: { x: 't', y: ['mem'] } }
    });
    await window.composed.ui.update(
      bind(
        {
          version: 1,
          root: {
            id: 'root',
            kind: 'grid',
            children: [
              {
                id: 'kpi',
                kind: 'chart',
                source: 'totals',
                spec: { visualization: 'big-number', encoding: { values: ['mem', 'cpu'] } }
              },
              line('second'),
              line('minute'),
              {
                id: 'host',
                kind: 'table',
                source: 'host',
                linkTime: 'incident',
                fields: ['t', 'mem', 'cpu']
              }
            ]
          }
        },
        {
          totals: snapshot(
            { fields: metrics, rows: [values] },
            { scope: 'totals', revision: '1', units }
          ),
          second: data('second', 1000, [0, 13000, 41000]),
          host: data('host', 10000, [10000, 40000], 13000),
          minute: data('minute', 60000, [0])
        }
      )
    );
  });
  const plot = page.locator('[data-node=second] .canvas');
  await plot.press('End');
  await plot.press('Enter');
  const row = page.locator('tr[data-active]');
  await expect(row).toContainText('00:00:40');
  await expect(page.locator('[data-node=minute] output')).toContainText('1 min · mem 885.0 MiB');
  expect(await page.evaluate(() => window.composed.events.at(-1))).toMatchObject({
    interval: { start: 41000, end: 42000 },
    rows: [[expect.any(String), '927989760', '0.16899757396941']]
  });
  await expect(page.locator('.value-number')).toHaveText(['885.0 MiB', '0.169 cores']);
  await expect(row.locator('td.number')).toHaveText(['885.0 MiB', '0.169 cores']);
  // No clamping to a later peer window. A clipped first bucket starts at 13s.
  await plot.press('Home');
  await plot.press('Enter');
  await expect(row).toHaveCount(0);
  await page.locator('tbody button').first().click();
  await expect(page.locator('[data-node=second] output')).toContainText('00:00:13');
});
