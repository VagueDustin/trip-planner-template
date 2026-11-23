import { defineConfig, devices } from '@playwright/test'

// End-to-end tests against the production build served by the real server (login and all).
// Files are *.e2e.ts so vitest never picks them up.
const PORT = Number(process.env.E2E_PORT ?? 4319) // not vite's default, so a preview from another checkout is never reused by mistake

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  outputDir: 'node_modules/.cache/playwright', // traces and screenshots of failures, kept out of git
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 390, height: 844 }, // phone-sized, like the real use
    baseURL: `http://localhost:${PORT}`,
    serviceWorkers: 'block', // a cached build from an earlier run must not answer instead of this one
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'npm run build && node scripts/build-server.mjs && node tests/e2e/seed.mjs && node dist-server/server.mjs',
    env: { TRIP_DIR: 'examples/asia', PORT: String(PORT), ROOT: 'dist', DATA: 'node_modules/.cache/e2e-data', PRIVATE: 'tests/e2e/private.json' },
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 180000,
  },
})
