import { describe, expect, it } from 'vitest'
import { type AgentParams, CLOCK_BACK_SECS, defaultAgentParams } from '../src/agent/config'
import {
  CLOCK_LEAD_SECS,
  clockAt,
  gameElapsed,
  MarketMemory,
  nextEma,
  paceAllowance,
  paceCaps,
  pacedClock,
  paceLeft,
} from '../src/agent/pace'

const NOW = 1_795_003_600
const M = 1_000_000n
/** The pace's defaults, on caps of 2,000 mUSDC and 60 swaps a game. */
const P = { ...defaultAgentParams(), maxPerGame: 2_000n * M, maxSwapsPerGame: 60 }

/**
 * A game read at its tip-off time, whatever its clock says, its market closing (end_ts - 120 s)
 * 3 h later: the game clock alone sets the pace.
 */
const game = (
  period: number,
  clockSecs: number | null,
  o: { tipoff?: number; endTs?: number } = {},
) => ({
  period,
  clockSecs,
  tipoff: o.tipoff ?? NOW,
  endTs: o.endTs ?? NOW + 10_800 + 120,
})

const caps = (g: ReturnType<typeof game>, params: Partial<AgentParams> = {}, now = NOW) =>
  paceCaps(g, now, { ...P, ...params })

describe('gameElapsed', () => {
  it('counts game seconds: 48 minutes of regulation, then 5 per overtime', () => {
    expect(gameElapsed(1, 720)).toBe(0)
    expect(gameElapsed(1, 0)).toBe(720)
    expect(gameElapsed(2, 720)).toBe(720)
    expect(gameElapsed(3, 360)).toBe(1_800)
    expect(gameElapsed(4, 300)).toBe(2_580)
    expect(gameElapsed(4, 0)).toBe(2_880)
    expect(gameElapsed(5, 300)).toBe(2_880)
    expect(gameElapsed(6, 150)).toBe(3_330)
    // A clock out of range is clamped to its period.
    expect(gameElapsed(2, 900)).toBe(720)
    expect(gameElapsed(5, 600)).toBe(2_880)
    expect(gameElapsed(3, -5)).toBe(2_160)
  })

  it('reads a missing clock as the start of its period, and nothing before period 1', () => {
    expect(gameElapsed(2, null)).toBe(720)
    expect(gameElapsed(5, null)).toBe(2_880)
    expect(gameElapsed(0, 720)).toBeNull()
  })
})

describe('paceLeft', () => {
  it('is the share of regulation left, 0 from the first overtime', () => {
    expect(paceLeft(game(1, 720), NOW, 120)).toBe(1)
    expect(paceLeft(game(4, 720), NOW, 120)).toBe(0.25)
    expect(paceLeft(game(4, 0), NOW, 120)).toBe(0)
    expect(paceLeft(game(5, 300), NOW, 120)).toBe(0)
    // Before period 1 (a live game the feed has not clocked yet): all of it.
    expect(paceLeft(game(0, null), NOW, 120)).toBe(1)
  })

  it("is the market's share left when the market closes first", () => {
    // Q2 6:00 (62.5% of regulation left), but 10% of the market's span to its close.
    const tipoff = NOW - 9_000
    const g = game(2, 360, { tipoff, endTs: NOW + 1_000 + 120 })
    expect(paceLeft(g, NOW, 120)).toBeCloseTo(0.1, 12)
    // Past the close, or a close at or before tip-off: none left.
    expect(paceLeft(game(2, 360, { endTs: NOW + 60 }), NOW, 120)).toBe(0)
    expect(paceLeft(game(2, 360, { tipoff: NOW, endTs: NOW + 100 }), NOW, 120)).toBe(0)
  })
})

describe('paceAllowance', () => {
  it('holds back (1 - head) * left^gamma of the caps', () => {
    expect(paceAllowance(1, 1, 0.1, 0.5)).toBeCloseTo(0.1, 12)
    expect(paceAllowance(0.25, 4, 0.1, 0.5)).toBeCloseTo(0.55, 12)
    expect(paceAllowance(300 / 2_880, 4, 0.1, 0.5)).toBeCloseTo(0.7095, 4)
    expect(paceAllowance(0, 4, 0.1, 0.5)).toBe(1)
    // gamma 1 is a straight line.
    expect(paceAllowance(0.5, 2, 0.1, 1)).toBeCloseTo(0.55, 12)
  })

  it('is 1 in overtime and when head is 1 (pacing off)', () => {
    expect(paceAllowance(1, 5, 0.1, 0.5)).toBe(1)
    expect(paceAllowance(1, 1, 1, 0.5)).toBe(1)
    expect(paceAllowance(0.4, 3, 1, 2)).toBe(1)
  })
})

