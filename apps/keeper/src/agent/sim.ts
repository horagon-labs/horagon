// A deterministic replay of the reference agent on one recorded game (sim-fixture.ts): the
// keeper's model series as the agent would have read it, one round every AGENT_INTERVAL_SECS
// from tip-off, a pluggable policy (decide() by default), and the pool rebuilt from the market's
// seed, opening price and end_ts and moved by the SDK's own quote (the program's accrual, fee and
// curve). Pure: no clock, no I/O, no randomness, so the same fixture and options always give the
// same run.
//
// What a round sees, as agent.ts would have read it:
// - the model, period and clock of the newest snapshot at or before the round, with that
//   snapshot's time as the model's time (the keeper writes a snapshot, and refreshes the time,
//   on every change of the live state: a stoppage longer than AGENT_MODEL_MAX_AGE_SECS reads as
//   a stale model, as it did live);
// - the game live from its first snapshot, and the market open until the first Final read (the
//   keeper halts it there) or end_ts;
// - the newest trade by another wallet at or before the round, with no indexer delay;
// - the price and pool after every earlier trade;
// - the agent's own last buy, and the pace's memory of the model's EMA and the furthest clock
//   read (pace.ts MarketMemory), kept over the rounds' reads as agent.ts keeps them.
// Left out: the anomaly hold (only another wallet's trade moves the price against the agent's,
// and a trade by another wallet clears the check), balance and SOL alerts, failed sends, and the
// seconds a swap takes to land. The wallet's balance never binds unless SimOptions says so.

import { type PoolState, quoteSwap } from '@horagon/sdk'
import {
  lEffective,
  PRICE_MAX,
  PRICE_MIN,
  priceFromReserves,
  reservesFromPrice,
} from '@horagon/sdk/math'
import { type AgentParams, defaultAgentParams } from './config'
import {
  type BuyDirection,
  type DecideContext,
  type Decision,
  decide,
  type MarketView,
  type Side,
  type SkipReason,
  sizeSwap,
} from './decide'
import { MarketMemory } from './pace'
import { FAN_MATCH_SECS, type SimFixture, type SimSnapshot } from './sim-fixture'

/**
 * The agent as it ran on the recorded nights (ET 2026-11-25 and 2026-11-27), before it paced
 * itself: 40 swaps a game usable from tip-off, no reversal hold, no smoothing, no overtime
 * growth and no clock-back guard. The simulation's baseline, and what its calibration against the
 * real trades runs.
 */
export const PRE_PACE_PARAMS: Partial<AgentParams> = {
  maxSwapsPerGame: 40,
  paceHead: 1,
  smoothReads: 1,
  reverseHoldSecs: 0,
  otExtra: 0,
  clockBackSecs: null,
}

/** What a policy may look back on, besides the round's view. */
export interface PolicyPast {
  /** The agent's own trades on this market so far, oldest first. */
  trades: readonly SimTrade[]
  /** The game's snapshots up to the round, oldest first. */
  snapshots: readonly SimSnapshot[]
}

/** One round's decision for one market; the agent's is decide(). */
export type Policy = (view: MarketView, ctx: DecideContext, past: PolicyPast) => Decision

export const baselinePolicy: Policy = (view, ctx) => decide(view, ctx)

export interface SimTrade {
  /** Unix seconds: the round of an agent swap, a fan trade's block time, a real trade's index time. */
  ts: number
  who: 'agent' | 'fan'
  side: Side
  /** Raw mUSDC in; for a real trade, sized from its price move (realRun). Null: unknown. */
  amountIn: bigint | null
  priceBefore: number
  priceAfter: number
}

export interface SimRun {
  gameId: string
  source: 'sim' | 'real'
  /** Every trade, the agent's and the fans', oldest first. */
  trades: SimTrade[]
  /** [ts, YES price]: the opening price at the market's creation, then every change. */
  path: Array<[number, number]>
  /** Rounds decided (0 for a real run). */
  rounds: number
  /** How many rounds skipped, by reason. */
  skips: Partial<Record<SkipReason, number>>
}

export interface SimOptions {
  policy?: Policy
  /** Overrides of the agent's defaults (config.ts). */
  params?: Partial<AgentParams>
  /** Replay the recorded trades by other wallets (default), or leave them out. */
  fans?: 'replay' | 'ignore'
  /** Seconds after tip-off of the first round (default 0). */
  phaseSecs?: number
  /** The agent's wallet in mUSDC (default: never binds). */
  balanceUsdc?: number
}

export interface MarketTerms {
  /** The seed, in mUSDC. */
  seedUsdc?: number
  /** end_ts, in seconds after the scheduled tip-off. */
  endOffsetSecs?: number
}

