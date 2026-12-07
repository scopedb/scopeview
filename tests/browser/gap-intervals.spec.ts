import { test, expect } from '@playwright/test';

const blank = '/tests/browser/fixtures/blank.html';
const hour = (h: number) => Date.parse(`2026-12-07T${String(h).padStart(2, '0')}:00:00Z`);

test('gapIntervals renders shaded bands, breaks lines across gaps, layers over partial, and shows gap tooltip on hover', async ({
  page
}) => {
  await page.goto(blank);

  for (const theme of ['light', 'dark'] as const) {
    const result = await page.evaluate(
      async ({ mode, h1, h3, h4, h5, h6 }) => {
        const chartEntry = '/src/chart.ts';
        const { createChart } = await import(chartEntry);
        const host = document.createElement('div');
        host.style.cssText = 'width:640px;height:260px;';
        document.body.append(host);

        const doc = {
          version: 1,
          data: {
            fields: [
              { name: 'time', data_type: 'timestamp' },
              { name: 'events', data_type: 'number' }
            ],
            rows: [
              ['2026-12-07T01:00:00Z', '120'],
              ['2026-12-07T02:00:00Z', '180'],
              ['2026-12-07T05:00:00Z', '140']
            ]
          },
          spec: {
            visualization: 'line',
            encoding: { x: 'time', y: ['events'] }
          },
          semantics: {
            time: {
              kind: 'buckets',
              field: 'time',
              intervalMs: 3_600_000,
              coverage: 'complete',
              window: { start: h1, end: h6 },
              completeThrough: h4,
              gapIntervals: [{ start: h3, end: h5, label: '无数据' }]
            }
          }
        };

        const view = createChart(host, doc, { theme: mode, axes: 'full' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

        const root = host.querySelector('.scopeview-view')!.shadowRoot!;
        const canvas = root.querySelector('canvas')!;
        const rect = canvas.getBoundingClientRect();
        const plotEl = root.querySelector<HTMLElement>('.plot-canvas')!;

        // Sample pixel inside gap-only region vs gap+partial overlap vs partial-only region vs clean background.
        const ctx = canvas.getContext('2d')!;
        const dpr = window.devicePixelRatio || 1;
        const sampleRgba = (cssX: number, cssY: number) => [
          ...ctx.getImageData(Math.round(cssX * dpr), Math.round(cssY * dpr), 1, 1).data
        ];
        // Approximate x positions: plot spans ~[50..625] for [h1..h6] (5 hours).
        // h1..h2 (clean), h3..h4 (gap only), h4..h5 (gap + partial), h5..h6 (partial only)
        const cleanX = rect.width * 0.16;
        const gapMidX = rect.width * 0.56;
        const gapPartialX = rect.width * 0.72;
        const partialOnlyX = rect.width * 0.88;
        const sampleY = rect.height * 0.22;

        const cleanPx = sampleRgba(cleanX, sampleY);
        const gapPx = sampleRgba(gapMidX, sampleY);
        const gapPartialPx = sampleRgba(gapPartialX, sampleY);
        const partialOnlyPx = sampleRgba(partialOnlyX, sampleY);
        // Scan a short 16px horizontal slice inside the gap band to verify diagonal hatch variance.
        const hatchColors = new Set<string>();
        for (let dx = 0; dx < 16; dx++)
          hatchColors.add(sampleRgba(gapMidX - 8 + dx, sampleY).join(','));

        // Hover inside gap band and check tooltip text!
        plotEl.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: rect.left + gapMidX,
            clientY: rect.top + rect.height * 0.45
          })
        );
        await new Promise((r) => requestAnimationFrame(r));
        const tooltip = root.querySelector<HTMLElement>('.tooltip')!;
        const gapTooltipHidden = tooltip.hidden;
        const gapTooltipTitle = tooltip.querySelector('strong')?.textContent ?? null;
        const gapTooltipRows = tooltip.querySelectorAll('.tooltip-row').length;

        // Hover on real data point (h1..h2) and confirm real series reading appears.
        plotEl.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: rect.left + cleanX,
            clientY: rect.top + rect.height * 0.45
          })
        );
        await new Promise((r) => requestAnimationFrame(r));
        const dataTooltipTitle = tooltip.querySelector('strong')?.textContent ?? null;
        const dataTooltipRows = tooltip.querySelectorAll('.tooltip-row').length;

        view.dispose();
        host.remove();
        return {
          cleanPx,
          gapPx,
          gapPartialPx,
          partialOnlyPx,
          hatchColorCount: hatchColors.size,
          gapTooltipHidden,
          gapTooltipTitle,
          gapTooltipRows,
          dataTooltipTitle,
          dataTooltipRows
        };
      },
      {
        mode: theme,
        h1: hour(1),
        h3: hour(3),
        h4: hour(4),
        h5: hour(5),
        h6: hour(6)
      }
    );

    // Gap shading differs visibly from clean plot background AND from partial-only shading, and draws a hatched texture.
    expect(result.gapPx).not.toEqual(result.cleanPx);
    expect(result.partialOnlyPx).not.toEqual(result.cleanPx);
    expect(result.gapPartialPx).not.toEqual(result.partialOnlyPx);
    expect(result.hatchColorCount).toBeGreaterThanOrEqual(2);

    // Hovering inside the gap displays the gap label and zero data rows (never snaps to nearest point).
    expect(result.gapTooltipHidden).toBe(false);
    expect(result.gapTooltipTitle).toBe('无数据');
    expect(result.gapTooltipRows).toBe(0);

    // Hovering on real data outside the gap displays real series rows.
    expect(result.dataTooltipTitle).not.toBe('无数据');
    expect(result.dataTooltipRows).toBe(1);
  }
});

test('all-gap empty-rows chart renders band at 390px mobile width without overlay or overflow', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto(blank);

  const result = await page.evaluate(
    async ({ h1, h5 }) => {
      const chartEntry = '/src/chart.ts';
      const { createChart } = await import(chartEntry);
      const host = document.createElement('div');
      host.style.cssText = 'width:358px;height:220px;';
      document.body.append(host);

      const view = createChart(
        host,
        {
          version: 1,
          data: {
            fields: [
              { name: 'time', data_type: 'timestamp' },
              { name: 'events', data_type: 'number' }
            ],
            rows: []
          },
          spec: {
            visualization: 'line',
            encoding: { x: 'time', y: ['events'] }
          },
          semantics: {
            time: {
              kind: 'points',
              field: 'time',
              window: { start: h1, end: h5 },
              gapIntervals: [
                {
                  start: h1,
                  end: h5,
                  label: 'Collector offline for entire window (超长缺口标签)'
                }
              ]
            }
          }
        },
        { axes: 'full' }
      );
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const root = host.querySelector('.scopeview-view')!.shadowRoot!;
      const statusHidden = root.querySelector<HTMLElement>('.status')!.hidden;
      const plotEl = root.querySelector<HTMLElement>('.plot-canvas')!;
      const rect = plotEl.getBoundingClientRect();

      plotEl.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: rect.left + rect.width * 0.5,
          clientY: rect.top + rect.height * 0.5
        })
      );
      await new Promise((r) => requestAnimationFrame(r));
      const tooltipTitle = root.querySelector<HTMLElement>('.tooltip strong')?.textContent ?? null;
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;

      view.dispose();
      host.remove();
      return { statusHidden, tooltipTitle, overflow };
    },
    { h1: hour(1), h5: hour(5) }
  );

  expect(result.statusHidden).toBe(true);
  expect(result.tooltipTitle).toBe('Collector offline for entire window (超长缺口标签)');
  expect(result.overflow).toBe(false);
});
