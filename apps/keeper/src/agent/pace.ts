// How the reference agent paces itself over a game, as pure functions and one small per-market
// memory (pace study, ET 2026-11-27 and 2026-11-25). Live, the agent spent its 40 swaps by Q3
// and left the price frozen while the model ran away in Q4, and it switched sides within a minute
// whenever the model jumped on a run. So:
// - pace: the share of both per-game caps (budget and swap count, together) it may have used
//   grows with the game clock, 10% at tip-off by default, and the last of it frees at the horn.
//   Late points are also the cheap ones: the pool's liquidity decays with sqrt(time to end_ts);
// - overtime: each one grows both caps by AGENT_OT_EXTRA, all of it usable;
// - smoothing: before Q4 the agent aims at an EMA of the model's distinct reads, not each
//   basket's jump (MarketMemory keeps it), and never buys a side that moves the price away from
//   the model as read, since the EMA lags (most after a gap in the reads); from Q4 on, at the
//   model itself;
// - the clock-back guard: the furthest game clock read on a market (MarketMemory), so a frame
//   that shows the clock run backwards is not traded on. The furthest clock moves on no faster
//   than the wall since the market's last read, plus CLOCK_LEAD_SECS, so one frame with the clock
//   ahead (Q4 time during Q3) cannot hold the market off until the game catches up.
// decide.ts applies them; agent.ts and the simulation keep the memory.

/** Seconds of a quarter, of an overtime, and of regulation. */
export const QUARTER_SECS = 720
export const OT_SECS = 300
export const REGULATION_SECS = 4 * QUARTER_SECS

/**
 * Game seconds played at (period, clock): 0 at tip-off, 2,880 at the end of regulation, plus 300
 * per overtime. A missing clock reads as the start of its period, a clock out of range is clamped
 * to it. Null before period 1.
 */
export function gameElapsed(period: number, clockSecs: number | null): number | null {
  if (period < 1) return null
  const length = period <= 4 ? QUARTER_SECS : OT_SECS
  const clock = Math.min(length, Math.max(0, clockSecs ?? length))
  const start = period <= 4 ? (period - 1) * QUARTER_SECS : REGULATION_SECS + (period - 5) * OT_SECS
  return start + (length - clock)
}

/** What the pace reads of a market: its game's period and clock, its tip-off and end_ts. */
export interface PaceClock {
  period: number
  clockSecs: number | null
  /** Unix seconds. */
  tipoff: number
  endTs: number
}

/**
 * The share of the game left for the pace, in [0, 1]: the smaller of regulation's share left (0
 * from the first overtime) and the market's (its close, end_ts less the end buffer, as a share of
 * its span from tip-off), so a market that closes before the game ends does not strand its
 * reserve. A market whose close is at or before its tip-off has none left.
 */
export function paceLeft(g: PaceClock, now: number, endBufferSecs: number): number {
  const e = gameElapsed(g.period, g.clockSecs)
  const game =
    e === null ? 1 : g.period >= 5 ? 0 : Math.max(0, REGULATION_SECS - e) / REGULATION_SECS
  const close = g.endTs - endBufferSecs
  const span = close - g.tipoff
  const market = span > 0 ? Math.min(1, Math.max(0, close - now) / span) : 0
  return Math.min(game, market)
}

/**
 * The share of the caps the agent may have used: 1 - (1 - head) * left^gamma. At the defaults
 * (head 0.1, gamma 0.5) that holds back 90% at tip-off, 45% at the start of Q4 and 29% at Q4
 * 5:00. 1 in overtime, and 1 with head 1 (pacing off).
 */
export function paceAllowance(left: number, period: number, head: number, gamma: number): number {
  if (period >= 5 || head >= 1) return 1
  return 1 - (1 - head) * left ** gamma
}

/**
 * The (period, clock) at `elapsed` game seconds, the inverse of gameElapsed. The end of regulation
 * (2,880) reads as Q4 0.0, not the start of overtime.
 */
