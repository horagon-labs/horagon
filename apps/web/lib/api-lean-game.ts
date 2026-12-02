// The lean reads of the game screen (first screen v2 S5, §11.2): GET /games/{id} and its
// history, GET /markets/{pubkey}, GET /quote and the published evidence JSON, over the lean
// client's fetch and typed guards (lib/api-lean.ts), so zod is not part of `/game`'s first load
// (239,693 B before, measured with scripts/size.mjs). A module of its own, so `/`, which loads
// lib/api-lean.ts with the header's wallet, does not carry these guards. The SDK's zod schemas
// stay the contract: test/api-lean.test.ts holds each guard to zod's verdict and value on saved
// captures and on every one-field break of them.
import type {
  ClutchEvent,
  GameDetail,
  GameHistory,
  MarketState,
  Quote,
  QuoteRequest,
} from '@horagon/sdk'
import { SWAP_DIRECTIONS } from '@horagon/sdk/math'
import {
  amount,
  array,
  bool,
  type Guard,
  gameId,
  gameShape,
  getBody,
  int,
  isTrue,
  marketKind,
  marketStatus,
  nullable,
  num,
  object,
  oneOf,
  optional,
  outcome,
  pattern,
  probability,
  pubkey,
  read,
  signature,
  str,
  unixSeconds,
} from './api-lean'

const nullableSig = nullable(signature)

const resolution = object<GameDetail['resolutions'][number]>({
  market: pubkey,
  kind: marketKind,
  status: marketStatus,
  outcome: nullable(outcome),
  evidenceHash: nullable(pattern(/^[0-9a-f]{64}$/, 'a sha256 in hex')),
  evidenceUrl: nullable(str),
  createSig: nullableSig,
  haltSig: nullableSig,
  proposeSig: nullableSig,
  finalizeSig: nullableSig,
  recycleSig: nullableSig,
  externalLp: bool,
  gameMarket: pubkey,
  proposedAt: nullable(unixSeconds),
  challengeEndsAt: nullable(unixSeconds),
})

type Activity = GameDetail['activity']
const count = num(0, Infinity, true)
const tally = { swaps: count, wallets: count, volumeUsdc: amount }
const activity = object<Activity>({
  agent: object<Activity['agent']>({
    ...tally,
    wallet: pubkey,
    cappedAt: nullable(unixSeconds),
    capKind: nullable(oneOf(['swaps', 'budget'])),
  }),
  fans: object<Activity['fans']>(tally),
  others: object<Activity['others']>(tally),
  outsideAgents: optional(
    object<NonNullable<Activity['outsideAgents']>>({
      ...tally,
      agents: array(
        object<NonNullable<Activity['outsideAgents']>['agents'][number]>({
          name: str,
          wallet: pubkey,
          swaps: count,
          volumeUsdc: amount,
          lastTs: unixSeconds,
        }),
      ),
    }),
  ),
  // Horagon's fleet agents, a part of `others` (docs/fleet-and-proof.md 4.8).
  fleet: optional(object<NonNullable<Activity['fleet']>>(tally)),
  lastFanTradeTs: nullable(unixSeconds),
  lastAgentTradeTs: nullable(unixSeconds),
  // Who moved the price, one per winner-market swap (M4): the Tape's ticks.
  moves: optional(
    array(
      object<NonNullable<Activity['moves']>[number]>({
        ts: unixSeconds,
        by: oneOf(['agent', 'fan', 'other']),
        fleet: optional(isTrue),
      }),
    ),
  ),
  // How many older swaps `moves` leaves out (GAME_MOVES_MAX); absent when none, and on older APIs.
  movesOmitted: optional(num(1, Infinity, true)),
})

