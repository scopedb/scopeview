import { test, expect } from '@playwright/test';

const blank = '/tests/browser/fixtures/blank.html';

test('top-list rowLinks activate headless onNavigate on click/Enter and cancelable scope-navigate on component', async ({
  page
}) => {
  await page.goto(blank);

  const result = await page.evaluate(async () => {
    const topListEntry = '/src/chart-top-list.ts';
    const registerEntry = '/src/register.ts';
    const { createChart } = await import(topListEntry);
    await import(registerEntry);

    const doc = {
      version: 1,
      data: {
        fields: [
          { name: 'repo', data_type: 'string' },
          { name: 'commits', data_type: 'number' }
        ],
        rows: [
          ['scopedb/scopeview', '142'],
          ['leiysky/GooseDB', '98'],
          ['no-link-repo', '12']
        ]
      },
      spec: { visualization: 'top-list', encoding: { category: 'repo', value: 'commits' } },
      options: {
        rowSparklines: {
          'scopedb/scopeview': ['10', '18', null, '29', '42'],
          'leiysky/GooseDB': ['5', '12', '22', '31']
        },
        rowLinks: {
          'scopedb/scopeview': '/dashboard/github?repo=scopedb/scopeview',
          'leiysky/GooseDB': 'https://github.com/leiysky/GooseDB'
        }
      }
    };

    // 1) Headless createTopList with onNavigate callback
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:180px;';
    document.body.append(host);
    const navigated: string[] = [];
    const view = createChart(host, doc, {
      onNavigate: (href: string) => navigated.push(href)
    });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const root = host.querySelector('.scopeview-view')!.shadowRoot!;
    const plot = root.querySelector<HTMLElement>('.plot-canvas')!;
    const canvasWrap = root.querySelector<HTMLElement>('.canvas')!;
    const rect = plot.getBoundingClientRect();

    // Click first row -> triggers onNavigate
    plot.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        clientX: rect.left + rect.width * 0.5,
        clientY: rect.top + 30
      })
    );
    // Keyboard ArrowDown -> Enter on second row -> triggers onNavigate
    canvasWrap.focus();
    canvasWrap.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    canvasWrap.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    // Keyboard ArrowUp -> Space on first row -> also triggers onNavigate
    canvasWrap.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    canvasWrap.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

    // 2) Web Component <scope-chart> cancelable scope-navigate event
    const el = document.createElement('scope-chart') as HTMLElement & { document: unknown };
    el.style.cssText = 'display:block;width:640px;';
    const componentLinks: string[] = [];
    el.addEventListener('scope-navigate', (event) => {
      event.preventDefault();
      componentLinks.push((event as CustomEvent<{ href: string }>).detail.href);
    });
    document.body.append(el);
    el.document = doc;
    await new Promise((r) => setTimeout(r, 150));
    const elPlot = el.shadowRoot!.querySelector<HTMLElement>('.plot-canvas')!;
    const elRect = elPlot.getBoundingClientRect();
    elPlot.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        clientX: elRect.left + elRect.width * 0.5,
        clientY: elRect.top + 30
      })
    );
    // Space key on <scope-chart> viewport also triggers cancelable scope-navigate
    const elViewport = el.shadowRoot!.querySelector<HTMLElement>('.viewport')!;
    elViewport.focus();
    elViewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    elViewport.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

    view.dispose();
    host.remove();
    el.remove();
    return { navigated, componentLinks };
  });

  expect(result.navigated).toEqual([
    '/dashboard/github?repo=scopedb/scopeview',
    'https://github.com/leiysky/GooseDB',
    '/dashboard/github?repo=scopedb/scopeview'
  ]);
  expect(result.componentLinks).toEqual([
    '/dashboard/github?repo=scopedb/scopeview',
    'https://github.com/leiysky/GooseDB'
  ]);
});

test('top-list with sparklines and long labels renders cleanly at 390px mobile width without overflow', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto(blank);

  const overflow = await page.evaluate(async () => {
    const topListEntry = '/src/chart-top-list.ts';
    const { createChart } = await import(topListEntry);
    const host = document.createElement('div');
    host.style.cssText = 'width:358px;height:200px;';
    document.body.append(host);
    const view = createChart(host, {
      version: 1,
      data: {
        fields: [
          { name: 'pkg', data_type: 'string' },
          { name: 'count', data_type: 'number' }
        ],
        rows: [
          ['@scopedb/very-long-package-name-with-sparkline-and-link', '9007199254740993'],
          ['negative-change-item', '-420'],
          ['zero-item', '0']
        ]
      },
      spec: { visualization: 'top-list', encoding: { category: 'pkg', value: 'count' } },
      options: {
        rowSparklines: {
          '@scopedb/very-long-package-name-with-sparkline-and-link': ['10', '20', null, '35'],
          'negative-change-item': ['-10', '-40', '-420']
        },
        rowLinks: {
          '@scopedb/very-long-package-name-with-sparkline-and-link': '/dashboard/npm'
        }
      }
    });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const hasOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    view.dispose();
    host.remove();
    return hasOverflow;
  });

  expect(overflow).toBe(false);
});
