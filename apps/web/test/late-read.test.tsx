// A late read on a first visit (the home proof strip, the /agent board): when the fresh read misses
// the page's wait, the page shows the last good snapshot with its read time, never the "not read in
// time" or "did not load" state while any good answer exists. A cold server instance starts from
// the snapshot kept in Next's data cache, shared by every instance. The age stays said: each
// snapshot carries its own `asOf`, drawn as "Read HH:MM UTC", with the date when not today's.
import { AgentsBoardSchema, type AgentsBoard as Board, type Proof, ProofSchema } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentsBoard } from '../components/agents-board'
import { ProofStrip } from '../components/proof-strip'
import { peekCache } from '../lib/server/peek'

const kept = vi.hoisted(() => ({
  // What Next's data cache answers for a key: by default a miss, so the loader runs.
  read: vi.fn(async (_key: string, load: () => Promise<unknown>) => load()),
}))

vi.mock('next/cache', () => ({
  unstable_cache: (load: () => Promise<unknown>, keys: string[]) => () =>
    kept.read(keys[0] as string, load),
}))

vi.mock('../lib/server/initial', async (actual) => ({
  ...(await actual<typeof import('../lib/server/initial')>()),
  loadProof: vi.fn(),
  loadAgents: vi.fn(),
}))

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const ASOF = Date.parse('2026-12-02T21:04:30Z') / 1000

const PROOF: Proof = ProofSchema.parse({
  asOf: ASOF,
  markets: { created: 61, final: 51 },
  nights: { count: 6, first: '2026-11-27', last: '2026-12-01' },
  txs: {
    total: 2_605,
    creates: 61,
    halts: 55,
    proposals: 52,
    finals: 51,
    recycles: 3,
    swaps: 2_383,
  },
  swaps: { referenceAgent: 2_200, fleet: 170, outsideAgents: 4, otherTeam: 6, bots: 1, fans: 2 },
  volumeUsdc: { total: '61234.5', agents: '61100', fans: '37.5' },
  fans: { wallets: 2 },
  agents: { trading: 7, fleet: 5, outside: 1 },
  tape: [],
})

const BOARD: Board = AgentsBoardSchema.parse({
  asOf: ASOF,
  method: 'brier-before-after-v1',
  agents: [
    {
      wallet: '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z',
      name: 'horagon:bot',
      kind: 'reference-agent',
      title: 'Reference agent',
      strategy: 'Trades toward our win model.',
      swaps: 2200,
      games: 31,
      volumeUsdc: '61000',
      firstTs: ASOF - 86_400,
      lastTs: ASOF - 60,
      calibration: { scored: 2, brierBefore: 0.342, brierAfter: 0.337 },
    },
  ],
})

/** A cold server instance: a fresh module graph and an empty process cache. */
async function coldInstance() {
  vi.resetModules()
  delete (globalThis as { __horagonProof?: unknown }).__horagonProof
  const api = await import('../lib/server/api')
  const initial = await import('../lib/server/initial')
  return { api, loadProof: vi.mocked(initial.loadProof), loadAgents: vi.mocked(initial.loadAgents) }
}

