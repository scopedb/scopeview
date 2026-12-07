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

function seriesDoc(tick: number, offset = 0, yField = 'value'): ChartDocumentInput {
  const base = Date.UTC(2026, 11, 7, 0, 0, 0) + tick * 60_000;
  return {
    version: 1,
    title: `Tick ${tick}`,
    data: {
      fields: [
        { name: 'ts', data_type: 'timestamp' },
        { name: yField, data_type: 'number' }
      ],
      rows: Array.from({ length: 20 }, (_, i) => [
        new Date(base + i * 60_000).toISOString(),
        String(10 + offset + ((i + tick * 7) % 30))
      ])
    },
    spec: { visualization: 'line', encoding: { x: 'ts', y: [yField] } }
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
    const style = document.createElement('style');
    style.textContent = `
      @media (prefers-color-scheme: dark) {
        #panel-media { --color-chart-series-1: #ff5500; }
      }
      @media (max-width: 1000px) {
        #panel-vw { --scope-chart-font-scale: 1.5; }
      }
    `;
    document.head.append(style);
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 220px 220px;gap:12px;width:100%';
    document.body.append(grid);
    window.perfViews = [];
    window.perfHosts = [];
    const specs: { id: string; theme: 'system' | 'light'; fluid?: boolean }[] = [
      { id: 'panel-0', theme: 'system', fluid: true },
      { id: 'panel-1', theme: 'system' },
      { id: 'panel-2', theme: 'light' },
      { id: 'panel-3', theme: 'light', fluid: true },
      { id: 'panel-media', theme: 'light' },
      { id: 'panel-vw', theme: 'light' }
    ];
    for (const spec of specs) {
      const host = document.createElement('div');
      host.id = spec.id;
      host.style.cssText = spec.fluid
        ? 'width:100%;height:180px;--scope-chart-height:180px'
        : 'width:220px;height:180px;--scope-chart-height:180px';
      grid.append(host);
      window.perfHosts.push(host);
      window.perfViews.push(createChart(host, doc, { theme: spec.theme }));
    }
  }, seriesDoc(0));

  await expect
    .poll(() => page.evaluate(() => Object.keys(Object.fromEntries(window.perfCounts)).length))
    .toBe(6);

  await page.evaluate(() => {
    window.perfCanvases = window.perfHosts.map((h) =>
      h.querySelector('.scopeview-view')!.shadowRoot!.querySelector('canvas[data-layer=marks]')
    );
  });

  // Viewport resize: fluid column (panel-0, panel-3) and media-query font chart (panel-vw) redraw;
  // fixed-size panels with unchanged font/tokens stay untouched.
  await page.evaluate(() => window.perfReset());
  await page.setViewportSize({ width: 960, height: 900 });
  await expect
    .poll(() => page.evaluate(() => Object.fromEntries(window.perfCounts)))
    .toEqual({ 'panel-0': 1, 'panel-3': 1, 'panel-vw': 1 });

  // No-op theme assignment causes zero redraws.
  await page.evaluate(() => {
    window.perfReset();
    window.perfViews[2].theme = 'light';
  });
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  );
  expect(await page.evaluate(() => Object.fromEntries(window.perfCounts))).toEqual({});

  // OS color-scheme toggle redraws 'system' charts AND fixed-theme charts with @media host overrides.
  await page.evaluate(() => window.perfReset());
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect
    .poll(() => page.evaluate(() => Object.fromEntries(window.perfCounts)))
    .toEqual({ 'panel-0': 1, 'panel-1': 1, 'panel-media': 1 });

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

