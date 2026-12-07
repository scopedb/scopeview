import { test, expect } from '@playwright/test';

const blank = '/tests/browser/fixtures/blank.html';

const dotaMatrix = {
  version: 1,
  title: 'Dota 2 Hero Winrate by Bracket',
  data: {
    fields: [
      { name: 'bracket', data_type: 'string' },
      { name: 'hero', data_type: 'string' },
      { name: 'winrate', data_type: 'number' },
      { name: 'matches', data_type: 'number' }
    ],
    rows: [
      ['Herald', 'Abaddon', '56.4', '420'],
      ['Archon', 'Abaddon', '53.1', '310'],
      ['Immortal', 'Abaddon', '57.2', '12'],
      ['Herald', 'Invoker', '45.2', '380'],
      ['Archon', 'Invoker', '50.0', '290'],
      ['Immortal', 'Invoker', '54.4', '210'],
      ['Herald', 'Meepo', '0', '48'],
      ['Archon', 'Meepo', null, '0']
      // ('Immortal', 'Meepo') absent -> missing cell
    ]
  },
  spec: {
    visualization: 'heatmap',
    encoding: {
      x: 'bracket',
      y: 'hero',
      value: 'winrate',
      sampleSize: 'matches'
    }
  },
  options: {
    colorScale: 'diverging',
    midpoint: 50,
    lowSampleThreshold: 30,
    labels: 'auto',
    values: [{ field: 'winrate', divisor: '1', unit: '%', decimals: 1 }]
  }
};

