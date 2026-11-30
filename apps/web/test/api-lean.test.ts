// The lean client of `/` (lib/api-lean.ts, first screen v2 S3) against the SDK's own zod schemas,
// which stay the contract. Each guard must give zod's verdict and zod's value on the saved API
// captures (ET 11-27 as served before tip-off and after the finals, ET 11-25, the Practice 404)
// and on every one-field break of them; each call must make HoragonClient's request and end in
// HoragonClient's answer or error, retries included.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  type Game,
  GameSchema,
  type PositionsResponse,
  PositionsResponseSchema,
  type PracticeResponse,
  PracticeResponseSchema,
} from '@horagon/sdk'
import { HoragonClient } from '@horagon/sdk/client'
import { isHoragonError } from '@horagon/sdk/errors'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { leanApi, parseGames, parsePositions, parsePractice } from '../lib/api-lean'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const json = (...p: string[]) => JSON.parse(readFileSync(join(...p), 'utf8'))
const api = (name: string) => json(import.meta.dirname, 'fixtures', 'api', name)
const night = (date: string) => json(ROOT, 'tests', 'fixtures', 'nights', `${date}.json`)

/** GET /games?date=2026-11-27 as served at 15:51Z, before the first tip-off (no market yet). */
const PRETIP_1127: Game[] = api('games-2026-11-27-pretip.json').games
/** The same night as served after its finals, every game with its winner market. */
const FINAL_1127: Game[] = night('2026-11-27').games
const FINAL_1125: Game[] = night('2026-11-25').games
/** GET /practice while FLAG_PRACTICE was off: a problem+json 404. */
const PRACTICE_OFF = api('practice-off.json')

const final = FINAL_1127.find((g) => g.markets.length > 0) as Game
const market = final.markets[0] as Game['markets'][number]

/** Positions on the captured markets (no positions capture exists; every value is the SDK's). */
const POSITIONS: PositionsResponse[] = [
  { wallet: market.pubkey, usdcBalance: '1000', positions: [] },
  { wallet: market.pubkey, usdcBalance: null, positions: [], nights: 2 },
  {
    wallet: market.pubkey,
    usdcBalance: '493.74',
    positions: FINAL_1127.flatMap((g) =>
      g.markets.map((m) => ({
        market: m.pubkey,
        gameId: g.id,
        kind: m.kind,
        side: m.outcome === 'yes' ? ('home' as const) : ('away' as const),
        shares: '14.1',
        costUsdc: '10',
        valueUsdc: '14.1',
        pnlUsdc: '-0.857',
        price: m.price,
        marketStatus: m.status,
        outcome: m.outcome,
        claimable: m.status === 'finalized',
      })),
    ),
  },
]

const PRACTICE: PracticeResponse[] = [
  {
    current: { ...final, league: 'PRACTICE', status: 'live' },
    nextAt: 1_795_834_800,
    counterparty: 'agent',
  },
  { current: null, nextAt: null, counterparty: 'none' },
]

/** Every one-field break of `value`: each leaf and each object swapped for a wrong value. */
function breaks(value: unknown): unknown[] {
  const wrong: unknown[] = [null, undefined, 'x', '', -1, 1.5, 2, 1e21, true, [], {}, '0x1', ' 1']
  const out: unknown[] = []
  const walk = (node: unknown, set: (v: unknown) => unknown) => {
    for (const w of wrong) out.push(set(w))
    if (Array.isArray(node)) {
      node.forEach((child, i) => {
        walk(child, (v) => set(node.map((c, j) => (j === i ? v : c))))
      })
      out.push(set([...node, 'extra']))
    } else if (typeof node === 'object' && node !== null) {
      const rec = node as Record<string, unknown>
      for (const k of Object.keys(rec)) walk(rec[k], (v) => set({ ...rec, [k]: v }))
      // An unknown key: zod drops it, so the guard must too.
      out.push(set({ ...rec, unknownKey: 1 }))
    }
  }
  walk(value, (v) => v)
  return out
}

/** The guard's verdict and value next to zod's, for one body. */
function same<T>(schema: z.ZodType<T>, guard: (v: unknown, p: string) => T, body: unknown) {
  const z = schema.safeParse(body)
  let lean: { ok: true; value: T } | { ok: false }
  try {
    lean = { ok: true, value: guard(body, '') }
  } catch {
    lean = { ok: false }
  }
  expect(lean.ok, JSON.stringify(body)?.slice(0, 300)).toBe(z.success)
  if (lean.ok && z.success) expect(lean.value).toStrictEqual(z.data)
  return lean.ok
}

