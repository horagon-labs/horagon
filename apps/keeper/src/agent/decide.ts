// The reference agent's decision for one market, as pure functions of what it read: whether to
// trade, which side, and how much. Everything here is table-tested; agent.ts only reads, sends
// and keeps the counters.
//
// What the model is: `games.model_prob` is the keeper's in-game HOME win probability
// (tick.ts `modelProbability`: margin = home - away, p0 = the pre-game home probability). A
// winner market (kind 0) resolves YES when the home team wins (`outcomeFor` in the SDK's
// evidence rules), so for kind 0 the model is the probability of YES, directly comparable to
// the pool's YES price. The agent trades kind 0 only.
//
// The pace (pace.ts): the caps grow with the game clock, before Q4 the agent aims at an EMA of
// the model's reads (and never buys against the model as read), it does not switch sides within
// AGENT_REVERSE_HOLD_SECS of its last buy on a market, and it does not trade a read whose clock
// ran backwards.
import { type PoolState, quoteSwap } from '@horagon/sdk'
import { PRACTICE_SPEED } from '../practice/runs'
import type { AgentParams } from './config'
import { gameElapsed, paceCaps, pacedClock } from './pace'

/** Everything the agent knows about one market this round. */
export interface MarketView {
  /** The pm-AMM market account. */
  market: string
  gameId: string
  league: string
  kind: number
  /** The keeper's DB status of the market: open | halted | proposed | challenged | ... */
  marketStatus: string
  /** The keeper's DB status of the game: scheduled | live | final | ... */
  gameStatus: string
  /**
   * The game's period (1 to 4, then 5 and up for overtime) and the seconds left on its clock
   * from the keeper's last feed read; null clock when the feed gave none.
   */
  period: number
  clockSecs: number | null
  /** Unix seconds. */
  tipoff: number
  endTs: number
  /** Home win probability (= YES for kind 0), or null when the keeper has none. */
  modelProb: number | null
  /** When the feed read that wrote `modelProb` happened, Unix seconds. */
  modelAt: number | null
  /**
   * Newest trade by any other wallet, Unix seconds: read over the fan-lag window, or further back
   * while a swap of the agent's is still checked (agent.ts); decide applies the window itself.
   */
  lastFanTradeAt: number | null
  /** Raw mUSDC the agent already spent on this market, and its swaps there. */
  spent: bigint
  swaps: number
  /** YES price now, from the chain; null when the pool cannot price (halted, past end_ts). */
  price: number | null
  pool: PoolState | null
  /** Disabled after an anomaly, until the agent is restarted by hand. */
  disabled: boolean
  /**
   * Held: a read after its swap found the gap grown, and the check waits for the indexer to
   * store another wallet's trade (guards.ts ANOMALY_HOLD_SECS). Nothing is sent meanwhile.
   */
  held: boolean
  /**
   * The EMA of the model's distinct reads on this market (pace.ts MarketMemory), which the agent
   * aims at before Q4; null before the first.
   */
  modelEma: number | null
  /**
   * The furthest game clock read on this market, in game seconds (pace.ts gameElapsed), moving on
   * no faster than the wall plus CLOCK_LEAD_SECS (pace.ts furthestClock).
   */
  maxElapsed: number | null
  /**
   * The agent's newest buy on this market, its side and when (Unix seconds): from the trades
   * table, or this process's own record while the indexer has not stored it (guards.ts
   * SpendBook). Null: none.
   */
  lastSwap: { side: Side; at: number } | null
}

