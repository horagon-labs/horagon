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