/**
 * How kind-0 markets are made since 2026-11-27: seeded with 1,000 mUSDC, end_ts S + 3h. The
 * 2026-11-25 markets ended at S + 2h10m (before every Final that night) and five of the nine
 * were seeded with 300.
 */
export const TODAY_TERMS = { seedUsdc: 1_000, endOffsetSecs: 10_800 } as const

/**
 * The recorded game on other market terms: the same game, model and opening price, the market
 * re-seeded and its end_ts moved (its creation time stays as recorded).
 */
export function withMarketTerms(f: SimFixture, terms: MarketTerms): SimFixture {
  return {
    ...f,
    market: {
      ...f.market,
      seedUsdc: terms.seedUsdc ?? f.market.seedUsdc,
      endTs: terms.endOffsetSecs === undefined ? f.market.endTs : f.tipoff + terms.endOffsetSecs,
    },
  }
}

/** A balance the per-game caps always bind before. */
const UNBOUND_BALANCE = 10n ** 15n

const clampPrice = (p: number) => Math.min(PRICE_MAX, Math.max(PRICE_MIN, p))

/**
 * L0 of the market as the program seeded it: the deposit covers the larger reserve at the opening
 * price, from its creation to end_ts. Matches the chain's L0 for the 2026-11-27 markets.
 */
export function lZeroOf(f: SimFixture): number {
  const unit = reservesFromPrice(clampPrice(f.market.initialPriceBps / 10_000), 1)
  return (
    (f.market.seedUsdc * 1e6) /
    Math.max(unit.x, unit.y) /
    Math.sqrt(f.market.endTs - f.market.startTs)
  )
}

/** The market's pool at `price`, its reserves accrued to `at` (a swap's time, or its creation). */
export function poolAt(f: SimFixture, price: number, at: number): PoolState {
  const lZero = lZeroOf(f)
  const r = reservesFromPrice(clampPrice(price), lEffective(lZero, f.market.endTs - at))
  return {
    lZero,
    reserveYes: r.x,
    reserveNo: r.y,
    lastAccrualTs: at,
    endTs: f.market.endTs,
    hasLiquidity: true,
    resolved: false,
  }
}

/**
 * The span the game is live with its market open: from the first snapshot to the first Final
 * read (or, when the game was not final when fetched, just past its last snapshot), end_ts at the
 * latest. Null with no snapshot.
 */
export function simWindow(f: SimFixture): { start: number; end: number } | null {
  const first = f.snapshots[0]
  const last = f.snapshots.at(-1)
  if (!first || !last) return null
  const end = Math.min(f.finalTs ?? last[0] + 1, f.market.endTs)
  return { start: first[0], end }
}

