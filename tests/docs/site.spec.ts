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
