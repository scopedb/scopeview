import { expect, test } from '@playwright/test';

test('a chart selected in the gallery opens its matching example and highlighted source', async ({
  page
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Explore gallery' }).click();
  const demo = page.getByRole('region', { name: 'Interactive chart example' }).first();
  await demo.getByRole('button', { name: /Chart type:/ }).click();
  await demo.getByRole('menuitemradio', { name: 'Treemap' }).click();
  await demo.getByRole('link', { name: 'Docs', exact: true }).click();
  await expect(page).toHaveURL(/chart-component(?:\.html)?\?family=treemap/);
  await expect(demo.locator('canvas:visible').first()).toBeVisible();
  await demo.getByRole('tab', { name: 'data.json' }).click();
  const code = demo.locator('[data-highlighted="true"] pre');
  await expect(code).toBeVisible();
  expect(JSON.parse(await code.innerText())).toMatchObject({
    fields: expect.any(Array),
    rows: expect.any(Array)
  });
});

test('local search opens a guide from the built site', async ({ page }) => {
  await page.goto('/getting-started.html');
  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.locator('#localsearch-input').fill('HTML export');
  await page
    .getByRole('listbox')
    .getByRole('link', { name: /^HTML export/i })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'HTML export', level: 1 })).toBeVisible();
});

test('direct entry links rows, theme, updates and the downloaded figure', async ({ page }) => {
  await page.goto('/playground.html');
  const lab = page.getByRole('region', { name: 'View playground' });
  await lab.getByRole('button', { name: /13:00 UTC/ }).press('Enter');
  const output = lab.locator('.lab-reading output');
  await expect(output).toContainText('91 requests · Partial hour');
  await lab.getByLabel('Theme').selectOption('dark');
  await expect(lab.locator('th').first()).toHaveCSS('background-color', 'rgb(26, 32, 41)');
  await lab.getByLabel(/Teal series/).check();
  await lab.getByRole('combobox', { name: 'Chart' }).selectOption('bar');
  await lab.getByRole('button', { name: 'Load final counts' }).click();
  await expect(output).toContainText('295 requests · Complete hour');
  await page.keyboard.press('Escape');
  await expect(lab.locator('tr[data-active]')).toHaveCount(0);
  await lab.getByRole('cell', { name: '0', exact: true }).click();
  await expect(output).toContainText('10:00 UTC · 0 requests · Complete hour');
  const download = page.waitForEvent('download');
  await lab.getByRole('button', { name: /Download SVG/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('checkout.svg');
  const stream = await file.createReadStream();
  let svg = '';
  for await (const chunk of stream) svg += chunk;
  expect(svg).toContain('>295<');
  expect(svg).toContain('#50d5b4');
  expect(svg).toContain('#1a2029');
  const source = page.getByRole('region', { name: 'Example source' });
  await expect(source.locator('pre')).toContainText("investigation(true, 'bar')");
  await source.getByRole('button', { name: 'Reading', exact: true }).click();
  expect(JSON.parse(await source.locator('pre').innerText())).toMatchObject({
    status: 'observed',
    revision: 'r2',
    rows: [['2026-05-04T10:00:00Z', '0']]
  });
});

test('mobile navigation and a rejected source leave the selected view usable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('link', { name: /Try playground/ }).click();
  await page.getByRole('cell', { name: '91', exact: true }).click();
  await page.getByRole('button', { name: 'ViewSpec', exact: true }).click();
  await page.getByRole('button', { name: 'Test invalid source' }).click();
  await expect(page.getByText(/Rejected “private”/)).toContainText('root.children[0].source');
  await expect(page.locator('tr[data-active]')).toContainText('91');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(page.locator('tr[data-active]')).toHaveCount(0);
  await page.getByRole('link', { name: /Agent handoff/ }).click();
  await expect(page.getByRole('heading', { name: 'Agent handoff', level: 1 })).toBeVisible();
});
