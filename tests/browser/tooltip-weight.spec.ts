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