/** The Clutch Window's team liquidity (ClutchEventSchema, docs/clutch-window.md 8.1, 11.3). */
const nonNegInt = num(0, Infinity, true)
const clutchEvent = object<ClutchEvent>({
  state: oneOf(['active', 'withdrawn', 'collected', 'skipped', 'failed']),
  skipReason: nullable(oneOf(['balance', 'sol', 'dry-run'])),
  detectedAt: unixSeconds,
  period: num(4, Infinity, true),
  clockSecs: nonNegInt,
  homeScore: int,
  awayScore: int,
  amountUsdc: amount,
  spentUsdc: nullable(amount),
  lpWallet: pubkey,
  depositSig: nullableSig,
  depositedAt: nullable(unixSeconds),
  depth: nullable(
    object<NonNullable<ClutchEvent['depth']>>({
      probeUsdc: amount,
      impactBeforeBps: nonNegInt,
      impactAfterBps: nonNegInt,
      clean: bool,
      measuredAt: unixSeconds,
    }),
  ),
  withdrawSig: nullableSig,
  withdrawnAt: nullable(unixSeconds),
  withdrawPath: nullable(oneOf(['halt', 'cli', 'ops', 'horn', 'watcher', 'split', 'late'])),
  withdrawLagSecs: nullable(nonNegInt),
  withdrawRefused: bool,
  collectSig: nullableSig,
  collectedUsdc: nullable(amount),
})

/** GET /games/{id} (GameDetailSchema). */
export const parseGameDetail = object<GameDetail>({
  ...gameShape,
  rules: array(str),
  resolutions: array(resolution),
  activity,
  // Absent on older builds, null when none fired. `Shape` types an optional key without its null,
  // so the nullable guard is named as the plain one; it still returns null for null, as zod does.
  clutch: optional(nullable(clutchEvent) as Guard<ClutchEvent>),
})

/** GET /games/{id}/history (HistorySchema). */
export const parseHistory = object<GameHistory>({
  gameId,
  snapshots: array(
    object<GameHistory['snapshots'][number]>({
      ts: unixSeconds,
      homeScore: int,
      awayScore: int,
      period: int,
      clockSecs: nullable(int),
      modelProb: nullable(probability),
    }),
  ),
  prices: array(
    object<GameHistory['prices'][number]>({ market: pubkey, ts: unixSeconds, price: probability }),
  ),
})

/** GET /markets/{pubkey} (MarketStateSchema). */
export const parseMarketState = object<MarketState>({
  pubkey,
  gameId,
  kind: marketKind,
  status: marketStatus,
  authority: pubkey,
  collateralMint: pubkey,
  yesMint: pubkey,
  noMint: pubkey,
  startTs: unixSeconds,
  endTs: unixSeconds,
  now: unixSeconds,
  price: probability,
  liquidityUsdc: amount,
  resolved: bool,
  winningSide: nullable(outcome),
  externalLp: bool,
})

/** GET /quote (QuoteSchema). The directions are the SDK's own list (`@horagon/sdk/math`). */
export const parseQuote = object<Quote>({
  direction: oneOf(SWAP_DIRECTIONS),
  amountIn: amount,
  amountOut: amount,
  minOut: amount,
  feeUsdc: amount,
  avgPrice: num(),
  priceBefore: probability,
  priceAfter: probability,
  priceImpactBps: int,
  now: unixSeconds,
})

/** HoragonClient's query string: undefined values left out, the keys in the order given. */
function query(q: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined) qs.set(k, String(v))
  const s = qs.toString()
  return s === '' ? '' : `?${s}`
}

const seg = encodeURIComponent

export const leanGameApi = {
  /** One game with its rules, results and who traded it (the game screen's 3 s poll). */
  game: (id: string): Promise<GameDetail> => read(`/games/${seg(id)}`, parseGameDetail),
  /** A game's score and price history (the tape, every 15 s). */
  history: (id: string): Promise<GameHistory> => read(`/games/${seg(id)}/history`, parseHistory),
  /** A market's state on chain, for its real start_ts (every 60 s). */
  market: (pubkey: string): Promise<MarketState> =>
    read(`/markets/${seg(pubkey)}`, parseMarketState),
  /** What a trade would fill at now (the crown's quote). */
  quote: (req: QuoteRequest): Promise<Quote> => read(`/quote${query({ ...req })}`, parseQuote),
  /** The evidence JSON exactly as published (the hashed bytes) and its sha256 header. */
  evidence: async (
    gameId: string,
    kind: 'winner' | 'second-half' = 'winner',
  ): Promise<{ json: string; sha256: string | null }> => {
    const { res, data } = await getBody(`/evidence/${seg(gameId)}/${seg(kind)}`, undefined, 'text')
    return { json: String(data), sha256: res.headers.get('x-evidence-sha256') }
  },
}
