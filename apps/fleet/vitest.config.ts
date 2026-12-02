import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // The entry point wires real handles (RPC, API, signals): the fleet class it runs is tested.
      exclude: ['src/main.ts'],
      thresholds: { lines: 80 },
    },
  },
})
