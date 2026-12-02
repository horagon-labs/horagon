// The game screen's lean reads (lib/api-lean-game.ts, first screen v2 S5) against the SDK's own
// zod schemas, which stay the contract. Each guard must give zod's verdict and zod's value on the
// saved ET 11-27 and ET 11-25 captures (GET /games/{id} and /games/{id}/history as served after
// the finals) and on every one-field break of them; each call must make HoragonClient's request
// and end in HoragonClient's answer or error. The captures keep each game's results and who
// traded it, and its history in a compact form (tests/fixtures/nights/<date>.json): the bodies are
// rebuilt from them as the API served them. The captures predate the agent's cap fields (S8), so
// those are added as the API serves a game whose agent stayed within its caps (null), plus one
// body where it reached them.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  type ClutchEvent,
  type Game,
  type GameActivity,
  type GameDetail,
  GameDetailSchema,
  type GameHistory,
  HistorySchema,
  type MarketState,
  MarketStateSchema,
  type Quote,
  QuoteSchema,
  type Resolution,
  SWAP_DIRECTIONS,
} from '@horagon/sdk'
import { HoragonClient } from '@horagon/sdk/client'
import { isHoragonError } from '@horagon/sdk/errors'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import {
  leanGameApi,
  parseGameDetail,
  parseHistory,
  parseMarketState,
  parseQuote,
} from '../lib/api-lean-game'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')

interface RawNight {
  games: Game[]
  details: Record<string, { resolutions: Resolution[]; activity?: GameActivity }>
  history: Record<
    string,
    {
      snapshots: Array<[number, number, number, number, number | null, number | null]>
      prices: Record<string, Array<[number, number]>>
    }
  >
}

const night = (date: string): RawNight =>
  JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'nights', `${date}.json`), 'utf8'))

/** GET /games/{id} as served: the game, its rules (not captured: none), results and activity. */
function details(n: RawNight): GameDetail[] {
  return n.games.flatMap((g) => {
    const d = n.details[g.id]
    if (!d?.activity) return []
    const raw = d.activity.agent
    const agent = { ...raw, cappedAt: raw.cappedAt ?? null, capKind: raw.capKind ?? null }
    return [{ ...g, rules: [], resolutions: d.resolutions, activity: { ...d.activity, agent } }]
  })
}

/** GET /games/{id}/history as served, from the compact capture. */
function histories(n: RawNight): GameHistory[] {
  return Object.entries(n.history).map(([gameId, h]) => ({
    gameId,
    snapshots: h.snapshots.map(([ts, homeScore, awayScore, period, clockSecs, modelProb]) => ({
      ts,
      homeScore,
      awayScore,
      period,
      clockSecs,
      modelProb,
    })),
    prices: Object.entries(h.prices).flatMap(([market, rows]) =>
      rows.map(([ts, price]) => ({ market, ts, price })),
    ),
  }))
}

const N1127 = night('2026-11-27')
const N1125 = night('2026-11-25')
const DETAILS = [...details(N1127), ...details(N1125)]
const HISTORIES = [...histories(N1127), ...histories(N1125)]
const detail = DETAILS[0] as GameDetail
const winner = detail.markets[0] as Game['markets'][number]
const resolution = detail.resolutions[0] as Resolution

/** A market's state from the captured market: its keys and times are the capture's own. */
const MARKET: MarketState = {
  pubkey: winner.pubkey,
  gameId: detail.id,
  kind: winner.kind,
  status: winner.status,
  authority: resolution.gameMarket,
  collateralMint: resolution.gameMarket,
  yesMint: winner.pubkey,
  noMint: resolution.gameMarket,
  startTs: winner.endTs - 14_400,
  endTs: winner.endTs,
  now: winner.priceTs ?? winner.endTs,
  price: winner.price ?? 0.5,
  liquidityUsdc: winner.seedUsdc,
  resolved: winner.outcome !== null,
  winningSide: winner.outcome,
  externalLp: resolution.externalLp,
}

/** A quote at the captured market's price, every direction the SDK knows. */
const QUOTES: Quote[] = SWAP_DIRECTIONS.map((direction) => ({
  direction,
  amountIn: '10',
  amountOut: '15.8',
  minOut: '15.484',
  feeUsdc: '0.2',
  avgPrice: 0.633,
  priceBefore: winner.price ?? 0.5,
  priceAfter: 0.627,
  priceImpactBps: 70,
  now: winner.priceTs ?? winner.endTs,
}))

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

