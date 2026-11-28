// Recorded games for the reference agent's simulation (sim.ts): the public history of one game,
// compacted to what the simulation reads. Built from three public API responses
// (`/api/v1/games/{id}`, `/api/v1/games/{id}/history`, `/api/v1/markets/{pubkey}`) by
// scripts/agent-sim-fixtures.ts, and stored under test/fixtures/agent-sim/.
//
// What the API gives, and what the fixture keeps:
// - snapshots: one per change of the live state (tick.ts writes one whenever status, score,
//   period or clock changes), with the model at that moment. The agent reads the model with the
//   time of the feed read that wrote it, which is the snapshot's time.
// - prices: the indexer's price points, every 5 s or so. Only the first and every change are
//   kept; a change under 1e-9 is float drift from accrual, not a trade.
// - the market's opening price, seed, creation time (startTs) and end_ts: with them the pool is
//   rebuilt exactly (L0 = seed / max(x, y) at the opening price / sqrt(end_ts - startTs), checked
//   against the chain for the 2026-11-27 markets).
// - the trades by other wallets: the API gives their count and the newest one's block time only,
//   so a game is compacted when at most one other trade happened, and its side is read from the
//   price move right after it.
// - the game's activity tallies, for calibration against the real agent.
import { z } from 'zod'

export const SIM_FIXTURE_SCHEMA = 'horagon.agent-sim.v1'

/** A price change under this is float drift from accrual, not a trade. */
export const PRICE_EPSILON = 1e-9

/** The fan trade's price move shows in the first price point this long after its block time. */
export const FAN_MATCH_SECS = 30

const Int = z.number().int()
const Prob = z.number().min(0).max(1)

/** [ts, period, clockSecs (null: none, or the Final read), modelProb (null: none)]. */
export const SimSnapshotSchema = z.tuple([Int, Int.min(0), Int.min(0).nullable(), Prob.nullable()])
export type SimSnapshot = z.infer<typeof SimSnapshotSchema>

export const BuyDirectionSchema = z.enum(['usdcToYes', 'usdcToNo'])

export const SimFixtureSchema = z.strictObject({
  schema: z.literal(SIM_FIXTURE_SCHEMA),
  gameId: z.string().min(1),
  /** The game's date in US Eastern time. */
  gameDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  home: z.string().min(1),
  away: z.string().min(1),
  /** Scheduled tip-off, Unix seconds. */
  tipoff: Int,
  /** The first Final read, where the keeper halts the market; null: not final when fetched. */
  finalTs: Int.nullable(),
  market: z.strictObject({
    pubkey: z.string().min(1),
    /** When the market was created and seeded, Unix seconds. */
    startTs: Int,
    endTs: Int,
    initialPriceBps: Int.min(1).max(9_999),
    seedUsdc: z.number().positive(),
  }),
  snapshots: z.array(SimSnapshotSchema),
  /** [ts, YES price]: the first point, then every change. */
  prices: z.array(z.tuple([Int, Prob])),
  /** Trades by other wallets, at their block time. */
  fanTrades: z.array(
    z.strictObject({ ts: Int, direction: BuyDirectionSchema, amountUsdc: z.number().positive() }),
  ),
  activity: z.strictObject({
    agentSwaps: Int.min(0),
    agentVolumeUsdc: z.number().min(0),
    fanSwaps: Int.min(0),
    fanVolumeUsdc: z.number().min(0),
    lastAgentTradeTs: Int.nullable(),
    lastFanTradeTs: Int.nullable(),
  }),
  /** When the API was read, Unix seconds. */
  fetchedAt: Int,
})
export type SimFixture = z.infer<typeof SimFixtureSchema>

// The parts of the public API responses read here (the API returns more).
const Tally = z.object({ swaps: Int.min(0), volumeUsdc: z.string() })

export const ApiGameDetailSchema = z.object({
  id: z.string(),
  league: z.string(),
  home: z.string(),
  away: z.string(),
  scheduledTipoff: z.string(),
  status: z.string(),
  markets: z.array(
    z.object({
      pubkey: z.string(),
      kind: z.string(),
      endTs: Int,
      initialPriceBps: Int,
      seedUsdc: z.string(),
    }),
  ),
  activity: z.object({
    agent: Tally,
    fans: Tally,
    others: Tally,
    lastFanTradeTs: Int.nullable(),
    lastAgentTradeTs: Int.nullable(),
  }),
})
export type ApiGameDetail = z.infer<typeof ApiGameDetailSchema>