export function clockAt(elapsed: number): { period: number; clockSecs: number } {
  const x = Math.max(0, elapsed)
  if (x <= REGULATION_SECS) {
    const period = Math.min(4, Math.floor(x / QUARTER_SECS) + 1)
    return { period, clockSecs: period * QUARTER_SECS - x }
  }
  const ot = Math.ceil((x - REGULATION_SECS) / OT_SECS) - 1
  return { period: 5 + ot, clockSecs: REGULATION_SECS + (ot + 1) * OT_SECS - x }
}

/**
 * The clock the pace runs on: the read's, or the furthest clock read on the market when that is
 * behind it (MarketMemory, which moves on no faster than the wall). One feed frame with the clock
 * ahead (a Q4 or overtime "0.0" carried over at the start of the period, read as 1 s) then cannot
 * free the reserve the pace holds for the clutch. On a clean game the furthest clock is the
 * read's own, so the pace is the same.
 */
export function pacedClock(g: PaceClock, maxElapsed: number | null): PaceClock {
  const e = gameElapsed(g.period, g.clockSecs)
  if (e === null || maxElapsed === null || maxElapsed >= e) return g
  return { ...g, ...clockAt(maxElapsed) }
}

/** The parameters the pace reads (config.ts AgentParams). */
export interface PaceParams {
  maxPerGame: bigint
  maxSwapsPerGame: number
  paceHead: number
  paceGamma: number
  otExtra: number
  endBufferSecs: number
}

export interface PaceCaps {
  /** The share of the caps usable now (paceAllowance). */
  allowance: number
  /** The per-game caps, grown for each overtime: raw mUSDC, and swaps. */
  capUsdc: bigint
  capSwaps: number
  /** What the agent may have used by now: the caps times the allowance, rounded down. */
  paceUsdc: bigint
  paceSwaps: number
}

/** Shares are taken in parts per billion, so a round share (0.1, 0.55) gives a round cap. */
const PPB = 1_000_000_000
const ppb = (share: number) => Math.round(share * PPB)
const shareOf = (units: bigint, share: number) => (units * BigInt(ppb(share))) / BigInt(PPB)
const shareOfCount = (units: number, share: number) => Math.floor((units * ppb(share)) / PPB)

/** This round's caps on a market: the overtime growth, then the pace. */
export function paceCaps(g: PaceClock, now: number, p: PaceParams): PaceCaps {
  // At most 4 overtimes count, so one bogus period read cannot grow the caps far.
  const ots = Math.min(4, Math.max(0, g.period - 4))
  const capUsdc = p.maxPerGame + shareOf(p.maxPerGame, p.otExtra * ots)
  const capSwaps = p.maxSwapsPerGame + shareOfCount(p.maxSwapsPerGame, p.otExtra * ots)
  const allowance = paceAllowance(
    paceLeft(g, now, p.endBufferSecs),
    g.period,
    p.paceHead,
    p.paceGamma,
  )
  return {
    allowance,
    capUsdc,
    capSwaps,
    paceUsdc: shareOf(capUsdc, allowance),
    paceSwaps: shareOfCount(capSwaps, allowance),
  }
}

/** The EMA over `n` reads after one more: the read itself first, then 2 / (n + 1) of the way. */
export function nextEma(prev: number | null, model: number, n: number): number {
  if (prev === null || n <= 1) return model
  return prev + (2 / (n + 1)) * (model - prev)
}

/** One round's read of a market, as the keeper's DB gave it. */
export interface MarketRead {
  modelProb: number | null
  /** The feed read that wrote the model, Unix seconds. */
  modelAt: number | null
  period: number
  clockSecs: number | null
}

/** What MarketMemory hands decide() for a market (decide.ts MarketView). */
export interface MemoryView {
  /** The EMA of the model's distinct reads so far; null before the first valid one. */
  modelEma: number | null
  /**
   * The furthest game clock read on the market (gameElapsed), from reads with a clock, as far as
   * the wall allows (furthestClock).
   */
  maxElapsed: number | null
}