/** A captured game where one outside agent sent one of the `others` swaps. */
const withOutsideAgent = (() => {
  const a = detail.activity
  const lastTs = a.lastFanTradeTs ?? a.lastAgentTradeTs ?? 1_764_000_000
  const outsideAgents = {
    swaps: 1,
    wallets: 1,
    volumeUsdc: '1.5',
    agents: [{ name: 'kit-sample', wallet: a.agent.wallet, swaps: 1, volumeUsdc: '1.5', lastTs }],
  }
  return { ...detail, activity: { ...a, outsideAgents } }
})()

/** The same game with its Tape's ticks (M4): one move per winner-market swap, by who sent it. */
const withMoves = (() => {
  const a = detail.activity
  const at = a.lastFanTradeTs ?? a.lastAgentTradeTs ?? 1_764_000_000
  const moves = [
    { ts: at - 60, by: 'agent' as const },
    { ts: at - 30, by: 'fan' as const },
    { ts: at, by: 'other' as const },
  ]
  return { ...detail, activity: { ...a, moves } }
})()

/** The Clutch Window's team liquidity (docs/clutch-window.md 8.1, 11.3), active at Q4 4:51. */
const CLUTCH: ClutchEvent = {
  state: 'active',
  skipReason: null,
  detectedAt: 1_764_300_000,
  period: 4,
  clockSecs: 291,
  homeScore: 99,
  awayScore: 101,
  amountUsdc: '1000',
  spentUsdc: '1001',
  lpWallet: detail.activity.agent.wallet,
  depositSig: '3'.repeat(88),
  depositedAt: 1_764_300_004,
  depth: {
    probeUsdc: '10',
    impactBeforeBps: 240,
    impactAfterBps: 90,
    clean: true,
    measuredAt: 1_764_300_004,
  },
  withdrawSig: null,
  withdrawnAt: null,
  withdrawPath: null,
  withdrawLagSecs: null,
  withdrawRefused: false,
  collectSig: null,
  collectedUsdc: null,
}

/** One capture per state and per withdraw path, the way the API maps each row. */
const CLUTCHES: ClutchEvent[] = [
  CLUTCH,
  { ...CLUTCH, depth: { ...(CLUTCH.depth as NonNullable<ClutchEvent['depth']>), clean: false } },
  { ...CLUTCH, depth: null },
  ...(['halt', 'cli', 'ops', 'horn', 'watcher', 'split', 'late'] as const).map((withdrawPath) => ({
    ...CLUTCH,
    state: 'withdrawn' as const,
    withdrawSig: '4'.repeat(88),
    withdrawnAt: 1_764_300_400,
    withdrawPath,
    withdrawLagSecs: withdrawPath === 'halt' ? null : 6,
  })),
  { ...CLUTCH, state: 'withdrawn', withdrawRefused: true },
  {
    ...CLUTCH,
    state: 'collected',
    withdrawSig: '4'.repeat(88),
    withdrawnAt: 1_764_300_400,
    withdrawPath: 'halt',
    collectSig: '5'.repeat(88),
    collectedUsdc: '812.4',
  },
  ...(['balance', 'sol', 'dry-run'] as const).map((skipReason) => ({
    ...CLUTCH,
    state: 'skipped' as const,
    skipReason,
    spentUsdc: null,
    depositSig: null,
    depositedAt: null,
    depth: null,
  })),
  { ...CLUTCH, state: 'failed', spentUsdc: null, depositSig: null, depositedAt: null, depth: null },
]
const withClutch = { ...detail, clutch: CLUTCH }