export const ApiHistorySchema = z.object({
  gameId: z.string(),
  snapshots: z.array(
    z.object({
      ts: Int,
      homeScore: Int,
      awayScore: Int,
      period: Int,
      clockSecs: Int.nullable(),
      modelProb: z.number().nullable(),
    }),
  ),
  prices: z.array(z.object({ market: z.string(), ts: Int, price: z.number() })),
})
export type ApiHistory = z.infer<typeof ApiHistorySchema>

export const ApiMarketStateSchema = z.object({ pubkey: z.string(), startTs: Int, endTs: Int })
export type ApiMarketState = z.infer<typeof ApiMarketStateSchema>

export interface CompactInput {
  game: ApiGameDetail
  history: ApiHistory
  market: ApiMarketState
  gameDate: string
  fetchedAt: number
}

/**
 * The first Final read: a snapshot in Q4 or later with no clock, and no snapshot with a clock
 * after it. Null when the last snapshot still has a clock (the game was not final when read).
 */
function finalTsOf(snapshots: SimSnapshot[]): number | null {
  const last = snapshots.at(-1)
  if (!last || last[2] !== null || last[1] < 4) return null
  let first = snapshots.length - 1
  while (first > 0) {
    const prev = snapshots[first - 1] as SimSnapshot
    if (prev[2] !== null || prev[1] < 4) break
    first--
  }
  return (snapshots[first] as SimSnapshot)[0]
}

/** The first point, then every change over PRICE_EPSILON. */
function priceChanges(points: Array<{ ts: number; price: number }>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const p of [...points].sort((a, b) => a.ts - b.ts)) {
    const last = out.at(-1)
    if (!last || Math.abs(p.price - last[1]) > PRICE_EPSILON) out.push([p.ts, p.price])
  }
  return out
}

export function compactGame(input: CompactInput): SimFixture {
  const { game, history, market } = input
  const winners = game.markets.filter((m) => m.kind === 'winner')
  if (winners.length !== 1) throw new Error(`${game.id}: expected one winner market`)
  const m = winners[0] as ApiGameDetail['markets'][number]
  if (market.pubkey !== m.pubkey) throw new Error(`${game.id}: the market state is another market`)
  const snapshots: SimSnapshot[] = [...history.snapshots]
    .sort((a, b) => a.ts - b.ts)
    .map((s) => [s.ts, s.period, s.clockSecs, s.modelProb])
  const prices = priceChanges(history.prices.filter((p) => p.market === m.pubkey))
  const a = game.activity
  const otherSwaps = a.fans.swaps + a.others.swaps
  if (otherSwaps > 1) {
    throw new Error(
      `${game.id}: ${otherSwaps} trades by other wallets; the public API places one at most`,
    )
  }
  const fanTrades: SimFixture['fanTrades'] = []
  if (otherSwaps === 1) {
    // lastFanTradeTs is the newest fan trade's time; another wallet's trade has none.
    if (a.fans.swaps !== 1 || a.lastFanTradeTs === null) {
      throw new Error(`${game.id}: a trade by another wallet the public API does not place`)
    }
    const ts = a.lastFanTradeTs
    const i = prices.findIndex(([t]) => t >= ts && t <= ts + FAN_MATCH_SECS)
    const before = i > 0 ? (prices[i - 1] as [number, number]) : undefined
    const after = i > 0 ? (prices[i] as [number, number]) : undefined
    if (!before || !after) throw new Error(`${game.id}: no price move after the fan trade`)
    fanTrades.push({
      ts,
      direction: after[1] > before[1] ? 'usdcToYes' : 'usdcToNo',
      amountUsdc: Number(a.fans.volumeUsdc),
    })
  }
  return {
    schema: SIM_FIXTURE_SCHEMA,
    gameId: game.id,
    gameDate: input.gameDate,
    home: game.home,
    away: game.away,
    tipoff: Math.floor(Date.parse(game.scheduledTipoff) / 1000),
    finalTs: finalTsOf(snapshots),
    market: {
      pubkey: m.pubkey,
      startTs: market.startTs,
      endTs: market.endTs,
      initialPriceBps: m.initialPriceBps,
      seedUsdc: Number(m.seedUsdc),
    },
    snapshots,
    prices,
    fanTrades,
    activity: {
      agentSwaps: a.agent.swaps,
      agentVolumeUsdc: Number(a.agent.volumeUsdc),
      fanSwaps: otherSwaps,
      fanVolumeUsdc: Number(a.fans.volumeUsdc) + Number(a.others.volumeUsdc),
      lastAgentTradeTs: a.lastAgentTradeTs,
      lastFanTradeTs: a.lastFanTradeTs,
    },
    fetchedAt: input.fetchedAt,
  }
}
