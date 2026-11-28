// Pacing policies for the reference agent, as simulation policies (sim.ts Policy): decide()
// wrapped with rules that read the game clock, the agent's own trades and the model series.
// A design aid for the pace study (agent-pace.ts). The chosen policy now lives in decide() itself
// (pace.ts); here decide() runs with those rules off, so each family is measured on its own.
//
// The families, each off by its neutral value:
// - pace: cumulative spend and swaps may not run ahead of an allowance over elapsed GAME time
//   (48 min, plus 5 per overtime), so a 6x Practice replay paces like a real game;
// - band by phase: one band before Q4, another from Q4 on;
// - hysteresis: a reversal of side needs a wider gap, or a minimum time since the last trade;
// - persistence: the gap must stand outside the band for N rounds in a row;
// - smoothing: the target follows a median or an EMA of the last model reads;
// - follow: each swap closes only part of the gap;
// - a price floor: the target never goes past [floor, 1 - floor];
// - a clock-regression guard: no trade on a read whose game clock runs backwards.
import type { AgentParams } from './config'
import { type DecideContext, type Decision, decide, type MarketView } from './decide'
import { gameElapsed, OT_SECS, QUARTER_SECS, REGULATION_SECS } from './pace'
import { type Policy, type PolicyPast, snapshotIndexAt } from './sim'
import type { SimSnapshot } from './sim-fixture'

export { gameElapsed, OT_SECS, QUARTER_SECS, REGULATION_SECS }
export const Q4_START_SECS = 3 * QUARTER_SECS
/** The last 5 minutes of Q4. */
export const CLUTCH_CLOCK_SECS = 300

/** decide()'s own pace rules, off: the study's families wrap the decide() of before. */
const DECIDE_RULES_OFF: Partial<AgentParams> = {
  paceHead: 1,
  smoothReads: 1,
  reverseHoldSecs: 0,
  otExtra: 0,
  clockBackSecs: null,
}

/**
 * The power pace: the share of the caps held back is (1 - head) * (game time left / 48 min)^gamma
 * through regulation, and nothing from the first overtime on. gamma 1 is a straight line over
 * the 48 minutes; below 1 holds more back for the end, released ever faster as the clock runs
 * out (at 0.5, 45% of the caps after Q3, 29% at Q4 5:00, 13% at 1:00).
 */
export interface PowerSchedule {
  kind: 'power'
  head: number
  gamma: number
  /**
   * The time left is the smaller of the game's and the market's (end_ts less the closing buffer,
   * as a share of its span from tip-off), so a market that closes before the game ends does not
   * strand its reserve.
   */
  marketClock?: boolean
  /** Held for overtime: regulation's allowance tops out at 1 - otShare, the first overtime frees it. */
  otShare?: number
}

/** What allowance() needs besides the game clock, for the market clock. */
export interface MarketClock {
  now: number
  tipoff: number
  endTs: number
  endBufferSecs: number
}

export interface PaceSchedule {
  kind?: 'reserve'
  /** Allowance at tip-off, as a fraction of the per-game caps. */
  head: number
  /** Held back until Q4: the allowance grows linearly from `head` to 1 - reserve over Q1-Q3. */
  reserve: number
  /**
   * How Q4 unlocks the reserve: all at its start ('step'), linearly over its 12 minutes
   * ('linear'), or all but `clutchShare` at its start and that share at 5:00 ('clutch').
   */
  release: 'step' | 'linear' | 'clutch'
  clutchShare: number
  /** Held for overtime: unlocked at the start of the first one. */
  otShare: number
}

/** The fraction of the per-game caps the agent may have used by (period, clock). */
export function allowance(
  s: PaceSchedule | PowerSchedule,
  period: number,
  clockSecs: number | null,
  market?: MarketClock,
): number {
  const e = gameElapsed(period, clockSecs)
  if (s.kind === 'power') {
    let left = e === null ? 1 : period >= 5 ? 0 : Math.max(0, REGULATION_SECS - e) / REGULATION_SECS
    if (s.marketClock && market) {
      const close = market.endTs - market.endBufferSecs
      const span = close - market.tipoff
      const wall = span > 0 ? Math.min(1, Math.max(0, close - market.now) / span) : 0
      left = Math.min(left, wall)
    }
    if (period >= 5) return 1
    return (1 - (s.otShare ?? 0)) * (1 - (1 - s.head) * left ** s.gamma)
  }
  if (e === null) return s.head
  if (period >= 5) return 1
  const q3End = 1 - s.reserve
  if (period < 4) return Math.max(s.head, s.head + ((q3End - s.head) * e) / Q4_START_SECS)
  const full = 1 - s.otShare
  switch (s.release) {
    case 'step':
      return full
    case 'linear':
      return q3End + ((full - q3End) * (e - Q4_START_SECS)) / QUARTER_SECS
    case 'clutch':
      return clockSecs !== null && clockSecs <= CLUTCH_CLOCK_SECS ? full : full - s.clutchShare
  }
}