/**
 * How many game seconds a read's clock may run ahead of the wall seconds since the market's last
 * read with a clock, for the furthest clock to take it as read: a fixed rule. The keeper writes a
 * frame on each feed read that changed (every 15 s) and the agent reads it up to an interval
 * later, so two reads' clocks can be up to a feed period further apart than the reads are. At
 * most config.ts CLOCK_BACK_SECS (30): then one frame ahead, however far, never makes the guard
 * skip a later read whose clock ran on with the wall. A read capped here (a feed silence that
 * ends with the clock far on) leaves the furthest clock behind the game's for a while, which
 * only makes the guard laxer: on the recorded nights of ET 2026-11-27 and 2026-11-25 it skips
 * the same reads as without the cap.
 */
export const CLOCK_LEAD_SECS = 30

/**
 * The furthest game clock after a read at `elapsed`, `wallSecs` after the market's last read with
 * a clock, the furthest being `max` then. The game clock cannot run faster than the wall: a read
 * within the wall seconds plus CLOCK_LEAD_SECS of `max` is taken as read, and one further ahead
 * (a feed frame with Q4 time during Q3) moves it on by the wall seconds only, however long that
 * frame shows. Null `max` (the first read with a clock): the read.
 */
export function furthestClock(max: number | null, elapsed: number, wallSecs: number): number {
  if (max === null || elapsed <= max) return max ?? elapsed
  const wall = Math.max(0, wallSecs)
  return elapsed - max <= wall + CLOCK_LEAD_SECS ? elapsed : max + wall
}

const validModel = (m: number | null): m is number =>
  m !== null && Number.isFinite(m) && m >= 0 && m <= 1

/**
 * Per market, in this process: the EMA of the model's distinct reads (a round whose model time is
 * new moves it once; the same read seen again a round later does not) and the furthest game
 * clock read, as far as the wall allows (furthestClock). A restart starts both again from the
 * next read: the EMA at the raw model, the clock at the next read's, which is all the guard needs
 * once the game runs on.
 */
export class MarketMemory {
  private readonly byMarket = new Map<
    string,
    {
      ema: number | null
      emaAt: number | null
      maxElapsed: number | null
      /** The round's time of the last read with a clock, Unix seconds. */
      clockReadAt: number | null
    }
  >()

  /**
   * One round's read of `market`, read at `now` (the round's time, Unix seconds). `speed`: game
   * seconds per wall second at most, 1 for a live game and the replay speed for a Practice
   * replay, whose clock runs that much faster than the wall.
   */
  observe(
    market: string,
    read: MarketRead,
    smoothReads: number,
    now: number,
    speed = 1,
  ): MemoryView {
    const m = this.byMarket.get(market) ?? {
      ema: null,
      emaAt: null,
      maxElapsed: null,
      clockReadAt: null,
    }
    if (validModel(read.modelProb) && read.modelAt !== null && read.modelAt !== m.emaAt) {
      m.ema = nextEma(m.ema, read.modelProb, smoothReads)
      m.emaAt = read.modelAt
    }
    const e = read.clockSecs === null ? null : gameElapsed(read.period, read.clockSecs)
    if (e !== null) {
      m.maxElapsed = furthestClock(m.maxElapsed, e, (now - (m.clockReadAt ?? now)) * speed)
      m.clockReadAt = now
    }
    this.byMarket.set(market, m)
    return { modelEma: m.ema, maxElapsed: m.maxElapsed }
  }

  /** Markets this round did not read (their game ended, or the market closed): dropped. */
  forgetExcept(read: ReadonlySet<string>): void {
    for (const market of [...this.byMarket.keys()]) {
      if (!read.has(market)) this.byMarket.delete(market)
    }
  }
}