describe('the guards give zod’s verdict and value (S3)', () => {
  it('accept the saved ET 11-27 captures, before tip-off and after the finals, and ET 11-25', () => {
    for (const games of [PRETIP_1127, FINAL_1127, FINAL_1125]) {
      expect(games.length).toBeGreaterThan(0)
      expect(same(GameSchema.array(), parseGames, games)).toBe(true)
    }
    // The finals carry markets, so the market rules ran on real rows too.
    expect(FINAL_1127.filter((g) => g.markets.length > 0).length).toBe(11)
  })

  it('accept positions and Practice bodies built from the captured markets', () => {
    for (const body of POSITIONS)
      expect(same(PositionsResponseSchema, parsePositions, body)).toBe(true)
    for (const body of PRACTICE)
      expect(same(PracticeResponseSchema, parsePractice, body)).toBe(true)
  })

  it('reject a malformed body', () => {
    const game = PRETIP_1127[0] as Game
    for (const bad of [
      null,
      {},
      [{ ...game, homeScore: '0' }],
      [{ ...game, scheduledTipoff: '2026-11-28 00:00' }],
      [{ ...game, scheduledTipoff: '2026-02-30T00:00:00.000Z' }],
      [{ ...game, modelProb: 1.2 }],
      [{ ...game, markets: [{ ...market, pubkey: 'not-a-key' }] }],
      [{ ...game, id: undefined }],
    ]) {
      expect(same(GameSchema.array(), parseGames, bad)).toBe(false)
    }
    expect(
      same(PositionsResponseSchema, parsePositions, { ...POSITIONS[0], usdcBalance: 12 }),
    ).toBe(false)
    expect(same(PracticeResponseSchema, parsePractice, { current: null, nextAt: null })).toBe(false)
  })

  it('agree with zod on every one-field break of the captures', () => {
    let rejected = 0
    const run = <T>(schema: z.ZodType<T>, guard: (v: unknown, p: string) => T, base: unknown) => {
      for (const body of breaks(base)) if (!same(schema, guard, body)) rejected++
    }
    run(GameSchema.array(), parseGames, PRETIP_1127.slice(0, 2))
    run(GameSchema.array(), parseGames, FINAL_1127.slice(0, 2))
    run(PositionsResponseSchema, parsePositions, {
      ...POSITIONS[2],
      positions: POSITIONS[2]?.positions.slice(0, 2),
      nights: 3,
    })
    run(PracticeResponseSchema, parsePractice, PRACTICE[0])
    // Most breaks are refused: the walk really breaks things.
    expect(rejected).toBeGreaterThan(1_000)
  })
})

type Answer = { status: number; body: string; headers?: Record<string, string> }
const ok = (body: unknown): Answer => ({ status: 200, body: JSON.stringify(body) })
const problem = (body: unknown, status: number, headers?: Record<string, string>): Answer => ({
  status,
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/problem+json', ...headers },
})

/** Runs `call` against a fetch that answers `answers` in turn; returns its result and requests. */
interface Outcome<T> {
  value?: T
  error?: { code: string; message: string; hint?: string; retryAfterSecs?: number; sig: unknown }
  seen: Array<{ url: string; init: RequestInit | undefined }>
}

async function against<T>(
  answers: (Answer | 'offline')[],
  call: () => Promise<T>,
): Promise<Outcome<T>> {
  const seen: Array<{ url: string; init: RequestInit | undefined }> = []
  let i = 0
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    seen.push({ url: String(input), init })
    const a = answers[Math.min(i++, answers.length - 1)] as Answer | 'offline'
    if (a === 'offline') throw new TypeError('Failed to fetch')
    return new Response(a.body, { status: a.status, headers: a.headers })
  })
  try {
    const value = await call()
    return { value, seen }
  } catch (err) {
    if (!isHoragonError(err)) throw err
    const sig = (err as { signature?: unknown }).signature
    return {
      error: {
        code: err.code,
        message: err.message,
        hint: err.hint,
        retryAfterSecs: err.retryAfterSecs,
        sig,
      },
      seen,
    }
  } finally {
    vi.unstubAllGlobals()
  }
}

const full = () => new HoragonClient({ baseUrl: '/api/v1', retries: 1 })
const fullBoard = () => new HoragonClient({ baseUrl: '/api/v1', retries: 1, cache: 'no-cache' })