test('off-screen charts pause pixel paints while keeping aria-label fresh and flushing on export, print, or scroll', async ({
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
  }, seriesDoc(0));

  await expect
    .poll(() => page.evaluate(() => Object.keys(Object.fromEntries(window.perfCounts)).length))
    .toBe(4);

  const initialExport = await page.evaluate(() => {
    const getUrl = (idx: number) =>
      window.perfHosts[idx]
        .querySelector('.scopeview-view')!
        .shadowRoot!.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!
        .toDataURL();
    const getAria = (idx: number) =>
      window.perfHosts[idx]
        .querySelector('.scopeview-view')!
        .shadowRoot!.querySelector<HTMLElement>('.canvas')!
        .getAttribute('aria-label');
    return {
      url2: getUrl(2),
      url3: getUrl(3),
      aria2: getAria(2)
    };
  });

  // Push 5 updates while vpanel-2 and vpanel-3 are below the fold.
  const docs = Array.from({ length: 5 }, (_, k) =>
    seriesDoc(k + 1, (k + 1) * 100, `latency_${k + 1}`)
  );
  await page.evaluate(async (updates) => {
    window.perfReset();
    for (const doc of updates) {
      for (const view of window.perfViews) view.update(doc);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
  }, docs);

  await expect
    .poll(() => page.evaluate(() => Object.fromEntries(window.perfCounts)))
    .toEqual({ 'vpanel-0': 5, 'vpanel-1': 5 });

  // Off-screen chart still keeps its aria-label up to date for screen readers.
  const offscreenAria = await page.evaluate(() =>
    window.perfHosts[2]
      .querySelector('.scopeview-view')!
      .shadowRoot!.querySelector<HTMLElement>('.canvas')!
      .getAttribute('aria-label')
  );
  expect(offscreenAria).not.toBe(initialExport.aria2);
  expect(offscreenAria).toContain('latency_5');

  // Exporting an off-screen chart via toDataURL() flushes fresh pixels synchronously.
  const exportedUrl2 = await page.evaluate(() =>
    window.perfHosts[2]
      .querySelector('.scopeview-view')!
      .shadowRoot!.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!
      .toDataURL()
  );
  expect(exportedUrl2).not.toBe(initialExport.url2);
  expect(await page.evaluate(() => window.perfCounts.get('vpanel-2') ?? 0)).toBe(1);
  // vpanel-3 was not exported yet, so it still has 0 off-screen paints.
  expect(await page.evaluate(() => window.perfCounts.get('vpanel-3') ?? 0)).toBe(0);

  // Dispatching beforeprint flushes the remaining dirty off-screen chart (vpanel-3).
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  expect(await page.evaluate(() => window.perfCounts.get('vpanel-3') ?? 0)).toBe(1);
  const printedUrl3 = await page.evaluate(() =>
    window.perfHosts[3]
      .querySelector('.scopeview-view')!
      .shadowRoot!.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!
      .toDataURL()
  );
  expect(printedUrl3).not.toBe(initialExport.url3);

  // Push one more update while vpanel-2/3 are off-screen, then scroll them into view to catch up.
  await page.evaluate(
    async (doc) => {
      window.perfReset();
      for (const view of window.perfViews) view.update(doc);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    seriesDoc(6, 700)
  );
  await expect
    .poll(() => page.evaluate(() => Object.fromEntries(window.perfCounts)))
    .toEqual({ 'vpanel-0': 1, 'vpanel-1': 1 });

  await page.evaluate(() => {
    window.perfReset();
    window.perfHosts[2].scrollIntoView();
  });
  await expect
    .poll(() => page.evaluate(() => Object.fromEntries(window.perfCounts)))
    .toEqual({ 'vpanel-2': 1, 'vpanel-3': 1 });

  // Now push 3 more updates: scrolled-out vpanel-0 and vpanel-1 stay paused at 0 pixel paints.
  const moreDocs = Array.from({ length: 3 }, (_, k) => seriesDoc(k + 10));
  await page.evaluate(async (updates) => {
    window.perfReset();
    for (const doc of updates) {
      for (const view of window.perfViews) view.update(doc);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
  }, moreDocs);
  await expect
    .poll(() => page.evaluate(() => Object.fromEntries(window.perfCounts)))
    .toEqual({ 'vpanel-2': 3, 'vpanel-3': 3 });
});

test('disposing a chart with a pending refresh and throwing onError are isolated in the shared batch', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const entry = '/src/runtime/chart-runtime.ts';
    const { ChartRuntime } = await import(entry);
    const makeContainer = (id: string) => {
      const host = document.createElement('div');
      host.id = id;
      host.style.cssText = 'position:relative;width:300px;height:120px';
      const dec = document.createElement('div');
      document.body.append(host, dec);
      return { host, dec };
    };
    const sceneFor = (label: string) => ({
      width: 300,
      height: 120,
      ariaLabel: label,
      hitMode: 'item' as const,
      marks: [],
      yTicks: [],
      xTicks: [],
      interactions: [],
      interactionByKey: new Map()
    });

    const caughtWindowErrors: string[] = [];
    const onWinError = (e: ErrorEvent) => {
      caughtWindowErrors.push(e.message || String(e.error));
      e.preventDefault();
    };
    window.addEventListener('error', onWinError);

    const a = makeContainer('dispose-a');
    const b = makeContainer('throw-b');
    const c = makeContainer('survivor-c');

    let aRenders = 0;
    let cRenders = 0;
    const rtA = new ChartRuntime(a.host, a.dec, {
      layout: () => sceneFor('A'),
      onRender: () => {
        aRenders++;
      }
    });
    const rtB = new ChartRuntime(b.host, b.dec, {
      layout: () => {
        throw new Error('boom-layout');
      },
      onError: () => {
        throw new Error('boom-onError');
      }
    });
    const rtC = new ChartRuntime(c.host, c.dec, {
      layout: () => sceneFor('C'),
      onRender: () => {
        cRenders++;
      }
    });

    // Dispose rtA while its scheduled initial refresh is still queued in the shared rAF batch.
    rtA.dispose();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    window.removeEventListener('error', onWinError);
    rtB.dispose();
    rtC.dispose();
    return { aRenders, cRenders, caughtWindowErrors };
  });

  expect(result.aRenders).toBe(0);
  expect(result.cRenders).toBe(1);
  expect(result.caughtWindowErrors.some((msg) => msg.includes('boom-onError'))).toBe(true);
});