export type SkipReason =
  | 'disabled'
  | 'held'
  | 'kind'
  | 'league'
  | 'market-status'
  | 'not-live'
  | 'horn'
  | 'closing'
  | 'no-model'
  | 'stale-model'
  | 'fan-trade'
  /** The read's game clock is more than CLOCK_BACK_SECS behind the furthest one read. */
  | 'clock-back'
  | 'no-price'
  | 'in-band'
  /**
   * Before Q4, the EMA calls for a buy that would move the price away from the keeper's model as
   * read: that model is at the price, or on the other side of it.
   */
  | 'against-model'
  | 'swap-count'
  | 'game-budget'
  /** Within the configured caps, but the pace has not freed more of them yet (pace.ts). */
  | 'pace'
  | 'balance'
  /**
   * Q4 or overtime, and the keeper's model within SETTLED_MODEL of 0 or 1: the game is as good as
   * decided (or a feed frame reads the clock at its end), and a buy would only push the price to
   * the edge of the pool.
   */
  | 'settled-model'
  /** A buy on the side opposite the last one, within AGENT_REVERSE_HOLD_SECS of it. */
  | 'reverse-hold'
  | 'unreachable'
  | 'below-min'

export type Side = 'yes' | 'no'
export type BuyDirection = 'usdcToYes' | 'usdcToNo'

interface Common {
  market: string
  gameId: string
  price: number | null
  /**
   * The model the decision aims at: the EMA of the model's reads before Q4 (while smoothing is
   * on), else the keeper's model as read.
   */
  model: number | null
  /** The keeper's model as read (games.model_prob). */
  rawModel: number | null
  /** model - price, when both are known. */
  gap: number | null
}

export type Decision =
  | (Common & { action: 'skip'; reason: SkipReason })
  | (Common & {
      action: 'swap'
      price: number
      model: number
      gap: number
      side: Side
      direction: BuyDirection
      target: number
      /** Raw mUSDC sent. */
      amountIn: bigint
      /** The swap's min_output, at the configured slippage. */
      minOut: bigint
      /** YES price after the swap, from the SDK quote. */
      expectedPrice: number
      /** The swap lands within the tolerance of the target (false: a capped, partial move). */
      reachesTarget: boolean
    })

export interface DecideContext {
  /** Unix seconds. */
  now: number
  /** The agent's raw mUSDC left for this round. */
  balance: bigint
  params: AgentParams
}

/** How near 0 or 1 the model as read is, from Q4 on, for the agent not to buy (settled-model). */
export const SETTLED_MODEL = 0.001

/** NBA always; PRACTICE only when AGENT_PRACTICE=1. */
export function leagueAllowed(league: string, practice: boolean): boolean {
  return league === 'NBA' || (practice && league === 'PRACTICE')
}

/** The smallest of some bigints (Math.min takes numbers only). */
function min(first: bigint, ...rest: bigint[]): bigint {
  let least = first
  for (const x of rest) if (x < least) least = x
  return least
}

/**
 * The model the agent aims at: before Q4, the EMA of the model's reads (AGENT_SMOOTH_READS, 1:
 * off), so a run of baskets moves the target less than each one moves the model; from Q4 on, the
 * model itself, when every point counts. A Practice replay runs at 6x and aims at the model.
 *
 * The EMA never takes the target past the model as read: when the price lies between them, or
 * the EMA is further from the price than the model on the same side (the model just fell back
 * and the EMA lags), the target is the model as read, the nearer of the two. So smoothing only
 * ever holds the agent back, and a buy never pushes the price beyond the keeper's model.
 */
export function aimedModel(
  v: MarketView,
  raw: number,
  p: AgentParams,
  price: number | null = null,
): number {
  const smooth = p.smoothReads > 1 && v.period < 4 && v.league !== 'PRACTICE'
  if (!smooth || v.modelEma === null) return raw
  const ema = v.modelEma
  if (price === null) return ema
  // Same side of the price: the nearer of the two. Opposite sides: the EMA, which the
  // against-model check then refuses (decide below).
  if ((ema - price) * (raw - price) <= 0) return ema
  return Math.abs(ema - price) <= Math.abs(raw - price) ? ema : raw
}