describe('paceCaps', () => {
  it('paces both caps: 10% at tip-off, 55% at the start of Q4, all at the horn', () => {
    expect(caps(game(1, 720))).toMatchObject({ paceUsdc: 200n * M, paceSwaps: 6 })
    expect(caps(game(4, 720))).toMatchObject({ paceUsdc: 1_100n * M, paceSwaps: 33 })
    const clutch = caps(game(4, 300))
    expect(clutch.paceSwaps).toBe(42)
    expect(Number(clutch.paceUsdc) / 1e6).toBeCloseTo(1_419.06, 1)
    expect(caps(game(4, 0))).toMatchObject({
      allowance: 1,
      capUsdc: 2_000n * M,
      capSwaps: 60,
      paceUsdc: 2_000n * M,
      paceSwaps: 60,
    })
  })

  it('grows both caps by AGENT_OT_EXTRA for each overtime, all of it usable', () => {
    expect(caps(game(5, 200))).toEqual({
      allowance: 1,
      capUsdc: 2_200n * M,
      capSwaps: 66,
      paceUsdc: 2_200n * M,
      paceSwaps: 66,
    })
    expect(caps(game(6, 200))).toMatchObject({ capUsdc: 2_400n * M, capSwaps: 72 })
    expect(caps(game(6, 200), { otExtra: 0 })).toMatchObject({ capUsdc: 2_000n * M, capSwaps: 60 })
  })

  it('with AGENT_PACE_HEAD=1, the caps as configured', () => {
    expect(caps(game(1, 720), { paceHead: 1 })).toEqual({
      allowance: 1,
      capUsdc: 2_000n * M,
      capSwaps: 60,
      paceUsdc: 2_000n * M,
      paceSwaps: 60,
    })
  })

  it('never exceeds the caps', () => {
    for (let period = 1; period <= 7; period++) {
      for (const clock of [null, 720, 600, 301, 300, 60, 1, 0]) {
        for (const params of [{}, { paceHead: 0 }, { paceGamma: 2 }, { otExtra: 1 }]) {
          const c = caps(game(period, clock), params)
          expect(c.paceUsdc <= c.capUsdc).toBe(true)
          expect(c.paceSwaps).toBeLessThanOrEqual(c.capSwaps)
          if (period <= 4) {
            expect(c.capUsdc).toBe(P.maxPerGame)
            expect(c.capSwaps).toBe(P.maxSwapsPerGame)
          }
        }
      }
    }
  })
})

describe('nextEma', () => {
  it('starts at the first read and moves 2 / (n + 1) of the way to each new one', () => {
    expect(nextEma(null, 0.5, 8)).toBe(0.5)
    expect(nextEma(0.5, 0.95, 8)).toBeCloseTo(0.6, 12)
    expect(nextEma(0.5, 0.8, 3)).toBeCloseTo(0.65, 12)
    // n = 1: the read itself, exactly.
    expect(nextEma(0.1, 0.3, 1)).toBe(0.3)
  })
})

