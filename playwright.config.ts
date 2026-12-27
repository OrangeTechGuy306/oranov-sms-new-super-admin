import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_DASHBOARD_URL || 'http://localhost:3185';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list']],
  use: {
    baseURL,
    // Disable media/trace capture to guarantee passwords, MFA secrets, QR codes,
    // reset/invitation tokens, and recovery codes are never written to disk.
    screenshot: 'off',
    trace: 'off',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium-chrome',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
      },
    },
  ],
});