describe('the game screen’s guards give zod’s verdict and value (S5)', () => {
  it('accept the saved ET 11-27 and ET 11-25 games, results and who traded them', () => {
    expect(DETAILS.length).toBeGreaterThanOrEqual(11)
    for (const d of DETAILS) expect(same(GameDetailSchema, parseGameDetail, d)).toBe(true)
    // Every result signature is in the captures, so those rules ran on real rows.
    expect(DETAILS.some((d) => d.resolutions.some((r) => r.recycleSig !== null))).toBe(true)
    // The agent at its cap: its last trade's time, and the kind of cap it met.
    const capped = DETAILS.find((d) => d.activity.lastAgentTradeTs !== null) as GameDetail
    const at = capped.activity.lastAgentTradeTs as number
    const agent = { ...capped.activity.agent, cappedAt: at, capKind: 'budget' as const }
    expect(
      same(GameDetailSchema, parseGameDetail, {
        ...capped,
        activity: { ...capped.activity, agent },
      }),
    ).toBe(true)
    // A rule list is text.
    expect(same(GameDetailSchema, parseGameDetail, { ...detail, rules: ['One rule.'] })).toBe(true)
    // An outside agent traded the game (the agent kit's memo): its part of `others`, kept whole.
    expect(same(GameDetailSchema, parseGameDetail, withOutsideAgent)).toBe(true)
    // Who moved the price (M4): the guard keeps every move, so the Tape keeps its ticks.
    expect(same(GameDetailSchema, parseGameDetail, withMoves)).toBe(true)
    expect(parseGameDetail(withMoves, '').activity.moves).toEqual(withMoves.activity.moves)
    // A capped list (GAME_MOVES_MAX) names how many older moves it left out, the same both ways.
    const omitted = { ...withMoves, activity: { ...withMoves.activity, movesOmitted: 25 } }
    expect(same(GameDetailSchema, parseGameDetail, omitted)).toBe(true)
    expect(parseGameDetail(omitted, '').activity.movesOmitted).toBe(25)
    for (const bad of [0, -1, 2.5]) {
      const wrong = { ...withMoves, activity: { ...withMoves.activity, movesOmitted: bad } }
      // Both reject it alike (same() checks they agree).
      expect(same(GameDetailSchema, parseGameDetail, wrong), String(bad)).toBe(false)
    }
    // Team liquidity (docs/clutch-window.md 11.3): absent on older builds, null, and each state.
    expect(same(GameDetailSchema, parseGameDetail, { ...detail, clutch: null })).toBe(true)
    expect(parseGameDetail({ ...detail, clutch: null }, '').clutch).toBeNull()
    expect('clutch' in parseGameDetail(detail, '')).toBe(false)
    for (const clutch of CLUTCHES) {
      expect(same(GameDetailSchema, parseGameDetail, { ...detail, clutch })).toBe(true)
    }
  })

  it('accept the saved histories, every snapshot and price of both nights', () => {
    expect(HISTORIES.length).toBeGreaterThanOrEqual(11)
    for (const h of HISTORIES) expect(same(HistorySchema, parseHistory, h)).toBe(true)
    expect(HISTORIES.reduce((n, h) => n + h.snapshots.length, 0)).toBeGreaterThan(1_000)
  })

  it('accept a market state and the quotes built on the captured market', () => {
    expect(same(MarketStateSchema, parseMarketState, MARKET)).toBe(true)
    for (const q of QUOTES) expect(same(QuoteSchema, parseQuote, q)).toBe(true)
  })

  it('reject a malformed body', () => {
    for (const bad of [
      null,
      [],
      { ...detail, rules: [1] },
      { ...detail, resolutions: [{ ...resolution, evidenceHash: 'A'.repeat(64) }] },
      {
        ...detail,
        activity: { ...detail.activity, agent: { ...detail.activity.agent, capKind: 'x' } },
      },
      { ...detail, activity: undefined },
    ]) {
      expect(same(GameDetailSchema, parseGameDetail, bad)).toBe(false)
    }
    const h = HISTORIES[0] as GameHistory
    expect(same(HistorySchema, parseHistory, { ...h, prices: [{ ts: 1, price: 0.5 }] })).toBe(false)
    expect(same(MarketStateSchema, parseMarketState, { ...MARKET, price: 1.01 })).toBe(false)
    expect(same(QuoteSchema, parseQuote, { ...QUOTES[0], direction: 'sideways' })).toBe(false)
    expect(same(QuoteSchema, parseQuote, { ...QUOTES[0], avgPrice: Number.NaN })).toBe(false)
  })

  it('agree with zod on every one-field break of the captures', () => {
    let rejected = 0
    const run = <T>(schema: z.ZodType<T>, guard: (v: unknown, p: string) => T, base: unknown) => {
      for (const body of breaks(base)) if (!same(schema, guard, body)) rejected++
    }
    run(GameDetailSchema, parseGameDetail, { ...detail, rules: ['One rule.'] })
    run(GameDetailSchema, parseGameDetail, withOutsideAgent)
    run(GameDetailSchema, parseGameDetail, withMoves)
    run(GameDetailSchema, parseGameDetail, withClutch)
    run(GameDetailSchema, parseGameDetail, { ...withClutch, clutch: CLUTCHES.at(-2) })
    const h = HISTORIES[0] as GameHistory
    run(HistorySchema, parseHistory, {
      ...h,
      snapshots: h.snapshots.slice(0, 2),
      prices: h.prices.slice(0, 2),
    })
    run(MarketStateSchema, parseMarketState, MARKET)
    run(QuoteSchema, parseQuote, QUOTES[0])
    expect(rejected).toBeGreaterThan(1_000)
  })
})

type Answer = { status: number; body: string; headers?: Record<string, string> }
const ok = (body: unknown, headers?: Record<string, string>): Answer => ({
  status: 200,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  headers,
})

interface Outcome<T> {
  value?: T
  error?: { code: string; message: string; hint?: string }
  seen: Array<{ url: string; init: RequestInit | undefined }>
}

