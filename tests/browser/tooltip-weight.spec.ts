import { expect, test } from '@playwright/test';
import type { ScopeChartElement } from '../../src/element.js';

test('unifies tooltip styling, dark shadow, two-weight KPI typography, and Pinned badge across views', async ({
  page
}) => {
  await page.goto('/tests/browser/fixtures/blank.html');
  await page.evaluate(async () => {
    const [headlessEntry, scalarEntry, registerEntry] = [
      '/src/headless.ts',
      '/src/scalar.ts',
      '/src/register.ts'
    ];
    const [{ createChart, createTrace }, { createScalar }] = await Promise.all([
      import(headlessEntry),
      import(scalarEntry),
      import(registerEntry)
    ]);

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:grid;gap:16px;width:640px';
    wrap.innerHTML = `
      <div id="trace-light" style="height:140px"></div>
      <div id="trace-dark" style="height:140px"></div>
      <div id="donut-headless" style="height:200px"></div>
      <div id="scalar-kpi"></div>
      <scope-chart id="comp-kpi" style="--scope-chart-height:140px"></scope-chart>
      <scope-chart id="comp-pinned" style="--scope-chart-height:200px"></scope-chart>
    `;
    document.body.append(wrap);

    const traceDoc = {
      version: 1,
      kind: 'trace',
      spans: [
        {
          id: 'root',
          name: 'POST /v1/query',
          service: 'api-gateway',
          startTimeNs: '1000000000',
          endTimeNs: '1040000000',
          status: 'error'
        }
      ]
    };
    createTrace(document.getElementById('trace-light')!, traceDoc, { theme: 'light' });
    createTrace(document.getElementById('trace-dark')!, traceDoc, { theme: 'dark' });

    createChart(
      document.getElementById('donut-headless')!,
      {
        version: 1,
        data: {
          fields: [
            { name: 'level', data_type: 'string' },
            { name: 'count', data_type: 'number' }
          ],
          rows: [
            ['info', '428'],
            ['error', '30']
          ]
        },
        spec: { visualization: 'pie', encoding: { category: 'level', value: 'count' } },
        options: { labels: 'auto' }
      },
      { theme: 'light' }
    );

    createScalar(
      document.getElementById('scalar-kpi')!,
      [
        {
          label: 'Latency',
          value: '142',
          display: { divisor: '1', unit: 'ms' },
          delta: { value: '-0.1', format: 'percent', polarity: 'lower-is-better' }
        }
      ],
      { theme: 'light' }
    );

    const compKpi = document.getElementById('comp-kpi') as ScopeChartElement;
    compKpi.document = {
      version: 1,
      data: {
        fields: [{ name: 'Latency', data_type: 'number' }],
        rows: [['142']]
      },
      spec: { visualization: 'big-number', encoding: { values: ['Latency'] } }
    };

    const compPinned = document.getElementById('comp-pinned') as ScopeChartElement;
    compPinned.document = {
      version: 1,
      data: {
        fields: [
          { name: 'service', data_type: 'string' },
          { name: 'count', data_type: 'number' }
        ],
        rows: [
          ['api', '120'],
          ['worker', '80']
        ]
      },
      spec: { visualization: 'bar', encoding: { x: 'service', y: ['count'] } }
    };
    compPinned.viewState = {
      version: 1,
      kind: 'metric',
      pinnedKey: 'category:api',
      hiddenSeries: []
    };
  });

  await expect(page.locator('#comp-kpi')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#comp-pinned')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#comp-pinned .tooltip-badge')).toHaveText('Pinned');

  const metrics = await page.evaluate(async () => {
    const scalarRoot = document.querySelector('#scalar-kpi .scopeview-scalar')!.shadowRoot!;
    const scalarNum = scalarRoot.querySelector('.value-number')!;
    const scalarLbl = scalarRoot.querySelector('.value-label')!;
    const scalarDelta = scalarRoot.querySelector('.value-delta-value')!;
    const compKpi = document.getElementById('comp-kpi') as ScopeChartElement;
    const compPinned = document.getElementById('comp-pinned') as ScopeChartElement;
    const compNum = compKpi.shadowRoot!.querySelector('.metric-value')!;
    const compLbl = compKpi.shadowRoot!.querySelector('.metric-label')!;
    const donutCenterStrong = document
      .querySelector('#donut-headless .scopeview-view')!
      .shadowRoot!.querySelector('.center strong')!;
    const donutCenterSpan = document
      .querySelector('#donut-headless .scopeview-view')!
      .shadowRoot!.querySelector('.center span')!;
    const pinnedBadgeBeforeLock =
      compPinned.shadowRoot!.querySelector('.tooltip-badge')?.textContent ?? null;
    compPinned.tooltipLocked = true;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const pinnedBadgeWhenLocked =
      compPinned.shadowRoot!.querySelector('.tooltip-badge')?.textContent ?? null;

    return {
      scalarNumWeight: getComputedStyle(scalarNum).fontWeight,
      compNumWeight: getComputedStyle(compNum).fontWeight,
      scalarLblSize: getComputedStyle(scalarLbl).fontSize,
      compLblSize: getComputedStyle(compLbl).fontSize,
      scalarDeltaWeight: getComputedStyle(scalarDelta).fontWeight,
      donutCenterWeight: getComputedStyle(donutCenterStrong).fontWeight,
      donutCenterLabelSize: getComputedStyle(donutCenterSpan).fontSize,
      pinnedBadgeBeforeLock,
      pinnedBadgeWhenLocked
    };
  });

  expect(metrics.scalarNumWeight).toBe('600');
  expect(metrics.compNumWeight).toBe('600');
  expect(metrics.scalarLblSize).toBe(metrics.compLblSize);
  expect(metrics.scalarDeltaWeight).toBe('600');
  expect(metrics.donutCenterWeight).toBe('600');
  expect(metrics.donutCenterLabelSize).toBe('12px');
  expect(metrics.pinnedBadgeBeforeLock).toBe('Pinned');
  expect(metrics.pinnedBadgeWhenLocked).toBe('Pinned');

  // Keyboard-inspect both light and dark headless traces to verify shared tooltip.css parity & light-dark shadow.
  await page.locator('#trace-light .canvas').press('Home');
  await page.locator('#trace-dark .canvas').press('Home');

  const tooltipStyles = await page.evaluate(() => {
    const read = (selector: string) => {
      const tip = document
        .querySelector(`${selector} .scopeview-view`)!
        .shadowRoot!.querySelector('.tooltip')!;
      const numVal = tip.querySelector('.tooltip-row[data-format="number"] .tooltip-value')!;
      const ctx = tip.querySelector('.tooltip-context')!;
      const dangerLabel = tip.querySelector('.tooltip-row[data-tone="danger"] .tooltip-label')!;
      return {
        numWeight: getComputedStyle(numVal).fontWeight,
        ctxFont: getComputedStyle(ctx).fontFamily,
        dangerDotBg: getComputedStyle(dangerLabel, '::before').backgroundColor,
        dangerDotWidth: getComputedStyle(dangerLabel, '::before').width,
        shadow: getComputedStyle(tip).boxShadow
      };
    };
    return { light: read('#trace-light'), dark: read('#trace-dark') };
  });

  expect(tooltipStyles.light.numWeight).toBe('600');
  expect(tooltipStyles.dark.numWeight).toBe('600');
  expect(tooltipStyles.light.ctxFont).toMatch(/mono|consolas/i);
  expect(tooltipStyles.light.dangerDotWidth).toBe('4px');
  expect(tooltipStyles.light.dangerDotBg).not.toBe('rgba(0, 0, 0, 0)');
  expect(tooltipStyles.dark.shadow).not.toBe(tooltipStyles.light.shadow);
});

test('keeps pinned and hovered tooltips inside chart container and suppresses overlapping x-axis ticks behind active pill', async ({
  page
}) => {
  await page.setViewportSize({ width: 1360, height: 760 });
  await page.goto('/tests/browser/fixtures/blank.html');
  await page.evaluate(async () => {
    const registerEntry = '/src/register.ts';
    await import(registerEntry);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:24px';
    grid.innerHTML = `
      <div id="left-card" style="height:280px;background:#fff;border:1px solid #ddd"></div>
      <div id="right-card" style="background:#fff;border:1px solid #ddd;padding:12px">
        <scope-chart id="bar-right" style="--scope-chart-height:200px"></scope-chart>
      </div>
    `;
    document.body.append(grid);

    const chart = document.getElementById('bar-right') as ScopeChartElement;
    chart.configure({ toolbar: false });
    chart.document = {
      version: 1,
      data: {
        fields: [
          { name: 'ts', data_type: 'timestamp' },
          { name: 'api', data_type: 'number' },
          { name: 'ingest', data_type: 'number' }
        ],
        rows: [
          ['2026-09-15T14:00:00Z', '128', '84'],
          ['2026-09-15T14:05:00Z', '142', '96'],
          ['2026-09-15T14:10:00Z', '134', '88'],
          ['2026-09-15T14:15:00Z', '156', '104']
        ]
      },
      spec: {
        visualization: 'bar',
        encoding: { x: 'ts', y: ['api', 'ingest'] }
      },
      options: {
        values: [
          { field: 'api', divisor: '1', unit: 'ms', decimals: 2 },
          { field: 'ingest', divisor: '1', unit: 'ms', decimals: 2 }
        ]
      }
    };
    chart.viewState = {
      version: 1,
      kind: 'metric',
      pinnedKey: `time:${Date.parse('2026-09-15T14:00:00Z')}`,
      hiddenSeries: []
    };
  });

  const chart = page.locator('#bar-right');
  await expect(chart).toHaveAttribute('data-state', 'ready');
  await expect(chart.locator('.tooltip-badge')).toHaveText('Pinned');

  const hostBox = (await chart.boundingBox())!;
  const pinnedBox = (await chart.locator('.tooltip').boundingBox())!;
  // Strictly inside its own <scope-chart> host (never spilling left into #left-card or over y-axis).
  expect(pinnedBox.x).toBeGreaterThanOrEqual(hostBox.x + 36);
  expect(pinnedBox.x + pinnedBox.width).toBeLessThanOrEqual(hostBox.x + hostBox.width);
  expect(pinnedBox.y).toBeGreaterThanOrEqual(hostBox.y);
  expect(pinnedBox.y + pinnedBox.height).toBeLessThanOrEqual(hostBox.y + hostBox.height);

  // Verify zero stray underlying x-axis tick pixels poke out past the active "22:00" pill on canvas.
  const tickOverlapCheck = await chart.evaluate((node) => {
    const el = node as ScopeChartElement;
    const canvas = el.shadowRoot!.querySelector<HTMLCanvasElement>('canvas[data-layer=marks]')!;
    const ctx = canvas.getContext('2d')!;
    const rect = canvas.getBoundingClientRect();
    const dpr = canvas.width / rect.width;
    const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height);

    // Find the dark pill bar in the x-axis strip (bottom 36..12px above canvas bottom).
    const stripTop = Math.floor((rect.height - 46) * dpr);
    const stripBottom = Math.floor((rect.height - 20) * dpr);
    let pillLeft = Infinity;
    let pillRight = -1;
    let pillTop = Infinity;
    let pillBottom = -1;
    for (let y = stripTop; y < stripBottom; y++) {
      let runStart = -1;
      for (let x = 0; x < Math.floor(width * 0.4); x++) {
        const i = (y * width + x) * 4;
        const isDark = data[i + 3] > 200 && data[i] < 40 && data[i + 1] < 40 && data[i + 2] < 40;
        if (isDark) {
          if (runStart === -1) runStart = x;
        } else {
          if (runStart !== -1 && x - runStart >= Math.floor(20 * dpr)) {
            pillLeft = Math.min(pillLeft, runStart);
            pillRight = Math.max(pillRight, x - 1);
            pillTop = Math.min(pillTop, y);
            pillBottom = Math.max(pillBottom, y);
          }
          runStart = -1;
        }
      }
    }

    // Check 12 CSS px immediately right of the pill at the tick baseline band for stray tick ink.
    let strayRightInk = 0;
    const checkLeft = pillRight + Math.ceil(1 * dpr);
    const checkRight = Math.min(width, pillRight + Math.floor(14 * dpr));
    for (let y = pillTop + Math.floor(3 * dpr); y <= pillBottom - Math.floor(3 * dpr); y++) {
      for (let x = checkLeft; x < checkRight; x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] > 20) strayRightInk++;
      }
    }

    // Confirm another non-overlapping tick further right (30%..70% width) IS still painted.
    let otherTickInk = 0;
    for (let y = pillTop + Math.floor(3 * dpr); y <= pillBottom - Math.floor(3 * dpr); y++) {
      for (let x = Math.floor(width * 0.3); x < Math.floor(width * 0.7); x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] > 20) otherTickInk++;
      }
    }

    return {
      foundPill: pillRight > pillLeft,
      strayRightInk,
      otherTickInk
    };
  });

  expect(tickOverlapCheck.foundPill).toBe(true);
  expect(tickOverlapCheck.strayRightInk).toBe(0);
  expect(tickOverlapCheck.otherTickInk).toBeGreaterThan(20);

  // Also test hovering the leftmost bar keeps tooltip strictly inside the chart host.
  await chart.evaluate((node) => {
    const el = node as ScopeChartElement;
    el.viewState = { version: 1, kind: 'metric', pinnedKey: null, hiddenSeries: [] };
  });
  await expect(chart.locator('.tooltip')).toBeHidden();
  await page.mouse.move(hostBox.x + 64, hostBox.y + 100);
  await expect(chart.locator('.tooltip')).toBeVisible();
  const hoverLeftBox = (await chart.locator('.tooltip').boundingBox())!;
  expect(hoverLeftBox.x).toBeGreaterThanOrEqual(hostBox.x + 36);
  expect(hoverLeftBox.x + hoverLeftBox.width).toBeLessThanOrEqual(hostBox.x + hostBox.width);

  // Pinning the rightmost bar (22:15) flips cleanly to the left inside the chart host.
  await chart.evaluate((node) => {
    const el = node as ScopeChartElement;
    el.viewState = {
      version: 1,
      kind: 'metric',
      pinnedKey: `time:${Date.parse('2026-09-15T14:15:00Z')}`,
      hiddenSeries: []
    };
  });
  await expect(chart.locator('.tooltip-badge')).toHaveText('Pinned');
  const pinnedRightBox = (await chart.locator('.tooltip').boundingBox())!;
  expect(pinnedRightBox.x).toBeGreaterThanOrEqual(hostBox.x);
  expect(pinnedRightBox.x + pinnedRightBox.width).toBeLessThanOrEqual(hostBox.x + hostBox.width);
});