test('charts mount and update cleanly when IntersectionObserver is unavailable', async ({
  page
}) => {
  await page.addInitScript(() => {
    delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
  });
  await page.goto('/tests/browser/fixtures/blank.html');

  const result = await page.evaluate(
    async ({ d0, d1 }) => {
      const entry = '/src/chart.ts';
      const { createChart } = await import(entry);
      const host = document.createElement('div');
      host.id = 'no-io-host';
      host.style.cssText = 'width:400px;height:180px;--scope-chart-height:180px';
      document.body.append(host);
      const view = createChart(host, d0, { theme: 'light' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const before = host
        .querySelector('.scopeview-view')!
        .shadowRoot!.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!
        .toDataURL();
      view.update(d1);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const after = host
        .querySelector('.scopeview-view')!
        .shadowRoot!.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!
        .toDataURL();
      const hasIO = typeof IntersectionObserver !== 'undefined';
      view.dispose();
      return { hasIO, changed: before !== after };
    },
    { d0: seriesDoc(0, 0), d1: seriesDoc(5, 250) }
  );

  expect(result).toEqual({ hasIO: false, changed: true });
});

test('color cache tracks currentColor changes and normalizes CSS Color 4 rgb syntax', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const entry = '/src/renderers/canvas/renderer.ts';
    const { CanvasRenderer } = await import(entry);
    const host = document.createElement('div');
    host.style.cssText =
      'position:relative;width:120px;height:60px;color:rgb(255, 0, 0);--c4:rgb(0% 100% 0% / 100%)';
    const dec = document.createElement('div');
    document.body.append(host, dec);
    const renderer = new CanvasRenderer(host, dec, () => {});
    const scene = {
      width: 120,
      height: 60,
      ariaLabel: 'color test',
      hitMode: 'item' as const,
      marks: [
        { kind: 'rect' as const, x: 0, y: 0, width: 60, height: 60, fill: 'currentColor' },
        {
          kind: 'rect' as const,
          x: 60,
          y: 0,
          width: 60,
          height: 60,
          fill: 'var(--c4)'
        },
        {
          kind: 'text' as const,
          x: 90,
          y: 30,
          text: 'X',
          fill: '#000000',
          contrastAgainst: 'var(--c4)'
        }
      ],
      yTicks: [],
      xTicks: [],
      interactions: [],
      interactionByKey: new Map()
    };
    renderer.render(scene);
    const canvas = host.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!;
    const ctx = canvas.getContext('2d')!;
    const sampleLeft = () => [...ctx.getImageData(10, 10, 1, 1).data];
    const sampleRight = () => [...ctx.getImageData(Math.round(canvas.width * 0.75), 10, 1, 1).data];
    const leftBefore = sampleLeft();
    const rightBefore = sampleRight();

    // Mutate currentColor on host and confirm hasColorChange() and re-render pick it up.
    host.style.color = 'rgb(0, 0, 255)';
    const detected = renderer.hasColorChange();
    renderer.render(scene);
    const leftAfter = sampleLeft();
    renderer.dispose();
    return { leftBefore, leftAfter, rightBefore, detected };
  });

  expect(result.detected).toBe(true);
  expect(result.leftBefore[0]).toBeGreaterThan(200);
  expect(result.leftBefore[2]).toBeLessThan(30);
  expect(result.leftAfter[2]).toBeGreaterThan(200);
  expect(result.leftAfter[0]).toBeLessThan(30);
  expect(result.rightBefore[1]).toBeGreaterThan(200);
});
