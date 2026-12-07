import { expect, test } from '@playwright/test';
import type { ChartView } from '../../src/chart.js';
import type { ChartDocumentInput } from '../../src/index.js';

declare global {
  interface Window {
    perfCounts: Map<string, number>;
    perfReset: () => void;
    perfViews: ChartView[];
    perfHosts: HTMLElement[];
    perfCanvases: (HTMLCanvasElement | null)[];
  }
}

function seriesDoc(tick: number): ChartDocumentInput {
  const base = Date.UTC(2026, 11, 7, 0, 0, 0) + tick * 60_000;
  return {
    version: 1,
    title: `Tick ${tick}`,
    data: {
      fields: [
        { name: 'ts', data_type: 'timestamp' },
        { name: 'value', data_type: 'number' }
      ],
      rows: Array.from({ length: 20 }, (_, i) => [
        new Date(base + i * 60_000).toISOString(),
        String(10 + ((i + tick * 3) % 30))
      ])
    },
    spec: { visualization: 'line', encoding: { x: 'ts', y: ['value'] } }
  };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const counts = new Map<string, number>();
    window.perfCounts = counts;
    window.perfReset = () => counts.clear();
    const record = (ctx: CanvasRenderingContext2D) => {
      if (ctx.canvas?.dataset?.layer !== 'marks') return;
      const root = ctx.canvas.getRootNode();
      const host = root && 'host' in root ? (root as ShadowRoot).host : null;
      const id = host?.parentElement?.id || host?.id || 'unknown';
      counts.set(id, (counts.get(id) ?? 0) + 1);
    };
    const origReset = CanvasRenderingContext2D.prototype.reset;
    if (typeof origReset === 'function') {
      CanvasRenderingContext2D.prototype.reset = function (...args: []) {
        record(this);
        return origReset.apply(this, args);
      };
    }
  });
  await page.goto('/tests/browser/fixtures/blank.html');
});

test('window resize and theme switches only redraw affected charts without rebuilding canvases', async ({
  page
}) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.evaluate(async (doc) => {
    const entry = '/src/chart.ts';
    const { createChart } = await import(entry);
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 360px;gap:12px;width:100%';
    document.body.append(grid);
    window.perfViews = [];
    window.perfHosts = [];
    for (let i = 0; i < 4; i++) {
      const host = document.createElement('div');
      host.id = `panel-${i}`;
      host.style.cssText = 'width:100%;height:180px;--scope-chart-height:180px';
      grid.append(host);
      window.perfHosts.push(host);
      window.perfViews.push(createChart(host, doc, { theme: i < 2 ? 'system' : 'light' }));
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.perfCanvases = window.perfHosts.map((h) =>
      h.querySelector('.scopeview-view')!.shadowRoot!.querySelector('canvas[data-layer=marks]')
    );
  }, seriesDoc(0));

  const settle = () =>
    page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40)))
        )
    );

  // Viewport resize: only column 0 (panel-0, panel-2) changes width; fixed 360px panels stay untouched.
  await page.evaluate(() => window.perfReset());
  await page.setViewportSize({ width: 1000, height: 900 });
  await settle();
  const resizeCounts = await page.evaluate(() => Object.fromEntries(window.perfCounts));
  expect(resizeCounts).toEqual({ 'panel-0': 1, 'panel-2': 1 });

  // No-op theme assignment causes zero redraws.
  await page.evaluate(() => {
    window.perfReset();
    window.perfViews[2].theme = 'light';
  });
  await settle();
  expect(await page.evaluate(() => Object.fromEntries(window.perfCounts))).toEqual({});

  // OS color-scheme toggle only redraws 'system' charts (panel-0, panel-1), not fixed 'light' charts.
  await page.evaluate(() => window.perfReset());
  await page.emulateMedia({ colorScheme: 'dark' });
  await settle();
  expect(await page.evaluate(() => Object.fromEntries(window.perfCounts))).toEqual({
    'panel-0': 1,
    'panel-1': 1
  });

  // Canvas instances remain identical (no DOM teardown/rebuild).
  expect(
    await page.evaluate(() =>
      window.perfHosts.every(
        (h, i) =>
          h
            .querySelector('.scopeview-view')!
            .shadowRoot!.querySelector('canvas[data-layer=marks]') === window.perfCanvases[i]
      )
    )
  ).toBe(true);
});

test('off-screen charts pause redraws during updates and catch up when scrolled into view', async ({
  page
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(async (doc) => {
    const entry = '/src/chart.ts';
    const { createChart } = await import(entry);
    window.perfViews = [];
    window.perfHosts = [];
    for (let i = 0; i < 4; i++) {
      if (i === 2) {
        const spacer = document.createElement('div');
        spacer.style.height = '1200px';
        document.body.append(spacer);
      }
      const host = document.createElement('div');
      host.id = `vpanel-${i}`;
      host.style.cssText = 'width:500px;height:220px;--scope-chart-height:220px;margin-bottom:16px';
      document.body.append(host);
      window.perfHosts.push(host);
      window.perfViews.push(createChart(host, doc, { theme: 'light' }));
    }
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))
    );
  }, seriesDoc(0));

  // Push 5 updates while vpanel-2 and vpanel-3 are below the fold.
  const docs = Array.from({ length: 5 }, (_, k) => seriesDoc(k + 1));
  const phase1 = await page.evaluate(async (docs) => {
    window.perfReset();
    for (const doc of docs) {
      for (const view of window.perfViews) view.update(doc);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    return Object.fromEntries(window.perfCounts);
  }, docs);
  expect(phase1['vpanel-0']).toBe(5);
  expect(phase1['vpanel-1']).toBe(5);
  expect(phase1['vpanel-2'] ?? 0).toBe(0);
  expect(phase1['vpanel-3'] ?? 0).toBe(0);

  // Scroll down to reveal vpanel-2 and vpanel-3: each catches up once with the latest update.
  const catchup = await page.evaluate(async () => {
    window.perfReset();
    window.perfHosts[2].scrollIntoView();
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))
    );
    return Object.fromEntries(window.perfCounts);
  });
  expect(catchup['vpanel-2']).toBe(1);
  expect(catchup['vpanel-3']).toBe(1);

  // Now push 3 more updates: scrolled-out vpanel-0 and vpanel-1 stay paused at 0 redraws.
  const moreDocs = Array.from({ length: 3 }, (_, k) => seriesDoc(k + 10));
  const phase2 = await page.evaluate(async (docs) => {
    window.perfReset();
    for (const doc of docs) {
      for (const view of window.perfViews) view.update(doc);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    return Object.fromEntries(window.perfCounts);
  }, moreDocs);
  expect(phase2['vpanel-0'] ?? 0).toBe(0);
  expect(phase2['vpanel-1'] ?? 0).toBe(0);
  expect(phase2['vpanel-2']).toBe(3);
  expect(phase2['vpanel-3']).toBe(3);
});
