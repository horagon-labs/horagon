// The hero's last-night read (first-screen hotfix review, finding 1): the hero needs last night
// before it can ask for its story, and that read kept the first frame's 1.5 s cap with nothing
// shared: on production's cold database the six ET day reads of /games outlasted it, the answer
// was dropped, and the hero stayed on its fallback for the whole stream. Now one read per ET night
// is shared and runs to STORY_READ_CAP_MS whatever a caller waits, each part of / takes what came
// within its own budget, and a settled night is kept across instances in Next's data cache. The
// API app answers the recorded ET 11-25 night's /games after a set delay and counts its reads.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  delayMs: 0,
  fail: false,
  /** Every /games?date= asked, in order. */
  reads: [] as string[],
  /** One game of the night still live: the night is found but not settled. */
  live: false,
  kept: new Map<string, string>(),
  setup: [] as Array<{ keys: string[]; revalidate: number | false | undefined }>,
}))

const DAY = JSON.parse(
  readFileSync(new URL('../../../tests/fixtures/nights/2026-11-25.json', import.meta.url), 'utf8'),
) as { games: Array<Record<string, unknown>> }

vi.mock('@horagon/api', () => ({
  depsFromEnv: () => ({}),
  createApp: () => ({
    fetch: async (req: Request) => {
      const date = new URL(req.url).searchParams.get('date') ?? ''
      fake.reads.push(date)
      await new Promise((r) => setTimeout(r, fake.delayMs))
      if (fake.fail) return new Response('{}', { status: 500 })
      const games =
        date === '2026-11-25'
          ? DAY.games.map((g, i) => (fake.live && i === 0 ? { ...g, status: 'live' } : g))
          : []
      return Response.json({ games })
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
  return {
    ...(await import('../lib/server/api')),
    ...(await import('../lib/server/initial')),
  }
}

beforeEach(() => {
  // 3:00 PM ET Thu, Nov 26: the ET night is Thursday's, so last night is Wednesday, Nov 25.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-26T20:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  fake.delayMs = 0
  fake.fail = false
  fake.live = false
  fake.reads.length = 0
  vi.unstubAllEnvs()
})

describe('last night is one shared read that outlives a caller that stops waiting', () => {
  it('a 1.8 s answer reaches the hero budget, where the first frame budget misses it', async () => {
    const { initialLastNight, within, INITIAL_TIMEOUT_MS, HERO_STORY_MS } = await instance()
    // Production's cold /games day reads: past the board's 1.5 s, inside the hero's 6 s.
    fake.delayMs = INITIAL_TIMEOUT_MS + 300
    const read = initialLastNight()
    const [board, hero] = await Promise.all([
      within(read, INITIAL_TIMEOUT_MS),
      within(read, HERO_STORY_MS),
    ])
    expect(board).toBeUndefined()
    expect(hero?.date).toBe('2026-11-25')
    expect(hero?.settled).toBe(true)
    // Asked once: the 11-25 day answered first, so no older day was needed from a second read.
    expect(fake.reads.filter((d) => d === '2026-11-25')).toHaveLength(1)
  }, 10_000)

  it('a request that stopped waiting leaves the answer to the next, with no second read', async () => {
    const { initialLastNight, within } = await instance()
    fake.delayMs = 300
    expect(await within(initialLastNight(), 50)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 400))
    expect((await within(initialLastNight(), 50))?.date).toBe('2026-11-25')
    expect(fake.reads.filter((d) => d === '2026-11-25')).toHaveLength(1)
  })

  it('a failed read is not kept, and is never "none": the next request reads again', async () => {
    const { initialLastNight } = await instance()
    fake.fail = true
    expect(await initialLastNight()).toBeUndefined()
    fake.fail = false
    expect((await initialLastNight())?.date).toBe('2026-11-25')
    expect(fake.reads.filter((d) => d === '2026-11-25')).toHaveLength(2)
  })
})

describe('a settled last night is kept across server instances (Next data cache)', () => {
  const keptKeys = () => [...fake.kept.keys()].filter((k) => k.includes('horagon-last-night-v1'))

  beforeEach(() => {
    fake.kept.clear()
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('HORAGON_LOCAL_UPSTREAM', '')
  })

  it('per ET night, under one versioned key, checked again every 60 s', async () => {
    const first = await instance()
    expect(fake.setup).toContainEqual({ keys: ['horagon-last-night-v1'], revalidate: 60 })
    expect((await first.initialLastNight())?.date).toBe('2026-11-25')
    expect(keptKeys()).toEqual([JSON.stringify([['horagon-last-night-v1'], ['2026-11-26']])])
    const reads = fake.reads.length
    // Another instance, cold: the kept night, with no read of its own.
    const second = await instance()
    const night = await second.initialLastNight()
    expect(night?.date).toBe('2026-11-25')
    expect(night?.rows.length).toBeGreaterThan(0)
    expect(fake.reads.length).toBe(reads)
  })

  it('never keeps a night that may still change, a failed read, or a value of the wrong shape', async () => {
    // One game still live: the night is told, but not kept across instances.
    fake.live = true
    const { initialLastNight } = await instance()
    const open = await initialLastNight()
    expect(open?.date).toBe('2026-11-25')
    expect(open?.settled).toBeUndefined()
    expect(keptKeys()).toEqual([])
    // A failed read: nothing kept, and nothing said about absence.
    fake.live = false
    fake.fail = true
    expect(await (await instance()).initialLastNight()).toBeUndefined()
    expect(keptKeys()).toEqual([])
    // A kept value that does not read back as a night is read again, never shown.
    fake.fail = false
    fake.kept.set(
      JSON.stringify([['horagon-last-night-v1'], ['2026-11-26']]),
      JSON.stringify({ date: '2026-11-25', rows: [{ id: 1 }], upsets: 0 }),
    )
    const before = fake.reads.length
    const again = await (await instance()).initialLastNight()
    expect(again?.date).toBe('2026-11-25')
    expect(again?.rows.every((r) => typeof r.id === 'string')).toBe(true)
    expect(fake.reads.length).toBeGreaterThan(before)
  })

  it('is off for the local gates, whose upstream changes its answers by scenario', async () => {
    vi.stubEnv('HORAGON_LOCAL_UPSTREAM', 'http://127.0.0.1:9')
    const { initialLastNight } = await instance()
    // The loopback upstream is down here: the read fails, nothing is kept, nothing throws.
    expect(await initialLastNight()).toBeUndefined()
    expect(keptKeys()).toEqual([])
  })
})
