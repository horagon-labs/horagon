// The seeded states of the e2e matrix (first screen v2 §12), served to the browser as mocked
// API answers: the local `next start` (scripts/lib/serve.mjs) has no database, so each page
// renders its no-data first frame on the server and then reads these through its own poll. Every
// body is parsed with the SDK's own schema before it is served, so a mock can never drift from
// the API's contract. Test data only: nothing here reaches the product's UI code or a deploy.
import {
  type GameDetail,
  GameDetailSchema,
  type GameHistory,
  HistorySchema,
  type MarketState,
  MarketStateSchema,
  type PositionsResponse,
  PositionsResponseSchema,
  type PracticeResponse,
  PracticeResponseSchema,
  type Quote,
  QuoteSchema,
  SWAP_DIRECTIONS,
} from '@horagon/sdk'
import type { Page, Route } from '@playwright/test'
import { Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import { BURNER_KEY, exportSecret } from '../../lib/key-store'

/** A well-formed public key from one repeated byte: test ids, never a real account. */
export const testKey = (byte: number): string => bs58.encode(new Uint8Array(32).fill(byte))

export const GAME_ID = 'nba-e2e0001'
export const PRACTICE_ID = 'nba-e2e0002'

/** The states §3.7 asserts placement in. */
export type SeedState = 'live' | 'closing' | 'pre-tip' | 'practice-live'
export const SEED_STATES: readonly SeedState[] = ['live', 'closing', 'pre-tip', 'practice-live']

const iso = (secs: number) => new Date(secs * 1000).toISOString()

/** The seeded moves, oldest first: which of 12 is a fan's (the rest are the agent's). */
const FAN_MOVES = new Set([3, 7, 10])

/**
 * 12 moves on the winner market (M4), evenly spread between the market's start (tip-off - 60 min,
 * as seedMarketState says) and `now`: 9 by the agent and 3 by fans, the counts of `activity`.
 */
export function seedMoves(tip: number, now: number): Array<{ ts: number; by: 'agent' | 'fan' }> {
  const start = tip - 3_600
  return Array.from({ length: 12 }, (_, i) => ({
    ts: Math.round(start + ((i + 1) * (now - start)) / 13),
    by: FAN_MOVES.has(i) ? ('fan' as const) : ('agent' as const),
  }))
}

/** One game in `state`, as of `now` (unix seconds). */
export function seedGame(state: SeedState, now: number): GameDetail {
  const practice = state === 'practice-live'
  const market = testKey(practice ? 12 : 11)
  const live = state !== 'pre-tip'
  const endTs = state === 'closing' ? now + 180 : now + (live ? 2 * 3600 : 4 * 3600)
  const tip = live ? now - 5_400 : now + 1_800
  const moves = seedMoves(tip, now)
  const last = (by: 'agent' | 'fan') => moves.filter((m) => m.by === by).at(-1)?.ts ?? null
  const game = {
    id: practice ? PRACTICE_ID : GAME_ID,
    league: practice ? 'PRACTICE' : 'NBA',
    home: 'BOS',
    away: 'ATL',
    scheduledTipoff: iso(tip),
    status: live ? 'live' : 'scheduled',
    homeScore: live ? 78 : 0,
    awayScore: live ? 74 : 0,
    period: state === 'closing' ? 4 : live ? 3 : 0,
    clockSecs: state === 'closing' ? 95 : live ? 398 : null,
    featured: true,
    modelProb: 0.64,
    markets: [
      {
        pubkey: market,
        kind: 'winner',
        status: 'open',
        endTs,
        initialPriceBps: 5_500,
        seedUsdc: '1000',
        price: 0.62,
        priceTs: now - 20,
        outcome: null,
      },
    ],
    updatedAt: iso(now - 5),
    rules: [],
    resolutions: [
      {
        market,
        kind: 'winner',
        status: 'open',
        outcome: null,
        evidenceHash: null,
        evidenceUrl: null,
        createSig: null,
        haltSig: null,
        proposeSig: null,
        finalizeSig: null,
        recycleSig: null,
        externalLp: false,
        gameMarket: testKey(21),
        proposedAt: null,
        challengeEndsAt: null,
      },
    ],
    activity: {
      agent: {
        swaps: 9,
        wallets: 1,
        volumeUsdc: '48.5',
        wallet: testKey(31),
        cappedAt: null,
        capKind: null,
      },
      fans: { swaps: 3, wallets: 2, volumeUsdc: '30' },
      others: { swaps: 0, wallets: 0, volumeUsdc: '0' },
      lastFanTradeTs: last('fan'),
      lastAgentTradeTs: last('agent'),
      moves,
    },
  }
  return GameDetailSchema.parse(game)
}

/** A short history: a score line and a price line over the last half hour. */
export function seedHistory(game: GameDetail, now: number): GameHistory {
  const market = game.markets[0]?.pubkey ?? testKey(11)
  const steps = [1800, 1200, 600, 0]
  return HistorySchema.parse({
    gameId: game.id,
    snapshots: steps.map((ago, i) => ({
      ts: now - ago,
      homeScore: Math.max(0, game.homeScore - 6 + i * 2),
      awayScore: Math.max(0, game.awayScore - 4 + i),
      period: game.period,
      clockSecs: game.clockSecs,
      modelProb: 0.58 + i * 0.02,
    })),
    prices: steps.map((ago, i) => ({ market, ts: now - ago, price: 0.56 + i * 0.02 })),
  })
}

export function seedMarketState(game: GameDetail, now: number): MarketState {
  const m = game.markets[0]
  if (!m) throw new Error('a seeded game has its winner market')
  return MarketStateSchema.parse({
    pubkey: m.pubkey,
    gameId: game.id,
    kind: 'winner',
    status: m.status,
    authority: testKey(41),
    collateralMint: testKey(42),
    yesMint: testKey(43),
    noMint: testKey(44),
    startTs: Math.floor(Date.parse(game.scheduledTipoff) / 1000) - 3_600,
    endTs: m.endTs,
    now,
    price: m.price ?? 0.5,
    liquidityUsdc: '912.4',
    resolved: false,
    winningSide: null,
    externalLp: false,
  })
}

export function seedPractice(game: GameDetail | null): PracticeResponse {
  return PracticeResponseSchema.parse({ current: game, nextAt: null, counterparty: 'none' })
}

/** A quote for the crown's default amount at the seeded price. */
export function seedQuote(now: number): Quote {
  return QuoteSchema.parse({
    direction: SWAP_DIRECTIONS[0],
    amountIn: '10',
    amountOut: '15.8',
    minOut: '15.4',
    feeUsdc: '0.2',
    avgPrice: 0.633,
    priceBefore: 0.62,
    priceAfter: 0.627,
    priceImpactBps: 70,
    now,
  })
}

export function seedPositions(wallet: string): PositionsResponse {
  return PositionsResponseSchema.parse({ wallet, usdcBalance: '1000', positions: [] })
}

/**
 * A play wallet in this browser, as the app stores one (lib/key-store.ts): a key made here for
 * this test only, under BURNER_KEY. The 18+ box stays unticked, so the crown
 * still asks inline. Returns the wallet's address.
 */
export async function seedWallet(page: Page): Promise<string> {
  const kp = Keypair.generate()
  await page.addInitScript(
    ([key, value]) => {
      try {
        localStorage.setItem(key, value)
      } catch {}
    },
    [BURNER_KEY, exportSecret(kp.secretKey)] as const,
  )
  return kp.publicKey.toBase58()
}

/** The API answers one seeded page reads; every other API path answers 503, and is logged. */
export interface SeededApi {
  /** API paths the page asked for that no seed answers. */
  unanswered: string[]
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/**
 * Serves `games` (or none) on the page's API calls: GET /games lists them, GET /games/{id}, its
 * history and its market state answer for each, GET /practice names the Practice one, GET /quote
 * quotes, and with `wallet` GET /positions/{wallet} holds 1,000 play mUSDC and no position.
 */
export async function seedApi(
  page: Page,
  games: GameDetail[],
  now: number,
  { wallet }: { wallet?: string } = {},
): Promise<SeededApi> {
  const api: SeededApi = { unanswered: [] }
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/api\/v1/, '')
    if (route.request().method() !== 'GET') {
      api.unanswered.push(`${route.request().method()} ${path}`)
      return json(route, { title: 'Not seeded', status: 503 }, 503)
    }
    if (path === '/games') return json(route, { games })
    if (path === '/quote') return json(route, seedQuote(now))
    if (wallet && path === `/positions/${wallet}`) return json(route, seedPositions(wallet))
    if (path === '/practice') {
      return json(route, seedPractice(games.find((g) => g.league === 'PRACTICE') ?? null))
    }
    for (const g of games) {
      if (path === `/games/${g.id}`) return json(route, g)
      if (path === `/games/${g.id}/history`) return json(route, seedHistory(g, now))
      const m = g.markets[0]
      if (m && path === `/markets/${m.pubkey}`) return json(route, seedMarketState(g, now))
    }
    api.unanswered.push(`GET ${path}`)
    return json(route, { title: 'Not seeded', status: 503 }, 503)
  })
  return api
}
