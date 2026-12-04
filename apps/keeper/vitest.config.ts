import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // A hang detector, not a speed budget. Run alone, a test file that builds and migrates a PGlite
    // database takes about 10 s in all; in CI, where turbo runs every package's suite at once on a
    // 4-vCPU runner, the build alone passed 30 s (Dec 2026), and a 30 s budget failed one run in
    // two. 120 s still fails a hook that hangs.
    hookTimeout: 120_000,
    // The ata-watch flood test and other PGlite-backed tests exceeded the 5 s per-test budget under turbo's parallel load.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Entry points and RPC glue are exercised by the local end-to-end run on Surfpool, not here.
      exclude: ['src/main.ts', 'src/agent-main.ts', 'src/practice-main.ts', 'src/ops/cli.ts'],
      thresholds: {
        lines: 70,
        'src/planner.ts': { lines: 95 },
        'src/feeds/**': { lines: 90 },
      },
    },
  },
})
