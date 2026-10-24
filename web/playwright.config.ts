import { defineConfig, devices } from '@playwright/test';

/** E2E runs against the REAL backend (cd .. && pnpm dev:db && pnpm seed:dev && pnpm start:dev) behind the Vite dev proxy. */
export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  globalSetup: './e2e/global-setup.ts',
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3001', trace: process.env.E2E_TRACE ? 'retain-on-failure' : 'off' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', testMatch: /public-and-customer/, use: { ...devices['Pixel 7'] } }],
  webServer: process.env.E2E_BASE_URL ? undefined : { command: 'pnpm dev', url: 'http://localhost:3001', reuseExistingServer: true, timeout: 60_000 },
});