describe('MarketMemory', () => {
  const read = (
    modelProb: number | null,
    modelAt: number | null,
    period = 2,
    clockSecs: number | null = 400,
  ) => ({
    modelProb,
    modelAt,
    period,
    clockSecs,
  })
  /** A Q3 read at `e` game seconds (Q3 runs from 1,440 to 2,160). */
  const q3 = (e: number) => read(0.5, NOW, 3, 2_160 - e)

  it('moves the EMA once per distinct model read', () => {
    const m = new MarketMemory()
    expect(m.observe('M1', read(0.5, NOW), 8, NOW).modelEma).toBe(0.5)
    // The same read again, a round later: no move.
    expect(m.observe('M1', read(0.5, NOW), 8, NOW + 20).modelEma).toBe(0.5)
    expect(m.observe('M1', read(0.95, NOW + 15), 8, NOW + 40).modelEma).toBeCloseTo(0.6, 12)
    expect(m.observe('M1', read(0.95, NOW + 15), 8, NOW + 60).modelEma).toBeCloseTo(0.6, 12)
    // No model, or an undated or invalid one: the EMA stays.
    expect(m.observe('M1', read(null, NOW + 30), 8, NOW + 80).modelEma).toBeCloseTo(0.6, 12)
    expect(m.observe('M1', read(0.1, null), 8, NOW + 100).modelEma).toBeCloseTo(0.6, 12)
    expect(m.observe('M1', read(1.5, NOW + 45), 8, NOW + 120).modelEma).toBeCloseTo(0.6, 12)
    // Each market keeps its own.
    expect(m.observe('M2', read(0.2, NOW), 8, NOW).modelEma).toBe(0.2)
    expect(new MarketMemory().observe('M1', read(null, null), 8, NOW).modelEma).toBeNull()
  })

  it('keeps the furthest game clock read with a clock', () => {
    const m = new MarketMemory()
    expect(m.observe('M1', read(0.5, NOW, 0, null), 8, NOW).maxElapsed).toBeNull()
    expect(m.observe('M1', read(0.5, NOW, 4, 0), 8, NOW).maxElapsed).toBe(2_880)
    // The frame that shows Q4 12:00 again after the horn does not lower it.
    expect(m.observe('M1', read(0.5, NOW, 4, 720), 8, NOW + 18).maxElapsed).toBe(2_880)
    // A read with no clock does not count.
    expect(m.observe('M2', read(0.5, NOW, 3, null), 8, NOW).maxElapsed).toBeNull()
  })

  it('lets the furthest clock run ahead of the wall by CLOCK_LEAD_SECS at most', () => {
    // Reads 20 wall seconds apart.
    const m = new MarketMemory()
    expect(m.observe('M1', q3(1_860), 8, NOW).maxElapsed).toBe(1_860)
    // The clock ran with the wall, then 20 s plus the lead ahead of the last read: both believed.
    expect(m.observe('M1', q3(1_880), 8, NOW + 20).maxElapsed).toBe(1_880)
    const lead = 1_880 + 20 + CLOCK_LEAD_SECS
    expect(m.observe('M1', q3(lead), 8, NOW + 40).maxElapsed).toBe(lead)
    // One second further is not: the game cannot run faster than the wall, so the furthest clock
    // moves on by the 20 wall seconds since the last read, and no more.
    const far = lead + 20 + CLOCK_LEAD_SECS + 1
    expect(m.observe('M1', q3(far), 8, NOW + 60).maxElapsed).toBe(lead + 20)
  })

  it('moves the furthest clock with the wall on a frame far ahead, however long it shows', () => {
    // Q3 5:00, then a frame with Q4 0:30 (2,850 game seconds) for three reads 20 s apart.
    const m = new MarketMemory()
    expect(m.observe('M1', read(0.5, NOW, 3, 300), 8, NOW).maxElapsed).toBe(1_860)
    for (const [i, at] of [NOW + 20, NOW + 40, NOW + 60].entries()) {
      expect(m.observe('M1', read(0.9, NOW + 20, 4, 30), 8, at).maxElapsed).toBe(
        1_860 + 20 * (i + 1),
      )
    }
    // The real clock again, Q3 4:00 at 60 s: the clock-back guard sees nothing behind it.
    expect(m.observe('M1', read(0.5, NOW + 80, 3, 240), 8, NOW + 80).maxElapsed).toBe(1_920)
  })

  it('never lets one frame ahead make the guard skip a clock that ran with the wall', () => {
    // The furthest clock is then at most the wall plus the lead past the last read, and a later
    // read whose clock ran with the wall is at most the lead behind it.
    expect(CLOCK_LEAD_SECS).toBeLessThanOrEqual(CLOCK_BACK_SECS)
  })

  it('counts the wall seconds from the last read with a clock', () => {
    const m = new MarketMemory()
    m.observe('M1', q3(1_860), 8, NOW)
    // A read with no clock 20 s later, then one 40 s after the clocked read and 40 s plus the
    // lead ahead of it: believed.
    m.observe('M1', read(0.5, NOW, 3, null), 8, NOW + 20)
    const lead = 1_860 + 40 + CLOCK_LEAD_SECS
    expect(m.observe('M1', q3(lead), 8, NOW + 40).maxElapsed).toBe(lead)
    // A clock read that does not raise the furthest one still counts as the last read: the clock
    // stood still for those 20 s (a stoppage), so 40 s plus the lead in the next 20 is too far.
    m.observe('M1', q3(lead), 8, NOW + 60)
    expect(m.observe('M1', q3(lead + 40 + CLOCK_LEAD_SECS), 8, NOW + 80).maxElapsed).toBe(lead + 20)
  })

  it('scales the wall by the replay speed, so a 6x Practice clock is taken as read', () => {
    // Reads 20 wall seconds apart on a replay at 6x: the clock runs 120 game seconds each time.
    const m = new MarketMemory()
    expect(m.observe('M1', q3(1_500), 8, NOW, 6).maxElapsed).toBe(1_500)
    expect(m.observe('M1', q3(1_620), 8, NOW + 20, 6).maxElapsed).toBe(1_620)
    expect(m.observe('M1', q3(1_740), 8, NOW + 40, 6).maxElapsed).toBe(1_740)
    // At 1x the same reads would leave the furthest clock behind the replay's.
    const live = new MarketMemory()
    live.observe('M1', q3(1_500), 8, NOW)
    expect(live.observe('M1', q3(1_620), 8, NOW + 20).maxElapsed).toBe(1_520)
    // Still wall-bounded at 6x: a frame far ahead moves it on by 6 x the wall seconds only.
    expect(m.observe('M1', read(0.9, NOW + 60, 4, 30), 8, NOW + 60, 6).maxElapsed).toBe(1_860)
  })

  it('forgets the markets no longer read', () => {
    const m = new MarketMemory()
    m.observe('M1', read(0.5, NOW), 8, NOW)
    m.observe('M2', read(0.2, NOW), 8, NOW)
    m.forgetExcept(new Set(['M2']))
    expect(m.observe('M1', read(0.9, NOW + 15), 8, NOW + 20).modelEma).toBe(0.9)
    expect(m.observe('M2', read(0.2, NOW), 8, NOW + 20).modelEma).toBe(0.2)
  })
})

