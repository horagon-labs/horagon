// The e2e gates (first screen v2 §12, S2): `pnpm --filter @horagon/web e2e` after `next build`.
// Chromium only (Playwright 1.65.1 drives the cached chromium-1255), light only, English only.
// The server is the production build under `next start` with no database and no secret
// (scripts/lib/serve.mjs); each spec seeds the API answers its page reads (test/e2e/seed.ts).
// Never pointed at a deployed host: the seeds answer the browser, not the server.
import { defineConfig } from '@playwright/test'
import { DEFAULT_PORT } from './scripts/lib/serve.mjs'

const port = Number(process.env.E2E_PORT ?? DEFAULT_PORT)
/** The first-screen spec's own server, with its local upstream (test/e2e/first-screen-server.mjs). */
const firstScreenPort = port + 1
/**
 * The first-screen truth spec's: the same server, its caches cold for its late and failed reads
 * (port + 2 is the dial flight's own server).
 */
const truthPort = port + 3
/** The first-screen cold spec's: a cold instance's slow reads, with caches no other spec warmed. */
const coldPort = port + 4

export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '**/*.spec.ts',
  outputDir: 'test/e2e/.out/results',
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: 0,
  // Other builds share this machine: two pages at a time keep the timings honest.
  workers: 2,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'America/New_York',
  },
  webServer: [
    {
      command: `node scripts/lib/serve.mjs --port ${port}`,
      url: `http://127.0.0.1:${port}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `node test/e2e/first-screen-server.mjs --port ${firstScreenPort}`,
      // Not `/`: the first-screen spec's first request must meet cold caches (its slow loaders).
      url: `http://127.0.0.1:${firstScreenPort}/icon.svg`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `node test/e2e/first-screen-server.mjs --port ${truthPort}`,
      url: `http://127.0.0.1:${truthPort}/icon.svg`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `node test/e2e/first-screen-server.mjs --port ${coldPort}`,
      url: `http://127.0.0.1:${coldPort}/icon.svg`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
