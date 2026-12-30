import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Claude Code's cloud machines ship their own Chromium and cannot download another.
const installed = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:4174',
    actionTimeout: 10_000,
    launchOptions: existsSync(installed) ? { executablePath: installed } : {},
  },
  webServer: { command: 'npm run build && npx vite preview --port 4174 --strictPort', url: 'http://localhost:4174', timeout: 60_000 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