describe('clockAt', () => {
  it('is the inverse of gameElapsed, with the end of regulation at Q4 0.0', () => {
    expect(clockAt(0)).toEqual({ period: 1, clockSecs: 720 })
    expect(clockAt(2_175)).toEqual({ period: 4, clockSecs: 705 })
    expect(clockAt(2_880)).toEqual({ period: 4, clockSecs: 0 })
    expect(clockAt(2_881)).toEqual({ period: 5, clockSecs: 299 })
    expect(clockAt(3_180)).toEqual({ period: 5, clockSecs: 0 })
    expect(clockAt(3_181)).toEqual({ period: 6, clockSecs: 299 })
    expect(clockAt(-5)).toEqual({ period: 1, clockSecs: 720 })
    for (const e of [0, 1, 719, 720, 1_441, 2_879, 2_880, 2_990, 3_300, 3_480]) {
      const c = clockAt(e)
      expect(gameElapsed(c.period, c.clockSecs)).toBe(e)
    }
  })
})

describe('pacedClock', () => {
  it('runs on the furthest clock read when the read is ahead of it, else on the read', () => {
    const g = game(4, 1)
    expect(pacedClock(g, 2_175)).toEqual({ ...g, period: 4, clockSecs: 705 })
    expect(pacedClock(g, 2_879)).toBe(g)
    expect(pacedClock(g, 2_900)).toBe(g)
    expect(pacedClock(g, null)).toBe(g)
    expect(pacedClock(game(0, null), 100)).toEqual(game(0, null))
    // Same caps as the read on a clean game; the ahead frame frees no more than Q4 11:45 does.
    expect(paceCaps(pacedClock(g, 2_879), NOW, P)).toEqual(paceCaps(g, NOW, P))
    expect(paceCaps(pacedClock(g, 2_175), NOW, P)).toEqual(paceCaps(game(4, 705), NOW, P))
  })
})