/** Index of the newest snapshot at or before `ts`, -1 when none is. */
export function snapshotIndexAt(snapshots: readonly SimSnapshot[], ts: number): number {
  let lo = 0
  let hi = snapshots.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if ((snapshots[mid] as SimSnapshot)[0] <= ts) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

const sideOf = (direction: BuyDirection): Side => (direction === 'usdcToYes' ? 'yes' : 'no')

export function simulateGame(f: SimFixture, o: SimOptions = {}): SimRun {
  const params: AgentParams = { ...defaultAgentParams(), ...o.params }
  const policy = o.policy ?? baselinePolicy
  const balance =
    o.balanceUsdc === undefined ? UNBOUND_BALANCE : BigInt(Math.round(o.balanceUsdc * 1e6))
  let pool = poolAt(f, f.market.initialPriceBps / 10_000, f.market.startTs)
  let price = priceOf(pool)
  const path: Array<[number, number]> = [[f.market.startTs, price]]
  const trades: SimTrade[] = []
  const own: SimTrade[] = []
  const skips: Partial<Record<SkipReason, number>> = {}
  const fans = o.fans === 'ignore' ? [] : [...f.fanTrades].sort((a, b) => a.ts - b.ts)
  let nextFan = 0
  let lastFanAt: number | null = null
  let spent = 0n
  let rounds = 0
  const memory = new MarketMemory()

  const trade = (who: SimTrade['who'], direction: BuyDirection, amountIn: bigint, at: number) => {
    const q = quoteSwap({ pool, direction, amountIn, now: at })
    const t: SimTrade = {
      ts: at,
      who,
      side: sideOf(direction),
      amountIn,
      priceBefore: price,
      priceAfter: q.priceAfter,
    }
    price = q.priceAfter
    pool = poolAt(f, price, Math.max(at, pool.lastAccrualTs))
    trades.push(t)
    path.push([at, price])
    return t
  }
  /** Trades by other wallets up to `until`, at their own times, while the pool trades. */
  const fansUntil = (until: number) => {
    for (; nextFan < fans.length; nextFan++) {
      const fan = fans[nextFan] as (typeof fans)[number]
      if (fan.ts > until) break
      if (fan.ts >= f.market.endTs) continue
      trade('fan', fan.direction, BigInt(Math.round(fan.amountUsdc * 1e6)), fan.ts)
      lastFanAt = fan.ts
    }
  }

  const window = simWindow(f)
  const end = window?.end ?? f.tipoff
  for (let now = f.tipoff + (o.phaseSecs ?? 0); now < end; now += params.intervalSecs) {
    fansUntil(now)
    const i = snapshotIndexAt(f.snapshots, now)
    const snap = i >= 0 ? (f.snapshots[i] as SimSnapshot) : null
    const read = {
      modelProb: snap?.[3] ?? null,
      modelAt: snap?.[0] ?? null,
      period: snap?.[1] ?? 0,
      clockSecs: snap?.[2] ?? null,
    }
    const last = own.at(-1)
    const view: MarketView = {
      market: f.market.pubkey,
      gameId: f.gameId,
      league: 'NBA',
      kind: 0,
      marketStatus: 'open',
      gameStatus: snap ? 'live' : 'scheduled',
      period: read.period,
      clockSecs: read.clockSecs,
      tipoff: f.tipoff,
      endTs: f.market.endTs,
      modelProb: read.modelProb,
      modelAt: read.modelAt,
      lastFanTradeAt: lastFanAt,
      spent,
      swaps: own.length,
      price: now < f.market.endTs ? price : null,
      pool: now < f.market.endTs ? pool : null,
      disabled: false,
      held: false,
      ...memory.observe(f.market.pubkey, read, params.smoothReads, now),
      lastSwap: last ? { side: last.side, at: last.ts } : null,
    }
    const ctx: DecideContext = { now, balance: balance - spent, params }
    const d = policy(view, ctx, { trades: own, snapshots: f.snapshots.slice(0, i + 1) })
    rounds++
    if (d.action === 'skip') {
      skips[d.reason] = (skips[d.reason] ?? 0) + 1
      continue
    }
    own.push(trade('agent', d.direction, d.amountIn, now))
    spent += d.amountIn
  }
  fansUntil(end - 1)
  return { gameId: f.gameId, source: 'sim', trades, path, rounds, skips }
}

/** The pool's YES price where it stands, as the chain reads it. */
function priceOf(pool: PoolState): number {
  return priceFromReserves(
    pool.reserveYes,
    pool.reserveNo,
    lEffective(pool.lZero, pool.endTs - pool.lastAccrualTs),
  )
}

/** Raw mUSDC the sizing of a real trade may reach: well over any swap the agent sends. */
const REAL_SIZE_CAP = 100_000n * 1_000_000n

/**
 * What really happened, read off the recorded price changes: every change is one trade (the
 * indexer reads every 5 s or so and the agent trades at most once a round), the one right after a
 * recorded fan trade is the fan's, and each is sized as the buy that moves the pool from its price
 * before to its price after at the change's time (within a few raw units of what was sent when
 * the time is right; the index time can trail the block time by up to about 15 s).
 */
export function realRun(f: SimFixture): SimRun {
  const trades: SimTrade[] = []
  const fans = [...f.fanTrades].sort((a, b) => a.ts - b.ts)
  for (let i = 1; i < f.prices.length; i++) {
    const [, before] = f.prices[i - 1] as [number, number]
    const [ts, after] = f.prices[i] as [number, number]
    const direction: BuyDirection = after > before ? 'usdcToYes' : 'usdcToNo'
    const fanIndex = fans.findIndex((x) => ts >= x.ts && ts <= x.ts + FAN_MATCH_SECS)
    if (fanIndex >= 0) fans.splice(fanIndex, 1)
    // Accrual keeps the price, so the pool at the change's time is the pool at its price before.
    const size =
      ts < f.market.endTs
        ? sizeSwap({
            pool: poolAt(f, before, ts),
            direction,
            target: after,
            cap: REAL_SIZE_CAP,
            now: ts,
            tolerance: 1e-6,
          })
        : null
    trades.push({
      ts,
      who: fanIndex >= 0 ? 'fan' : 'agent',
      side: sideOf(direction),
      amountIn: size?.amountIn ?? null,
      priceBefore: before,
      priceAfter: after,
    })
  }
  return {
    gameId: f.gameId,
    source: 'real',
    trades,
    path: f.prices.map(([ts, p]) => [ts, p]),
    rounds: 0,
    skips: {},
  }
}