/** AGENT_REVERSE_HOLD_SECS, divided by the replay speed on a Practice market. */
export function reverseHoldSecs(v: MarketView, p: AgentParams): number {
  return v.league === 'PRACTICE' ? p.reverseHoldSecs / PRACTICE_SPEED : p.reverseHoldSecs
}

export function decide(v: MarketView, ctx: DecideContext): Decision {
  const { now, params: p } = ctx
  const price = v.price
  const rawModel = v.modelProb
  const gapOf = (m: number | null) => (price !== null && m !== null ? m - price : null)
  let common: Common = {
    market: v.market,
    gameId: v.gameId,
    price,
    model: rawModel,
    rawModel,
    gap: gapOf(rawModel),
  }
  const skip = (reason: SkipReason): Decision => ({ ...common, action: 'skip', reason })

  if (v.disabled) return skip('disabled')
  if (v.held) return skip('held')
  // 1. Candidates.
  if (v.kind !== 0) return skip('kind')
  if (!leagueAllowed(v.league, p.practice)) return skip('league')
  if (v.marketStatus !== 'open') return skip('market-status')
  if (v.gameStatus !== 'live' || now < v.tipoff) return skip('not-live')
  // The horn: Q4 or an overtime with 0 s left. ESPN holds this frame, still live, for up to
  // about two minutes before it shows Final, and the model then reads exactly 0 or 1: the
  // result is known, so the agent does not buy from the pool before the keeper halts it.
  if (v.period >= 4 && v.clockSecs === 0) return skip('horn')
  if (now >= v.endTs - p.endBufferSecs) return skip('closing')
  if (rawModel === null || !Number.isFinite(rawModel) || rawModel < 0 || rawModel > 1) {
    return skip('no-model')
  }
  if (v.modelAt === null || now - v.modelAt > p.modelMaxAgeSecs) return skip('stale-model')
  if (v.period >= 4 && (rawModel <= SETTLED_MODEL || rawModel >= 1 - SETTLED_MODEL)) {
    return skip('settled-model')
  }
  // 2. Any other wallet traded recently (a fan, or a team or bot wallet: the fan-lag check counts
  // every wallet but the agent's): let that trade set the price.
  if (v.lastFanTradeAt !== null && now - v.lastFanTradeAt <= p.fanLagSecs) {
    return skip('fan-trade')
  }
  // 3. A read whose game clock ran backwards (a feed frame that shows Q4 12:00 again after the
  // horn, its model far from the result) is not the game as it stands.
  if (p.clockBackSecs !== null && v.maxElapsed !== null) {
    const e = gameElapsed(v.period, v.clockSecs)
    if (e !== null && e < v.maxElapsed - p.clockBackSecs) return skip('clock-back')
  }
  // 4. The target model, and the gap to it.
  const model = aimedModel(v, rawModel, p, price)
  const gap = gapOf(model)
  common = { ...common, model, gap }
  if (price === null || v.pool === null || gap === null) return skip('no-price')
  if (Math.abs(gap) <= p.band) return skip('in-band')
  // The EMA lags the model, most after a gap in the reads (a failure pause, failed reads, or a
  // feed silence through a stoppage), and another wallet may have priced the move meanwhile: a
  // buy also needs the model as read beyond the price on its side, so the agent never pushes the
  // price away from the keeper's model.
  if ((rawModel - price) * gap <= 0) return skip('against-model')
  // 5. Caps: the configured ones (grown for each overtime), then the pace, which frees them with
  // the game clock, the swap count and the budget together. The pace runs on the read's clock
  // or the furthest one read, whichever is behind (pace.ts pacedClock).
  const caps = paceCaps(pacedClock(v, v.maxElapsed), now, p)
  if (v.swaps >= caps.capSwaps) return skip('swap-count')
  if (caps.capUsdc - v.spent < p.minSwap) return skip('game-budget')
  const budgetLeft = caps.paceUsdc - v.spent
  if (v.swaps >= caps.paceSwaps || budgetLeft < p.minSwap) return skip('pace')
  if (ctx.balance < p.minSwap) return skip('balance')
  const cap = min(p.maxPerSwap, budgetLeft, ctx.balance)
  // 6. The side, and no reversal of the agent's last buy on this market within the hold: a run
  // that swings the model back and forth does not make it buy both sides in a minute.
  const side: Side = gap > 0 ? 'yes' : 'no'
  const hold = reverseHoldSecs(v, p)
  if (hold > 0 && v.lastSwap && v.lastSwap.side !== side && now - v.lastSwap.at <= hold) {
    return skip('reverse-hold')
  }
  const direction: BuyDirection = side === 'yes' ? 'usdcToYes' : 'usdcToNo'
  const target = model - Math.sign(gap) * p.stopShort
  const size = sizeSwap({ pool: v.pool, direction, target, cap, now, tolerance: p.tolerance })
  if (!size) return skip('unreachable')
  if (size.amountIn < p.minSwap) return skip('below-min')
  const q = quoteSwap({
    pool: v.pool,
    direction,
    amountIn: size.amountIn,
    now,
    slippageBps: p.slippageBps,
  })
  return {
    ...common,
    action: 'swap',
    price,
    model,
    gap,
    side,
    direction,
    target,
    amountIn: size.amountIn,
    minOut: q.minOut,
    expectedPrice: q.priceAfter,
    reachesTarget: size.reachesTarget,
  }
}

