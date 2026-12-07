import { test, expect } from '@playwright/test';

const blank = '/tests/browser/fixtures/blank.html';

test('annotations render vertical lines and point markers with hover tooltips in light and dark themes', async ({
  page
}) => {
  await page.goto(blank);

  for (const theme of ['light', 'dark'] as const) {
    const result = await page.evaluate(async (mode) => {
      const chartEntry = '/src/chart.ts';
      const coreEntry = '/src/index.ts';
      const { createChart } = await import(chartEntry);
      const { compileChart, layoutChart } = await import(coreEntry);
      const host = document.createElement('div');
      host.style.cssText = 'width:640px;height:260px;';
      document.body.append(host);

      const doc = {
        version: 1 as const,
        data: {
          fields: [
            { name: 'time', data_type: 'timestamp' as const },
            { name: 'latency', data_type: 'number' as const }
          ],
          rows: [
            ['2026-12-07T00:00:00Z', '40'],
            ['2026-12-07T00:05:00Z', '55'],
            ['2026-12-07T00:10:00Z', '120'],
            ['2026-12-07T00:15:00Z', '65'],
            ['2026-12-07T00:20:00Z', '48']
          ]
        },
        spec: { visualization: 'line' as const, encoding: { x: 'time', y: ['latency'] } },
        options: {
          annotations: [
            {
              time: '2026-12-07T00:05:00Z',
              kind: 'line' as const,
              label: 'Deploy v2.1',
              description: 'Canary promoted to 100%'
            },
            {
              time: '2026-12-07T00:10:00Z',
              kind: 'point' as const,
              value: '120',
              label: 'BKB / Peak',
              description: 'GC pause spike',
              color: 'var(--color-chart-semantic-error-line)'
            }
          ]
        }
      };

      const view = createChart(host, doc, { theme: mode, axes: 'full' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const root = host.querySelector('.scopeview-view')!.shadowRoot!;
      const plot = root.querySelector<HTMLElement>('.plot-canvas')!;
      const canvas = root.querySelector('canvas')!;
      const rect = plot.getBoundingClientRect();
      const ctx = canvas.getContext('2d')!;
      const scene = layoutChart(
        compileChart(doc),
        new Set(),
        rect.width,
        rect.height,
        (text: string) => ctx.measureText(text).width,
        'full'
      );
      const [lineAnn, pointAnn] = scene.annotations!;

      plot.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: rect.left + lineAnn.x,
          clientY: rect.top + scene.rect!.y + 10
        })
      );
      await new Promise((r) => requestAnimationFrame(r));
      const tooltip = root.querySelector<HTMLElement>('.tooltip')!;
      const lineTitle = tooltip.querySelector('strong')?.textContent ?? null;
      const lineNote = tooltip.querySelector('.tooltip-value')?.textContent ?? null;

      plot.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: rect.left + pointAnn.x,
          clientY: rect.top + pointAnn.y
        })
      );
      await new Promise((r) => requestAnimationFrame(r));
      const pointTitle = tooltip.querySelector('strong')?.textContent ?? null;
      const pointNote = tooltip.querySelector('.tooltip-value')?.textContent ?? null;

      // Keyboard navigation reaches annotations and exposes their title and note.
      const canvasHost = root.querySelector<HTMLElement>('.canvas')!;
      canvasHost.focus();
      const keyboardTitles: string[] = [];
      canvasHost.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      for (let step = 0; step < 8; step++) {
        const title = tooltip.querySelector('strong')?.textContent;
        if (title) keyboardTitles.push(title);
        canvasHost.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
      }

      // Verify default annotation color resolves to a neutral (low-chroma) ink, not warning gold/amber.
      const probe = document.createElement('div');
      probe.style.color = 'var(--color-chart-annotation)';
      root.append(probe);
      const rawColor = getComputedStyle(probe).color;
      probe.remove();
      const swatch = document.createElement('canvas');
      swatch.width = 1;
      swatch.height = 1;
      const sctx = swatch.getContext('2d')!;
      sctx.fillStyle = rawColor;
      sctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = sctx.getImageData(0, 0, 1, 1).data;

      view.dispose();
      host.remove();
      return {
        lineTitle,
        lineNote,
        pointTitle,
        pointNote,
        keyboardTitles,
        defaultAnnRgb: [r, g, b]
      };
    }, theme);

    expect(result.lineTitle).toBe('Deploy v2.1');
    expect(result.lineNote).toBe('Canary promoted to 100%');
    expect(result.pointTitle).toBe('BKB / Peak');
    expect(result.pointNote).toBe('GC pause spike');
    expect(result.keyboardTitles).toContain('Deploy v2.1');
    expect(result.keyboardTitles).toContain('BKB / Peak');
    expect(
      Math.max(...result.defaultAnnRgb) - Math.min(...result.defaultAnnRgb)
    ).toBeLessThanOrEqual(16);
  }
});

test('10,000 points + 200 annotations renders smoothly with cached static base and fast hover frames', async ({
  page
}) => {
  await page.goto(blank);
  const perf = await page.evaluate(async () => {
    const chartEntry = '/src/chart.ts';
    const { createChart } = await import(chartEntry);
    const host = document.createElement('div');
    host.style.cssText = 'width:960px;height:300px;';
    document.body.append(host);

    const start = Date.parse('2026-12-07T00:00:00Z');
    const rows = Array.from({ length: 10_000 }, (_, i) => [
      new Date(start + i * 1000).toISOString(),
      String(Math.round(500 + Math.sin(i / 60) * 200))
    ]);
    const annotations = Array.from({ length: 200 }, (_, i) => ({
      time: start + (i + 1) * 49_000,
      kind: i % 2 === 0 ? ('line' as const) : ('point' as const),
      value: String(500 + ((i % 5) - 2) * 80),
      label: `Event ${i + 1}`,
      description: `Annotation detail #${i + 1}`
    }));

    const t0 = performance.now();
    const view = createChart(
      host,
      {
        version: 1,
        data: {
          fields: [
            { name: 'time', data_type: 'timestamp' },
            { name: 'qps', data_type: 'number' }
          ],
          rows
        },
        spec: { visualization: 'line', encoding: { x: 'time', y: ['qps'] } },
        options: { annotations }
      },
      { axes: 'full' }
    );
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const mountMs = performance.now() - t0;

    const root = host.querySelector('.scopeview-view')!.shadowRoot!;
    const plot = root.querySelector<HTMLElement>('.plot-canvas')!;
    const rect = plot.getBoundingClientRect();

    // Measure 20 pointer-move hover frames across the 10k-point + 50-annotation chart.
    const hoverTimes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const f0 = performance.now();
      plot.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: rect.left + 80 + i * 40,
          clientY: rect.top + 120
        })
      );
      await new Promise((r) => requestAnimationFrame(r));
      hoverTimes.push(performance.now() - f0);
    }
    hoverTimes.sort((a, b) => a - b);
    const medianHoverMs = hoverTimes[Math.floor(hoverTimes.length / 2)];
    const maxHoverMs = hoverTimes.at(-1)!;

    view.dispose();
    host.remove();
    return {
      mountMs: Number(mountMs.toFixed(1)),
      medianHoverMs: Number(medianHoverMs.toFixed(1)),
      maxHoverMs: Number(maxHoverMs.toFixed(1))
    };
  });

  console.log('10k points + 200 annotations Chromium perf:', perf);
  expect(perf.mountMs).toBeLessThan(600);
  expect(perf.medianHoverMs).toBeLessThan(50);
});
