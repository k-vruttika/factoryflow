import { defineConfig, devices } from '@playwright/test';
import { E2E_API_URL, E2E_BASE_URL, E2E_CLIENT_PORT, E2E_SERVER_ENV } from './e2e/support/env.js';

// npm run e2e. Needs the local Docker Mongo: docker compose up -d mongo
// The API server command drops factoryflow_e2e, seeds it, then starts the API.
// `&&` works in both cmd.exe (Windows) and sh (Ubuntu), which is what Playwright uses.
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : 4,
  retries: 0,
  forbidOnly: true,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: E2E_BASE_URL,
    colorScheme: 'dark',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], colorScheme: 'dark' } }],
  webServer: [
    {
      name: 'api',
      command:
        'node e2e/support/reset-db.js && npm run seed -w @factoryflow/server && npm run start -w @factoryflow/server',
      url: `${E2E_API_URL}/health`,
      env: E2E_SERVER_ENV,
      reuseExistingServer: false, // always a fresh seed
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      name: 'client',
      command: `npm run dev -w @factoryflow/client -- --port ${E2E_CLIENT_PORT} --strictPort`,
      url: E2E_BASE_URL,
      env: { VITE_API_PROXY_TARGET: `http://localhost:${E2E_SERVER_ENV.PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