/** The lean call and HoragonClient's, over the same answers: the same outcome and requests. */
async function sameAsClient<T>(
  answers: (Answer | 'offline')[],
  lean: () => Promise<T>,
  client: () => Promise<T>,
) {
  const a = await against(answers, lean)
  const b = await against(answers, client)
  expect(a.seen.length).toBe(b.seen.length)
  a.seen.forEach((s, i) => {
    const c = b.seen[i]
    expect(s.url).toBe(c?.url)
    expect(s.init?.method).toBe(c?.init?.method)
    expect(s.init?.headers).toEqual(c?.init?.headers)
    expect(s.init?.cache).toBe(c?.init?.cache)
    expect(s.init?.signal).toBeInstanceOf(AbortSignal)
  })
  expect('value' in a ? a.value : a.error).toStrictEqual('value' in b ? b.value : b.error)
  return a
}

describe('each call makes HoragonClient’s request and ends in its answer (S3)', () => {
  afterEach(() => vi.unstubAllGlobals())
  const games = { games: FINAL_1127 }

  it('the board: the same /games request, asking the server first (no-cache), the same games', async () => {
    const r = await sameAsClient([ok(games)], leanApi.games, () => fullBoard().games.list())
    expect(r.seen[0]?.url).toBe('/api/v1/games')
    expect(r.seen[0]?.init?.cache).toBe('no-cache')
    expect('value' in r && r.value).toHaveLength(11)
  })

  it('the wallet and Practice: the same requests, with fetch’s default cache', async () => {
    const wallet = market.pubkey
    const p = await sameAsClient(
      [ok(POSITIONS[2])],
      () => leanApi.portfolio(wallet),
      () => full().portfolio(wallet),
    )
    expect(p.seen[0]?.url).toBe(`/api/v1/positions/${wallet}`)
    expect(p.seen[0]?.init).not.toHaveProperty('cache')
    const q = await sameAsClient([ok(PRACTICE[0])], leanApi.practice, () => full().practice())
    expect(q.seen[0]?.url).toBe('/api/v1/practice')
  })

  it('a problem+json answer: the same code, words, hint and Retry-After, never retried', async () => {
    const off = await sameAsClient([problem(PRACTICE_OFF, 404)], leanApi.practice, () =>
      full().practice(),
    )
    expect(off.error?.code).toBe('NOT_FOUND')
    expect(off.seen).toHaveLength(1)
    const limited = await sameAsClient(
      [
        problem(
          { ...PRACTICE_OFF, status: 429, code: 'RATE_LIMITED', detail: 'Too many requests.' },
          429,
          { 'retry-after': '7' },
        ),
      ],
      leanApi.games,
      () => fullBoard().games.list(),
    )
    expect(limited.error?.retryAfterSecs).toBe(7)
  })

  it('a bare error status maps to the same code; a 5xx and a lost answer are retried once', async () => {
    for (const status of [400, 404, 429, 500, 503]) {
      await sameAsClient([{ status, body: '<html>' }], leanApi.practice, () => full().practice())
    }
    const back = await sameAsClient(['offline', ok(games)], leanApi.games, () =>
      fullBoard().games.list(),
    )
    expect(back.seen).toHaveLength(2)
    const down = await sameAsClient(['offline'], leanApi.games, () => fullBoard().games.list())
    expect(down.error?.code).toBe('NETWORK')
    expect(down.seen).toHaveLength(2)
    await sameAsClient([{ status: 200, body: 'not json' }, ok(games)], leanApi.games, () =>
      fullBoard().games.list(),
    )
  })

  it('a body of the wrong shape: a NETWORK error with the version-skew hint, not retried', async () => {
    const bent = { games: [{ ...FINAL_1127[0], homeScore: '105' }] }
    const lean = await against([ok(bent)], leanApi.games)
    const sdk = await against([ok(bent)], () => fullBoard().games.list())
    expect(lean.seen).toHaveLength(1)
    expect(sdk.seen).toHaveLength(1)
    const l = 'error' in lean ? lean.error : undefined
    const s = 'error' in sdk ? sdk.error : undefined
    expect(l?.code).toBe('NETWORK')
    expect(l?.hint).toBe(s?.hint)
    // The words name the field where zod names its rule; both start the same way.
    expect(l?.message).toBe(
      '/games: unexpected response shape (games[0].homeScore: expected an integer)',
    )
    expect(s?.message).toMatch(/^\/games: unexpected response shape \(/)
    // No `games` member at all: the same words from both.
    await sameAsClient([ok(null)], leanApi.games, () => fullBoard().games.list())
    for (const body of [[], null, { current: null }]) {
      const a = await against([ok(body)], leanApi.practice)
      const b = await against([ok(body)], () => full().practice())
      expect(a.error?.code).toBe('NETWORK')
      expect([a.error?.code, a.error?.hint]).toEqual([b.error?.code, b.error?.hint])
      expect(a.seen).toHaveLength(1)
    }
  })
})
