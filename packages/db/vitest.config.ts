import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // A hang detector, not a speed budget. Run alone, a test file that builds and migrates a PGlite
    // database takes about 10 s in all; in CI, where turbo runs every package's suite at once on a
    // 4-vCPU runner, the build alone passed 30 s (Dec 2026), and a 30 s budget failed one run in
    // two. 120 s still fails a hook that hangs.
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/migrate-cli.ts', 'src/reset-e2e-cli.ts'],
      thresholds: { lines: 70 },
    },
  },
})