const never = <T,>() => new Promise<T>(() => {})
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('peekCache keeps the last good value for a late read', () => {
  it('last() holds a value past its stale age and through failed loads, and starts no load', async () => {
    let t = 0
    let answer: string | null = 'first'
    const load = vi.fn(async () => answer)
    const cache = peekCache(load, { freshMs: 10, staleMs: 100, failMs: 5, nowMs: () => t })
    expect(cache.last()).toBeNull()
    expect(load).not.toHaveBeenCalled()
    await cache.warm()
    expect(cache.last()).toBe('first')
    // Past the stale age peek() serves nothing, but the last good value is still there.
    t = 1_000
    answer = null
    expect(cache.peek()).toBeNull()
    await cache.warm()
    expect(cache.peek()).toBeNull()
    expect(cache.last()).toBe('first')
    const calls = load.mock.calls.length
    cache.last()
    expect(load).toHaveBeenCalledTimes(calls)
  })

  it('a value already old by its own read time is asked for again after failMs, not freshMs', async () => {
    let t = 1_000_000
    let asOf = 0
    const load = vi.fn(async () => ({ asOf }))
    const cache = peekCache(load, {
      freshMs: 60_000,
      staleMs: 600_000,
      failMs: 30_000,
      asOfMs: (v) => v.asOf,
      nowMs: () => t,
    })
    // A stale kept snapshot, read days ago, lands: still served, and checked again in 30 s.
    await cache.warm()
    expect(cache.peek()).toEqual({ asOf: 0 })
    t += 29_999
    cache.peek()
    expect(load).toHaveBeenCalledTimes(1)
    asOf = t + 1
    t += 1
    expect(cache.peek()).toEqual({ asOf: 0 })
    expect(load).toHaveBeenCalledTimes(2)
    await cache.warm()
    // The newer snapshot is fresh by its own time: the usual 60 s again.
    expect(cache.peek()).toEqual({ asOf: t })
    t += 59_999
    cache.peek()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('offer() holds a value read elsewhere, never an older one over a newer', () => {
    const t = 1_000
    const load = vi.fn(async () => null)
    const cache = peekCache<{ asOf: number }>(load, {
      freshMs: 60_000,
      staleMs: 600_000,
      failMs: 30_000,
      asOfMs: (v) => v.asOf,
      nowMs: () => t,
    })
    cache.offer({ asOf: 900 })
    expect(cache.last()).toEqual({ asOf: 900 })
    cache.offer({ asOf: 500 })
    expect(cache.last()).toEqual({ asOf: 900 })
    cache.offer({ asOf: 950 })
    expect(cache.peek()).toEqual({ asOf: 950 })
    expect(load).not.toHaveBeenCalled()
  })
})

describe('a late fresh read shows the last good snapshot (in process)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('the proof strip keeps its counts past the stale age when the new read is late or fails', async () => {
    const { api, loadProof } = await coldInstance()
    const { PROOF_STALE_MS } = await import('../lib/server/initial')
    vi.setSystemTime((ASOF + 30) * 1000)
    loadProof.mockResolvedValueOnce(PROOF)
    expect(await api.proofWithin(50)).toEqual(PROOF)

    // Hours later the held counts are past their stale age, and the next read hangs.
    vi.setSystemTime((ASOF + 30) * 1000 + PROOF_STALE_MS + 1)
    loadProof.mockImplementation(never)
    expect(api.peekProof()).toBeNull()
    const late = await api.proofWithin(5)
    expect(late).toEqual(PROOF)

    // Rendered a day later, the strip dates the snapshot instead of saying "not read in time".
    const html = renderToStaticMarkup(<ProofStrip proof={late} now={ASOF + 86_400} />)
    expect(html).toContain('data-proof-strip="count"')
    expect(textOf(html)).toContain('Read Dec 2 21:04 UTC')
    expect(textOf(html)).not.toContain('not read in time')
  })

  it('a failed read never replaces the last good counts', async () => {
    const { api, loadProof } = await coldInstance()
    const { PROOF_STALE_MS } = await import('../lib/server/initial')
    vi.setSystemTime(ASOF * 1000)
    loadProof.mockResolvedValueOnce(PROOF)
    await api.proofWithin(50)
    vi.setSystemTime(ASOF * 1000 + PROOF_STALE_MS + 1)
    loadProof.mockResolvedValue(null)
    expect(await api.proofWithin(50)).toEqual(PROOF)
  })

  it('with no count ever read, the strip still says so honestly', async () => {
    const { api, loadProof } = await coldInstance()
    loadProof.mockImplementation(never)
    expect(await api.proofWithin(5)).toBeNull()
  })

  it('the /agent board keeps its last board past the stale age when the new read is late', async () => {
    const { api, loadAgents } = await coldInstance()
    const { AGENTS_STALE_MS } = await import('../lib/server/initial')
    vi.setSystemTime(ASOF * 1000)
    loadAgents.mockResolvedValueOnce(BOARD)
    expect(await api.initialAgents(50)).toEqual(BOARD)
    vi.setSystemTime(ASOF * 1000 + AGENTS_STALE_MS + 1)
    loadAgents.mockImplementation(never)
    expect(await api.initialAgents(5)).toEqual(BOARD)
    // A late read with nothing ever held is the only "did not load" state.
    const cold = await coldInstance()
    cold.loadAgents.mockImplementation(never)
    expect(await cold.api.initialAgents(5)).toBeUndefined()
  })
})

