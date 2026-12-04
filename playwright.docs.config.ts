import { defineConfig } from '@playwright/test';

const port = process.env.SCOPEVIEW_DOCS_TEST_PORT ?? '4174';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/docs',
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: { command: `pnpm docs:preview --port ${port}`, url: baseURL }
});
