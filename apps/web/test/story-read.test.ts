// The hero's night read (first-screen hotfix, defect 2): in production GET /nights took 2-5 s on a
// cold instance, the story was cut at what was left of the first frame's 1.5 s, and the late
// answer was thrown away, so the kept face rarely rendered. Now one read per night is shared and
// runs to STORY_READ_CAP_MS whatever a caller waits, the hero waits HERO_STORY_MS, and a settled
// night is kept across instances in Next's data cache. The API app and the data cache stand in
// here: the app answers the recorded ET 11-25 night after a set delay, and counts its reads.
import { readFileSync } from 'node:fs'
import { NightSchema } from '@horagon/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  delayMs: 0,
  fail: false,
  reads: [] as string[],
  /** The data cache: entries by key, as JSON (what Next stores), and how it was set up. */
  kept: new Map<string, string>(),
  setup: [] as Array<{ keys: string[]; revalidate: number | false | undefined }>,
}))

const NIGHT = JSON.parse(
  readFileSync(
    new URL('../../../tests/fixtures/nights/2026-11-25.night.json', import.meta.url),
    'utf8',
  ),
) as { date: string }

vi.mock('@horagon/api', () => ({
  depsFromEnv: () => ({}),
  createApp: () => ({
    fetch: async (req: Request) => {
      const date = /\/nights\/([\d-]+)$/.exec(new URL(req.url).pathname)?.[1] ?? ''
      fake.reads.push(date)
      await new Promise((r) => setTimeout(r, fake.delayMs))
      if (fake.fail) return new Response('{}', { status: 500 })
      return Response.json({ ...NIGHT, date })
    },
  }),
}))

vi.mock('next/cache', () => ({
  unstable_cache: <A extends unknown[], T>(
    fn: (...args: A) => Promise<T>,
    keys: string[],
    opts: { revalidate?: number | false },
  ) => {
    fake.setup.push({ keys, revalidate: opts.revalidate })
    return async (...args: A): Promise<T> => {
      const key = JSON.stringify([keys, args])
      const hit = fake.kept.get(key)
      if (hit !== undefined) return JSON.parse(hit) as T
      // A thrown call keeps nothing, as Next's does.
      const value = await fn(...args)
      fake.kept.set(key, JSON.stringify(value))
      return value
    }
  },
}))

/** A fresh server module: its own instance caches, as a new server instance has. */
async function instance() {
  vi.resetModules()
  return await import('../lib/server/api')
}

afterEach(() => {
  fake.delayMs = 0
  fake.fail = false
  fake.reads.length = 0
  vi.unstubAllEnvs()
})

describe('the night read is shared, and outlives a caller that stops waiting', () => {
  it('a late answer still reaches the next request, with one read', async () => {
    const { initialStory } = await instance()
    fake.delayMs = 300
    expect(await initialStory('2026-11-01', 50)).toBeNull()
    await new Promise((r) => setTimeout(r, 400))
    const story = await initialStory('2026-11-01', 50)
    expect(story?.night.date).toBe('2026-11-01')
    expect(fake.reads).toEqual(['2026-11-01'])
  })

  it('the hero budget gets the face where the first frame budget does not, from one read', async () => {
    const { initialStory } = await instance()
    const { HERO_STORY_MS, INITIAL_TIMEOUT_MS } = await import('../lib/server/initial')
    // Production's cold /nights: about 2-5 s. Scaled down: past the board's wait, inside the hero's.
    fake.delayMs = 400
    const [board, hero] = await Promise.all([
      initialStory('2026-11-02', 150),
      initialStory('2026-11-02', 2_000),
    ])
    expect(board).toBeNull()
    expect(hero?.game.market).toBeTruthy()
    expect(fake.reads).toEqual(['2026-11-02'])
    expect(HERO_STORY_MS).toBeGreaterThanOrEqual(5_000)
    expect(HERO_STORY_MS).toBeGreaterThan(INITIAL_TIMEOUT_MS)
  })

  it('a failed read is not kept: the next request reads again', async () => {
    const { initialStory } = await instance()
    fake.fail = true
    expect(await initialStory('2026-11-03', 500)).toBeNull()
    fake.fail = false
    expect((await initialStory('2026-11-03', 500))?.night.date).toBe('2026-11-03')
    expect(fake.reads).toEqual(['2026-11-03', '2026-11-03'])
  })
})

describe("a night's page and share image read under one budget (nightStory)", () => {
  it('a read later than the whole budget is unknown, never a second full wait', async () => {
    const { nightStory } = await instance()
    fake.delayMs = 400
    const t0 = Date.now()
    expect(await nightStory('2026-11-08', 100)).toEqual({ kind: 'unknown' })
    // The second read waits only what the first left, so the call ends near the budget.
    expect(Date.now() - t0).toBeLessThan(350)
  })

  it('a read inside the budget is found', async () => {
    const { nightStory } = await instance()
    fake.delayMs = 100
    const read = await nightStory('2026-11-09', 2_000)
    expect(read.kind).toBe('found')
  })
})

describe('a settled night is kept across server instances (Next data cache)', () => {
  it('only a settled night that answered, under one versioned key, for 10 min', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('HORAGON_LOCAL_UPSTREAM', '')
    const first = await instance()
    expect(fake.setup).toContainEqual({ keys: ['horagon-night-v1'], revalidate: 600 })
    expect((await first.initialStory('2026-11-04', 1_000, true))?.night.date).toBe('2026-11-04')
    // Another instance, cold: the kept night, checked again, with no read of its own.
    const second = await instance()
    const story = await second.initialStory('2026-11-04', 1_000, true)
    expect(story?.night.date).toBe('2026-11-04')
    expect(NightSchema.safeParse(story?.night).success).toBe(true)
    expect(fake.reads).toEqual(['2026-11-04'])
    // A night that may still gain a game is never kept.
    await second.initialStory('2026-11-05', 1_000, false)
    expect([...fake.kept.keys()].some((k) => k.includes('2026-11-05'))).toBe(false)
    // Nor a failed read.
    fake.fail = true
    expect(await second.initialStory('2026-11-06', 1_000, true)).toBeNull()
    expect([...fake.kept.keys()].some((k) => k.includes('2026-11-06'))).toBe(false)
  })

  it('is off for the local gates, whose upstream changes its answers by scenario', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('HORAGON_LOCAL_UPSTREAM', 'http://127.0.0.1:9')
    const { initialStory } = await instance()
    const before = fake.kept.size
    // The loopback upstream is down here: the read fails, nothing is kept, nothing throws.
    expect(await initialStory('2026-11-07', 300, true)).toBeNull()
    expect(fake.kept.size).toBe(before)
  })
})
