import { defineConfig } from '@playwright/test';

/** OEL_URL — уже развёрнутый стенд; без него поднимается vite preview готовой сборки. */
const url = process.env.OEL_URL;
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 3,
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: url ?? 'http://localhost:5181', viewport: { width: 1920, height: 1080 }, locale: 'ru-RU' },
  projects: [
    { name: 'chrome', use: { browserName: 'chromium', channel: process.env.OEL_CHANNEL ?? 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
  webServer: url
    ? undefined
    : { command: 'npx vite preview', url: 'http://localhost:5181', reuseExistingServer: true },
});