export type Smoothing =
  | { kind: 'none' }
  /** The median of the last n model reads (snapshots). */
  | { kind: 'median'; n: number }
  /** An EMA over the model reads, alpha = 2 / (n + 1). */
  | { kind: 'ema'; n: number }
  /**
   * An EMA over game time: each read moves it by 1 - exp(-game seconds since the read before /
   * tauSecs), so a read on a stopped clock waits until the clock runs.
   */
  | { kind: 'emaGame'; tauSecs: number }
  /** An EMA over the agent's own rounds (one read each), alpha = 2 / (n + 1), kept in memory. */
  | { kind: 'emaRounds'; n: number }
  /**
   * An EMA over the distinct model reads the agent saw (a round whose model time is new),
   * alpha = 2 / (n + 1), kept in memory.
   */
  | { kind: 'emaReads'; n: number }

export interface PaceConfig {
  schedule: PaceSchedule | PowerSchedule | null
  /** Apply the allowance to the swap count too (else to the budget only). */
  paceSwaps: boolean
  /** The band before Q4 and from Q4 on; null: AGENT_BAND. */
  bandEarly: number | null
  bandLate: number | null
  /** A swap on the other side from the agent's last one needs |gap| > reverseX * band. */
  reverseX: number
  /** ...and more than this long since that trade, in wall seconds and in game seconds. */
  holdWallSecs: number
  holdGameSecs: number
  /** The hold gives way when |gap| exceeds this multiple of the band (null: never). */
  holdBreakX: number | null
  /** A partial move cut short by the pace allowance is sent only from this many mUSDC. */
  minPacedUsdc: number
  /** The gap beyond the band on the same side for this many rounds in a row (1: off). */
  persist: number
  smoothing: Smoothing
  /** Smooth only before Q4 (the raw model from Q4 on). */
  smoothEarlyOnly: boolean
  /**
   * A buy on the smoothed target also needs the model as read beyond the price on its side
   * (decide.ts `against-model`).
   */
  withModel: boolean
  /** Each swap closes this fraction of the gap (1: to the target, AGENT_STOP_SHORT short). */
  follow: number
  /** The target stays within [floor, 1 - floor] (0: off). */
  floor: number
  /** No trade on a read whose game clock is more than this behind an earlier read (null: off). */
  regressionSecs: number | null
  /** Each overtime adds this share of both per-game caps (0: off). */
  otExtra: number
}

export const NEUTRAL: PaceConfig = {
  schedule: null,
  paceSwaps: true,
  bandEarly: null,
  bandLate: null,
  reverseX: 1,
  holdWallSecs: 0,
  holdGameSecs: 0,
  holdBreakX: null,
  minPacedUsdc: 0,
  persist: 1,
  smoothing: { kind: 'none' },
  smoothEarlyOnly: false,
  withModel: false,
  follow: 1,
  floor: 0,
  regressionSecs: null,
  otExtra: 0,
}

/** The model the target follows: the raw read, or its median or EMA over the reads so far. */
export function smoothedModel(
  snapshots: readonly SimSnapshot[],
  smoothing: Smoothing,
): number | null {
  const models: number[] = []
  for (const s of snapshots) if (s[3] !== null) models.push(s[3])
  const last = models.at(-1)
  if (last === undefined) return null
  if (smoothing.kind === 'none' || smoothing.kind === 'emaRounds' || smoothing.kind === 'emaReads')
    return last
  if (smoothing.kind === 'emaGame') {
    let ema: number | null = null
    let held: number | null = null
    let at: number | null = null
    for (const s of snapshots) {
      const e = gameElapsed(s[1], s[2])
      if (s[3] === null || e === null) continue
      if (ema === null || held === null || at === null) {
        ema = s[3]
      } else {
        // The value held since the read before counts for the game time that ran since.
        ema += (1 - Math.exp(-Math.max(0, e - at) / smoothing.tauSecs)) * (held - ema)
      }
      held = s[3]
      at = e
    }
    return ema ?? last
  }
  if (smoothing.kind === 'median') {
    const window = models.slice(-smoothing.n).sort((a, b) => a - b)
    const mid = window.length >> 1
    return window.length % 2
      ? (window[mid] as number)
      : ((window[mid - 1] as number) + (window[mid] as number)) / 2
  }
  const alpha = 2 / (smoothing.n + 1)
  let ema = models[0] as number
  for (const m of models.slice(1)) ema += alpha * (m - ema)
  return ema
}

const raw = (fraction: number, cap: bigint) => BigInt(Math.floor(Number(cap) * fraction))

/**
 * A fresh policy for one game (it keeps the persistence count between rounds). Every rule reads
 * only the round's view, the agent's own trades and the model reads so far.
 */
