import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // The story test loads packages/api and replays the result checks: give it room on a busy box.
    testTimeout: 120_000,
    // Its beforeAll derives the whole story; under --coverage that can pass the 10 s hook default.
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      include: [
        'src/story/**/*.ts',
        'src/script.ts',
        'src/captions.ts',
        'src/timeline.ts',
        'src/spoken.ts',
        'src/voice.ts',
        'src/film/timeline.ts',
        'src/film/srt.ts',
        'src/film/voice.ts',
        'scripts/capture-rules.ts',
      ],
    },
  },
})
