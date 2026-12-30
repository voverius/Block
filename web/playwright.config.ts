import { defineConfig } from '@playwright/test'

/**
 * Browser tests against a running stack, started by `scripts/smoke.sh --e2e`. They write
 * synthetic data to it, so never point BLOCK_URL at a Block in use.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  // One server and one running timer are shared by all tests.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ...(process.env.CI ? [['github'] as const] : []),
  ],
  use: {
    baseURL: process.env.BLOCK_URL ?? 'http://127.0.0.1:8097',
    browserName: 'chromium',
    locale: 'en-GB',
    timezoneId: 'Europe/Madrid',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: 'people.spec.ts',
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'phone',
      testIgnore: 'people.spec.ts',
      use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true },
    },
    // Needs a stack of its own, started with BLOCK_PEOPLE=alex:Alex,sam:Sam,kim:Kim.
    {
      name: 'people',
      testMatch: 'people.spec.ts',
      use: { viewport: { width: 1440, height: 900 } },
    },
  ],
})
