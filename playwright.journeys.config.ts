import { defineConfig, devices } from '@playwright/test';

import {
  JOURNEYS_ADMIN_EMAIL,
  JOURNEYS_ORIGIN,
  JOURNEYS_PORT,
  JOURNEYS_SESSION_SECRET,
} from './e2e/journeys/env';

/**
 * Learner and admin journeys: the app with Google sign-in switched on, driven
 * as signed-in learners and admins against the real server (no mocked APIs),
 * so a permission or grading bug on the server fails here.
 *
 * Separate from playwright.config.ts, whose suite runs with sign-in off. The
 * journeys share one database and one live classroom per level, so they run
 * one at a time. `pnpm test:e2e:journeys` (needs `pnpm build` first).
 */
export default defineConfig({
  testDir: './e2e/journeys',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['html', { outputFolder: 'playwright-report-journeys' }]] : 'list',
  use: {
    baseURL: JOURNEYS_ORIGIN,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    locale: 'en-US',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/journeys/start-server.mjs',
    url: `${JOURNEYS_ORIGIN}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(JOURNEYS_PORT),
      // A test-only Google client: the journeys never reach Google, they sign
      // sessions with this secret (e2e/journeys/fixtures/session.ts).
      GOOGLE_OAUTH_CLIENT_ID: 'journeys-test-client.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'journeys-test-client-secret',
      AUTH_SESSION_SECRET: JOURNEYS_SESSION_SECRET,
      AUTH_PUBLIC_ORIGIN: JOURNEYS_ORIGIN,
      ADMIN_EMAILS: JOURNEYS_ADMIN_EMAIL,
      ACCESS_CODE: '',
    },
  },
});