test('heatmap renders diverging & sequential matrices in Light & Dark themes with tooltips, hatching, and missing vs zero distinction', async ({
  page
}) => {
  await page.goto(blank);

  const result = await page.evaluate(async (doc) => {
    const heatmapEntry = '/src/chart-heatmap.ts';
    const reportEntry = '/src/report.ts';
    const registerEntry = '/src/register.ts';
    const { createChart } = await import(heatmapEntry);
    const { createReport } = await import(reportEntry);
    await import(registerEntry);

    // 1. Headless /chart/heatmap entry in Light mode
    const host = document.createElement('div');
    host.style.cssText = 'width:680px;height:300px;';
    document.body.append(host);
    const view = createChart(host, doc, { theme: 'light' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const root = host.querySelector('.scopeview-view')!.shadowRoot!;
    const canvas = root.querySelector<HTMLCanvasElement>('canvas[data-layer="marks"]')!;
    const canvasWrap = root.querySelector<HTMLElement>('.canvas')!;
    const tooltip = root.querySelector<HTMLElement>('.tooltip')!;

    const sampleRegion = (cx: number, cy: number, half = 12) => {
      const ctx = canvas.getContext('2d')!;
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      const sx = Math.max(0, Math.round((cx - half) * scale));
      const sy = Math.max(0, Math.round((cy - half) * scale));
      const sw = Math.min(canvas.width - sx, Math.round(half * 2 * scale));
      const sh = Math.min(canvas.height - sy, Math.round(half * 2 * scale));
      const data = ctx.getImageData(sx, sy, sw, sh).data;
      let rSum = 0,
        gSum = 0,
        bSum = 0,
        alphaCount = 0;
      const distinct = new Set<string>();
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 10) {
          alphaCount++;
          rSum += data[i];
          gSum += data[i + 1];
          bSum += data[i + 2];
          distinct.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
        }
      }
      return {
        alphaCount,
        distinctColors: distinct.size,
        avg: alphaCount
          ? [
              Math.round(rSum / alphaCount),
              Math.round(gSum / alphaCount),
              Math.round(bSum / alphaCount)
            ]
          : [0, 0, 0]
      };
    };

    // Keyboard step through every cell to collect tooltips and anchors
    const readings: { title: string; text: string; hasWarningTone: boolean }[] = [];
    canvasWrap.focus();
    canvasWrap.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    for (let i = 0; i < 9; i++) {
      readings.push({
        title: tooltip.querySelector('.tooltip-heading strong')?.textContent ?? '',
        text: tooltip.innerText,
        hasWarningTone: !!tooltip.querySelector('[data-tone="warning"]')
      });
      if (i < 8)
        canvasWrap.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
    }
    canvasWrap.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const hiddenAfterEscape = tooltip.hidden;

    // Sample Light theme pixels across high winrate (col 0 row 0), low-sample hatched (col 2 row 0),
    // zero cell (col 0 row 2), explicit NULL (col 1 row 2), and absent cell (col 2 row 2).
    const lightPixels = {
      high: sampleRegion(210, 82),
      hatched: sampleRegion(570, 82),
      zero: sampleRegion(210, 215),
      missing: sampleRegion(570, 215)
    };

    // Switch to Dark theme and verify re-render changes cell colors cleanly!
    view.theme = 'dark';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const darkPixels = {
      high: sampleRegion(210, 82),
      hatched: sampleRegion(570, 82),
      zero: sampleRegion(210, 215),
      missing: sampleRegion(570, 215)
    };

    // 2. Lazy /report loader mounts sequential heatmap cleanly
    const reportHost = document.createElement('div');
    reportHost.style.cssText = 'width:520px;height:240px;';
    document.body.append(reportHost);
    const seqDoc = {
      version: 1,
      data: {
        fields: [
          { name: 'region', data_type: 'string' },
          { name: 'service', data_type: 'string' },
          { name: 'p99', data_type: 'number' }
        ],
        rows: [
          ['us-east', 'api', '12.4'],
          ['eu-west', 'api', '38.7'],
          ['us-east', 'db', '84.2'],
          ['eu-west', 'db', '142.0']
        ]
      },
      spec: { visualization: 'heatmap', encoding: { x: 'region', y: 'service', value: 'p99' } },
      options: {
        colorScale: 'sequential',
        labels: 'auto',
        values: [{ field: 'p99', divisor: '1', unit: 'ms', decimals: 1 }]
      }
    };
    const reportView = await createReport(reportHost, seqDoc, { theme: 'light' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const reportReady = reportHost.querySelector('.scopeview-view')?.getAttribute('data-state');

    // 3. Web Component <scope-chart> mounts heatmap and hides categorical toggle legend
    const el = document.createElement('scope-chart') as HTMLElement & { document: unknown };
    el.style.cssText = 'display:block;width:640px;';
    document.body.append(el);
    el.document = doc;
    await new Promise((r) => setTimeout(r, 150));
    const elState = el.getAttribute('data-state');
    const elLegendHidden = el.shadowRoot!.querySelector<HTMLElement>('.legend')!.hidden;
    const elAria = el.shadowRoot!.querySelector('.viewport')!.getAttribute('aria-label');

    view.dispose();
    reportView.dispose();
    el.remove();

    return {
      readings,
      hiddenAfterEscape,
      lightPixels,
      darkPixels,
      reportReady,
      elState,
      elLegendHidden,
      elAria
    };
  }, dotaMatrix);

  expect(result.readings).toHaveLength(9);
  expect(result.hiddenAfterEscape).toBe(true);
  // High winrate cell
  expect(result.readings[0].title).toBe('Abaddon · Herald');
  expect(result.readings[0].text).toContain('56.4 %');
  expect(result.readings[0].text).toContain('420');
  expect(result.readings[0].hasWarningTone).toBe(false);
  // Low-sample cell
  expect(result.readings[2].title).toBe('Abaddon · Immortal');
  expect(result.readings[2].text).toContain('Partial data (n = 12 < 30)');
  expect(result.readings[2].hasWarningTone).toBe(true);
  // Real zero cell vs explicit NULL vs absent missing cell
  expect(result.readings[6].text).toContain('0.0 %');
  expect(result.readings[7].text).toContain('NULL');
  expect(result.readings[8].text).toContain('No data');

  // High winrate (teal) vs zero (terracotta) vs missing (neutral) have distinct rendered pixels
  expect(result.lightPixels.high.alphaCount).toBeGreaterThan(20);
  expect(result.lightPixels.zero.alphaCount).toBeGreaterThan(20);
  expect(result.lightPixels.hatched.distinctColors).toBeGreaterThanOrEqual(2);
  expect(result.lightPixels.high.avg).not.toEqual(result.lightPixels.zero.avg);
  expect(result.lightPixels.zero.avg).not.toEqual(result.lightPixels.missing.avg);
  // Light vs Dark theme switch changes painted colors
  expect(result.lightPixels.high.avg).not.toEqual(result.darkPixels.high.avg);

  expect(result.reportReady).toBe('ready');
  expect(result.elState).toBe('ready');
  expect(result.elLegendHidden).toBe(true);
  expect(result.elAria).toBe('Dota 2 Hero Winrate by Bracket');
});
