import { test, expect } from '@playwright/test';

const blank = '/tests/browser/fixtures/blank.html';

function parseRgb(color: string): [number, number, number, number] {
  const match = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(color.trim());
  if (!match) throw new Error(`Unsupported computed color: ${color}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ? Number(match[4]) : 1];
}

function contrastRatio(fgColor: string, bgColor: string): number {
  const [fr, fg, fb, fa] = parseRgb(fgColor);
  const [br, bg, bb] = parseRgb(bgColor);
  const r = fr * fa + br * (1 - fa);
  const g = fg * fa + bg * (1 - fa);
  const b = fb * fa + bb * (1 - fa);
  const lum = (channels: [number, number, number]) =>
    channels
      .map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      })
      .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
  const l1 = lum([r, g, b]);
  const l2 = lum([br, bg, bb]);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('plain ScalarValue keeps exact legacy DOM structure with zero added elements', async ({
  page
}) => {
  await page.goto(blank);
  const snapshot = await page.evaluate(async () => {
    const entry = '/src/scalar.ts';
    const { createScalar } = await import(entry);
    const host = document.createElement('div');
    document.body.append(host);
    const view = createScalar(host, [
      { label: 'Requests', value: '9007199254740993' },
      { label: 'Errors', value: '0' },
      { label: 'Unavailable', value: null }
    ]);
    const root = host.querySelector('.scopeview-scalar')!.shadowRoot!;
    const html = root.querySelector('.values')!.outerHTML;
    view.dispose();
    host.remove();
    return html;
  });
  expect(snapshot).toBe(
    '<div class="values">' +
      '<div class="value"><span class="value-label">Requests</span><span class="value-number" title="9007199254740993">9,007,199,254,740,993</span></div>' +
      '<div class="value"><span class="value-label">Errors</span><span class="value-number" title="0">0</span></div>' +
      '<div class="value"><span class="value-label">Unavailable</span><span class="value-number">NULL</span></div>' +
      '</div>'
  );
});

test('composite KPI cards render delta tones, accessible sparklines, and pass contrast in light and dark', async ({
  page
}) => {
  await page.goto(blank);
  for (const theme of ['light', 'dark'] as const) {
    const result = await page.evaluate(async (mode) => {
      const entry = '/src/scalar.ts';
      const { createScalar } = await import(entry);
      const host = document.createElement('div');
      document.body.append(host);
      const trend14 = [
        '100',
        '110',
        '140',
        '135',
        '180',
        '220',
        '210',
        '290',
        '360',
        '480',
        '610',
        '820',
        '1050',
        '1234'
      ];
      const view = createScalar(
        host,
        [
          {
            label: 'Publishes / h',
            value: '1234',
            delta: { value: '+18.4%', label: 'vs prev 1h', tone: 'positive' },
            sparkline: { values: trend14 }
          },
          {
            label: 'Ingestion Lag',
            value: '412',
            display: { divisor: '1', unit: 'ms', decimals: 0 },
            delta: { value: '+95 ms', label: 'vs prev 1h', tone: 'negative' },
            sparkline: {
              values: ['180', '210', null, '380', '412'],
              color: 'var(--color-chart-series-2-line)',
              label: 'Lag trend with gap'
            }
          },
          {
            label: 'Active Repos',
            value: '8420',
            delta: { value: '0.0%', label: 'unchanged' },
            sparkline: { values: ['42'] }
          },
          {
            label: 'Missing Delta',
            value: null,
            delta: { value: null, label: 'no baseline', tone: 'neutral' },
            sparkline: { values: [null, null] }
          }
        ],
        { theme: mode }
      );
      const scalarHost = host.querySelector<HTMLElement>('.scopeview-scalar')!;
      const root = scalarHost.shadowRoot!;
      const bg = getComputedStyle(scalarHost).backgroundColor;
      const cards = [...root.querySelectorAll<HTMLElement>('.value')].map((card) => {
        const delta = card.querySelector<HTMLElement>('.value-delta');
        const deltaValue = card.querySelector<HTMLElement>('.value-delta-value');
        const deltaLabel = card.querySelector<HTMLElement>('.value-delta-label');
        const svg = card.querySelector<SVGSVGElement>('.value-sparkline');
        const path = svg?.querySelector('path');
        const circles = svg?.querySelectorAll('circle').length ?? 0;
        return {
          label: card.querySelector('.value-label')?.textContent,
          number: card.querySelector('.value-number')?.textContent,
          tone: delta?.dataset.tone,
          deltaText: deltaValue?.textContent,
          deltaLabelText: deltaLabel?.textContent,
          deltaColor: deltaValue ? getComputedStyle(deltaValue).color : null,
          deltaLabelColor: deltaLabel ? getComputedStyle(deltaLabel).color : null,
          ariaLabel: svg?.getAttribute('aria-label'),
          role: svg?.getAttribute('role'),
          empty: svg?.dataset.empty ?? null,
          pathD: path?.getAttribute('d') ?? null,
          strokeColor: path ? getComputedStyle(path).stroke : null,
          circles
        };
      });
      view.dispose();
      host.remove();
      return { bg, cards };
    }, theme);

    expect(result.cards).toHaveLength(4);
    expect(result.cards[0]).toMatchObject({
      label: 'Publishes / h',
      number: '1,234',
      tone: 'positive',
      deltaText: '+18.4%',
      deltaLabelText: 'vs prev 1h',
      role: 'img',
      ariaLabel: 'trend, 14 points, last 1,234',
      circles: 0
    });
    expect(result.cards[1]).toMatchObject({
      label: 'Ingestion Lag',
      number: '412 ms',
      tone: 'negative',
      deltaText: '+95 ms',
      role: 'img',
      ariaLabel: 'Lag trend with gap',
      circles: 0
    });
    // Gap splits path into two separate M...L... subpaths and palette token resolves to an rgb() color.
    expect(result.cards[1].pathD?.split(' ')).toHaveLength(2);
    expect(result.cards[1].strokeColor).toMatch(/^rgb\(/);
    // Single point draws a dot, no path.
    expect(result.cards[2]).toMatchObject({
      tone: 'neutral',
      pathD: null,
      circles: 1,
      ariaLabel: 'trend, 1 point, last 42'
    });
    // Null delta shows em-dash, all-null sparkline marks empty.
    expect(result.cards[3]).toMatchObject({
      number: 'NULL',
      deltaText: '—',
      empty: 'true',
      ariaLabel: 'trend, no data'
    });

    // WCAG 2.1 AA contrast checks (>= 4.5:1) for delta text and labels in both light and dark.
    for (const card of result.cards) {
      expect(contrastRatio(card.deltaColor!, result.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(card.deltaLabelColor!, result.bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(result.cards[0].strokeColor!, result.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(result.cards[1].strokeColor!, result.bg)).toBeGreaterThanOrEqual(4.5);
  }
});

test('composite KPI cards handle edge cases and 390px mobile width without overflow', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(blank);
  const result = await page.evaluate(async () => {
    const entry = '/src/scalar.ts';
    const { createScalar } = await import(entry);
    const host = document.createElement('div');
    host.style.width = '358px';
    document.body.append(host);
    const view = createScalar(host, [
      {
        label:
          'VeryLongUnbrokenMetricIdentifier_ForMobileWrappingVerification_超过三十个字的超长指标标题测试',
        value: '-9007199254740993',
        delta: {
          value: '-999,999.99%',
          label: 'compared_to_previous_30_day_rolling_baseline_window',
          tone: 'negative'
        },
        sparkline: { values: ['-1e308', '0', '1e308'] }
      },
      {
        label: 'Isolated points',
        value: '0',
        sparkline: { values: [null, '10', null, '-5', null] }
      }
    ]);
    const scalarHost = host.querySelector<HTMLElement>('.scopeview-scalar')!;
    const root = scalarHost.shadowRoot!;
    const overflow =
      document.documentElement.scrollWidth > document.documentElement.clientWidth ||
      scalarHost.scrollWidth > scalarHost.clientWidth + 1;
    const isolatedCircles = root.querySelectorAll('.value')[1].querySelectorAll('circle').length;

    // Invalid update preserves previous rendered content atomically.
    let invalidError = '';
    try {
      view.update({
        value: '1',
        sparkline: { values: ['1'], color: 'url(https://evil.example/x)' }
      });
    } catch (error) {
      invalidError = String(error);
    }
    const stillTwoCards = root.querySelectorAll('.value').length;

    // Empty array update renders No data status.
    view.update([]);
    const emptyText = root.querySelector('[role="status"]')?.textContent;

    // Display divisor/decimals/unit propagate to sparkline aria-label.
    view.update({
      label: 'Latency',
      value: '1500',
      display: { divisor: '1000', decimals: 2, unit: 's' },
      sparkline: { values: ['1200', '1350', '1500'] }
    });
    const displayValue = root.querySelector('.value-number')?.textContent;
    const displaySparkAria = root.querySelector('svg.value-sparkline')?.getAttribute('aria-label');

    view.dispose();
    host.remove();
    return {
      overflow,
      isolatedCircles,
      invalidError,
      stillTwoCards,
      emptyText,
      displayValue,
      displaySparkAria
    };
  });

  expect(result.overflow).toBe(false);
  expect(result.isolatedCircles).toBe(2);
  expect(result.invalidError).toContain('palette token');
  expect(result.stillTwoCards).toBe(2);
  expect(result.emptyText).toBe('No data');
  expect(result.displayValue).toBe('1.50 s');
  expect(result.displaySparkAria).toBe('trend, 3 points, last 1.50 s');
});