export function pacePolicy(cfg: PaceConfig): Policy {
  let streakSign = 0
  let streak = 0
  let roundEma: number | null = null
  let lastModelAt: number | null = null
  return (view: MarketView, ctx: DecideContext, past: PolicyPast): Decision => {
    const p = ctx.params
    const late = view.period >= 4
    const band = (late ? cfg.bandLate : cfg.bandEarly) ?? p.band
    // The model the agent aims at.
    let model = view.modelProb
    const counts =
      cfg.smoothing.kind === 'emaRounds' ||
      (cfg.smoothing.kind === 'emaReads' && view.modelAt !== lastModelAt)
    if (
      (cfg.smoothing.kind === 'emaRounds' || cfg.smoothing.kind === 'emaReads') &&
      model !== null &&
      counts
    ) {
      roundEma =
        roundEma === null ? model : roundEma + (2 / (cfg.smoothing.n + 1)) * (model - roundEma)
      lastModelAt = view.modelAt
    }
    if (model !== null && cfg.smoothing.kind !== 'none' && !(cfg.smoothEarlyOnly && late)) {
      model =
        cfg.smoothing.kind === 'emaRounds' || cfg.smoothing.kind === 'emaReads'
          ? (roundEma ?? model)
          : (smoothedModel(past.snapshots, cfg.smoothing) ?? model)
    }
    // With the model-as-read rule, a smoothed target never lies past the model as read on the
    // same side of the price: the nearer of the two (decide.ts aimedModel).
    if (cfg.withModel && model !== null && view.modelProb !== null && view.price !== null) {
      const smoothed = model - view.price
      const read = view.modelProb - view.price
      if (smoothed * read > 0 && Math.abs(read) < Math.abs(smoothed)) model = view.modelProb
    }
    if (model !== null && cfg.floor > 0) model = Math.min(1 - cfg.floor, Math.max(cfg.floor, model))
    // The caps for this round.
    const params: AgentParams = { ...p, ...DECIDE_RULES_OFF, band }
    const ots = Math.max(0, view.period - 4)
    const extend = 1 + cfg.otExtra * ots
    const capUsdc = raw(extend, p.maxPerGame)
    const capSwaps = Math.floor(extend * p.maxSwapsPerGame)
    params.maxPerGame = capUsdc
    params.maxSwapsPerGame = capSwaps
    if (cfg.schedule) {
      const a = allowance(cfg.schedule, view.period, view.clockSecs, {
        now: ctx.now,
        tipoff: view.tipoff,
        endTs: view.endTs,
        endBufferSecs: p.endBufferSecs,
      })
      params.maxPerGame = raw(a, capUsdc)
      if (cfg.paceSwaps) params.maxSwapsPerGame = Math.floor(a * capSwaps)
    }
    const gap = model !== null && view.price !== null ? model - view.price : null
    if (gap !== null && cfg.follow < 1) {
      params.stopShort = Math.max(p.stopShort, (1 - cfg.follow) * Math.abs(gap))
    }
    const d = decide({ ...view, modelProb: model }, { ...ctx, params })
    // Persistence counts every round whose gap stands beyond the band, traded or not.
    const sign = gap !== null && Math.abs(gap) > band ? Math.sign(gap) : 0
    if (sign !== 0 && sign === streakSign) streak++
    else streak = sign === 0 ? 0 : 1
    streakSign = sign
    if (d.action !== 'swap') return d
    const skip = (reason: 'in-band' | 'stale-model' | 'against-model'): Decision => ({
      market: d.market,
      gameId: d.gameId,
      price: d.price,
      model: d.model,
      rawModel: d.rawModel,
      gap: d.gap,
      action: 'skip',
      reason,
    })
    const read = view.modelProb
    if (cfg.withModel && read !== null && (read - d.price) * d.gap <= 0) {
      return skip('against-model')
    }
    if (streak < cfg.persist) return skip('in-band')
    if (cfg.regressionSecs !== null) {
      const now = gameElapsed(view.period, view.clockSecs)
      let most = Number.NEGATIVE_INFINITY
      for (const s of past.snapshots.slice(0, -1)) {
        const e = gameElapsed(s[1], s[2])
        if (e !== null && s[2] !== null) most = Math.max(most, e)
      }
      if (now !== null && now < most - cfg.regressionSecs) return skip('stale-model')
    }
    const last = past.trades.at(-1)
    if (
      cfg.schedule &&
      cfg.minPacedUsdc > 0 &&
      !d.reachesTarget &&
      d.amountIn < BigInt(Math.round(cfg.minPacedUsdc * 1e6)) &&
      d.amountIn < p.maxPerSwap
    ) {
      return skip('in-band')
    }
    if (last && last.side !== d.side) {
      if (Math.abs(d.gap) <= cfg.reverseX * band) return skip('in-band')
      const breaks = cfg.holdBreakX !== null && Math.abs(d.gap) > cfg.holdBreakX * band
      if (!breaks && ctx.now - last.ts <= cfg.holdWallSecs) return skip('in-band')
      if (!breaks && cfg.holdGameSecs > 0) {
        const i = snapshotIndexAt(past.snapshots, last.ts)
        const at = i >= 0 ? (past.snapshots[i] as SimSnapshot) : null
        const then = at ? gameElapsed(at[1], at[2]) : null
        const now = gameElapsed(view.period, view.clockSecs)
        if (then !== null && now !== null && now - then < cfg.holdGameSecs) return skip('in-band')
      }
    }
    return d
  }
}