export interface SizeInput {
  pool: PoolState
  direction: BuyDirection
  /** The YES price to move to. */
  target: number
  /** Largest raw mUSDC the agent may send. */
  cap: bigint
  /** Unix seconds: the real time, so the quote uses L_eff = L0 * sqrt(end_ts - now). */
  now: number
  tolerance: number
}

export interface Size {
  amountIn: bigint
  /** YES price after the swap. */
  priceAfter: number
  /** |priceAfter - target| <= tolerance. */
  reachesTarget: boolean
}

/**
 * The buy that moves the YES price to `target` without passing it, found by bisection on the
 * SDK quote (the program's own accrual, fee and curve at `now`). Buying YES raises the price and
 * buying NO lowers it, monotonically in the amount, so the largest amount that has not passed
 * the target lands on it, to within one raw unit.
 *
 * - The cap would not reach the target: the cap, a partial move (`reachesTarget` false). The
 *   next rounds go on from there, within the per-game budget and swap count.
 * - Null when the target is unreachable within the cap: the cap is 0, the target is not on the
 *   side this buy moves the price to, or no amount up to the cap can be quoted without passing
 *   the target window (the pool is too thin, or cannot fill).
 */
export function sizeSwap(s: SizeInput): Size | null {
  if (s.cap <= 0n) return null
  const sign = s.direction === 'usdcToYes' ? 1 : -1
  const after = (amountIn: bigint): number | null => {
    try {
      return quoteSwap({ pool: s.pool, direction: s.direction, amountIn, now: s.now }).priceAfter
    } catch {
      // Too large for the pool, or too small to fill: no price there.
      return null
    }
  }
  /** At or short of the target, seen from the side this buy pushes the price to. */
  const short = (price: number | null): price is number =>
    price !== null && sign * (s.target - price) >= 0
  const size = (amountIn: bigint, priceAfter: number): Size => ({
    amountIn,
    priceAfter,
    reachesTarget: Math.abs(priceAfter - s.target) <= s.tolerance,
  })
  const atCap = after(s.cap)
  if (short(atCap)) return size(s.cap, atCap)
  let lo = 0n
  let loPrice: number | null = null
  let hi = s.cap
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n
    const price = after(mid)
    if (short(price)) {
      lo = mid
      loPrice = price
    } else {
      hi = mid
    }
  }
  if (lo === 0n || loPrice === null) return null
  // The next raw unit passes the target; only an amount the pool cannot fill stops further off.
  return size(lo, loPrice)
}