async function against<T>(answers: (Answer | 'offline')[], call: () => Promise<T>) {
  const seen: Outcome<T>['seen'] = []
  let i = 0
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    seen.push({ url: String(input), init })
    const a = answers[Math.min(i++, answers.length - 1)] as Answer | 'offline'
    if (a === 'offline') throw new TypeError('Failed to fetch')
    return new Response(a.body, { status: a.status, headers: a.headers })
  })
  try {
    return { value: await call(), seen } as Outcome<T>
  } catch (err) {
    if (!isHoragonError(err)) throw err
    return { error: { code: err.code, message: err.message, hint: err.hint }, seen } as Outcome<T>
  } finally {
    vi.unstubAllGlobals()
  }
}

const full = () => new HoragonClient({ baseUrl: '/api/v1', retries: 1 })

/** The lean call and HoragonClient's, over the same answers: the same outcome and requests. */
async function sameAsClient<T>(
  answers: (Answer | 'offline')[],
  lean: () => Promise<T>,
  client: () => Promise<T>,
) {
  const a = await against(answers, lean)
  const b = await against(answers, client)
  expect(a.seen.map((s) => s.url)).toEqual(b.seen.map((s) => s.url))
  a.seen.forEach((s, i) => {
    expect(s.init?.method).toBe(b.seen[i]?.init?.method)
    expect(s.init?.headers).toEqual(b.seen[i]?.init?.headers)
    expect(s.init?.cache).toBe(b.seen[i]?.init?.cache)
  })
  expect(a.error ?? a.value).toStrictEqual(b.error ?? b.value)
  return a
}

describe('each game read makes HoragonClient’s request and ends in its answer (S5)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('the game, its history and its market', async () => {
    const g = await sameAsClient(
      [ok(detail)],
      () => leanGameApi.game(detail.id),
      () => full().games.get(detail.id),
    )
    expect(g.seen[0]?.url).toBe(`/api/v1/games/${detail.id}`)
    const h = HISTORIES[0] as GameHistory
    const hr = await sameAsClient(
      [ok(h)],
      () => leanGameApi.history(h.gameId),
      () => full().games.history(h.gameId),
    )
    expect(hr.seen[0]?.url).toBe(`/api/v1/games/${h.gameId}/history`)
    await sameAsClient(
      [ok(MARKET)],
      () => leanGameApi.market(MARKET.pubkey),
      () => full().markets.get(MARKET.pubkey),
    )
  })

  it('the quote: the same query string, the same quote', async () => {
    const req = {
      market: winner.pubkey,
      side: 'away' as const,
      action: 'buy' as const,
      amount: '10',
      slippageBps: 200,
    }
    const q = await sameAsClient(
      [ok(QUOTES[0])],
      () => leanGameApi.quote(req),
      () => full().quote(req),
    )
    expect(q.seen[0]?.url).toBe(
      `/api/v1/quote?market=${winner.pubkey}&side=away&action=buy&amount=10&slippageBps=200`,
    )
  })

  it('the evidence: the published bytes and their sha256 header, as text', async () => {
    const json = '{"outcome":"yes"}'
    const e = await sameAsClient(
      [ok(json, { 'x-evidence-sha256': 'ab'.repeat(32) })],
      () => leanGameApi.evidence(detail.id, 'winner'),
      () => full().evidence(detail.id, 'winner'),
    )
    expect(e.value).toEqual({ json, sha256: 'ab'.repeat(32) })
    expect(e.seen[0]?.url).toBe(`/api/v1/evidence/${detail.id}/winner`)
  })

  it('a body of the wrong shape, a 5xx and a lost answer: the client’s errors and retries', async () => {
    // The words name the field where zod names its rule: code and hint agree, never retried.
    const bentBody = { ...detail, homeScore: '1' }
    const a = await against([ok(bentBody)], () => leanGameApi.game(detail.id))
    const b = await against([ok(bentBody)], () => full().games.get(detail.id))
    expect(a.error?.code).toBe('NETWORK')
    expect([a.error?.code, a.error?.hint]).toEqual([b.error?.code, b.error?.hint])
    expect(a.error?.message).toBe(
      `/games/${detail.id}: unexpected response shape (homeScore: expected an integer)`,
    )
    expect(a.seen).toHaveLength(1)
    const down = await sameAsClient(
      ['offline'],
      () => leanGameApi.market(MARKET.pubkey),
      () => full().markets.get(MARKET.pubkey),
    )
    expect(down.error?.code).toBe('NETWORK')
    expect(down.seen).toHaveLength(2)
    await sameAsClient(
      [{ status: 503, body: '<html>' }, ok(HISTORIES[0])],
      () => leanGameApi.history(detail.id),
      () => full().games.history(detail.id),
    )
  })
})