describe('a cold instance starts from the snapshot kept across instances', () => {
  const runtime = process.env.NEXT_RUNTIME
  beforeEach(() => {
    process.env.NEXT_RUNTIME = 'nodejs'
  })
  afterEach(() => {
    if (runtime === undefined) delete process.env.NEXT_RUNTIME
    else process.env.NEXT_RUNTIME = runtime
    kept.read.mockReset()
    kept.read.mockImplementation(async (_key, load) => load())
  })

  it('serves the kept proof and board at once, with no database read waited for', async () => {
    const { api, loadProof, loadAgents } = await coldInstance()
    loadProof.mockImplementation(never)
    loadAgents.mockImplementation(never)
    // As JSON, the way the data cache hands it back.
    kept.read.mockImplementation(async (key) =>
      JSON.parse(JSON.stringify(key === 'horagon-proof-v1' ? PROOF : BOARD)),
    )
    expect(await api.proofWithin(50)).toEqual(PROOF)
    expect(await api.initialAgents(50)).toEqual(BOARD)
    expect(loadProof).not.toHaveBeenCalled()
    expect(loadAgents).not.toHaveBeenCalled()
    expect(kept.read.mock.calls.map((c) => c[0]).sort()).toEqual([
      'horagon-agents-v1',
      'horagon-proof-v1',
    ])
  })

  it('a miss reads once through the cache and keeps the answer', async () => {
    const { api, loadProof } = await coldInstance()
    loadProof.mockResolvedValue(PROOF)
    expect(await api.proofWithin(50)).toEqual(PROOF)
    expect(loadProof).toHaveBeenCalledTimes(1)
  })

  it('a kept answer that fails its schema, or a cache that errs, falls back to a direct read', async () => {
    const bad = await coldInstance()
    bad.loadProof.mockResolvedValue(PROOF)
    kept.read.mockResolvedValue({ asOf: 'not a time' })
    expect(await bad.api.proofWithin(50)).toEqual(PROOF)
    expect(bad.loadProof).toHaveBeenCalledTimes(1)

    const down = await coldInstance()
    down.loadAgents.mockResolvedValue(BOARD)
    kept.read.mockRejectedValue(new Error('Invariant: incrementalCache missing'))
    expect(await down.api.initialAgents(50)).toEqual(BOARD)
    expect(down.loadAgents).toHaveBeenCalledTimes(1)
  })

  it('the first visit after the start warm-up gets the kept proof, not the cold database', async () => {
    const { api, loadProof } = await coldInstance()
    loadProof.mockImplementation(never)
    // At server start (instrumentation.ts) no request runs yet: the data cache is not ready, so
    // the warm-up reads the cold database directly. Inside the first request it answers.
    kept.read.mockRejectedValueOnce(new Error('Invariant: incrementalCache missing'))
    kept.read.mockImplementation(async () => JSON.parse(JSON.stringify(PROOF)))
    void api.warmProof()
    await settle()
    expect(loadProof).toHaveBeenCalledTimes(1)
    expect(await api.proofWithin(50)).toEqual(PROOF)
    // Held for the next visitor too, while the warm-up's direct read is still out.
    expect(api.peekProof()).toEqual(PROOF)
    expect(loadProof).toHaveBeenCalledTimes(1)
  })

  it('without a warm-up in flight, a page joins the one read and asks nothing more', async () => {
    const { api, loadProof } = await coldInstance()
    loadProof.mockResolvedValue(PROOF)
    void api.warmProof()
    await settle()
    await settle()
    const asked = kept.read.mock.calls.length
    expect(await api.proofWithin(50)).toEqual(PROOF)
    expect(kept.read).toHaveBeenCalledTimes(asked)
  })

  it('in the 30 s after a failed warm-up, a page still gets the kept proof', async () => {
    const { api, loadProof } = await coldInstance()
    // The warm-up at server start: no data cache yet, so it reads the database directly, and that
    // read fails (a cold or busy database). The failure is remembered for PROOF_FAIL_MS.
    kept.read.mockRejectedValueOnce(new Error('Invariant: incrementalCache missing'))
    loadProof.mockResolvedValueOnce(null)
    await api.warmProof()
    expect(loadProof).toHaveBeenCalledTimes(1)
    // The first visitor's request: the data cache holds the last kept counts.
    kept.read.mockImplementation(async () => JSON.parse(JSON.stringify(PROOF)))
    expect(await api.proofWithin(50)).toEqual(PROOF)
    expect(api.peekProof()).toEqual(PROOF)
    expect(loadProof).toHaveBeenCalledTimes(1)
  })

  it('a failed read keeps nothing and is not read twice', async () => {
    const { api, loadProof } = await coldInstance()
    loadProof.mockResolvedValue(null)
    expect(await api.proofWithin(50)).toBeNull()
    await settle()
    expect(loadProof).toHaveBeenCalledTimes(1)
  })
})

describe('the /agent board dates its read', () => {
  it('says when the board was read, with the date when it is not today (UTC)', () => {
    const today = textOf(renderToStaticMarkup(<AgentsBoard board={BOARD} now={ASOF + 60} />))
    expect(today.startsWith('Read 21:04 UTC')).toBe(true)
    const html = renderToStaticMarkup(<AgentsBoard board={BOARD} now={ASOF + 86_400} />)
    expect(html).toContain('data-agents-read')
    expect(textOf(html)).toContain('Read Dec 2 21:04 UTC')
    // No board ever read: the honest not-loaded state, with no read time.
    expect(renderToStaticMarkup(<AgentsBoard board={undefined} />)).not.toContain(
      'data-agents-read',
    )
  })
})
