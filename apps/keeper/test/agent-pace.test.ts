import { describe, expect, it } from 'vitest'
import { type AgentParams, defaultAgentParams } from '../src/agent/config'
import {
  gameElapsed,
  MarketMemory,
  nextEma,
  paceAllowance,
  paceCaps,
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

  it('moves the EMA once per distinct model read', () => {
    const m = new MarketMemory()
    expect(m.observe('M1', read(0.5, NOW), 8).modelEma).toBe(0.5)
    // The same read again, a round later: no move.
    expect(m.observe('M1', read(0.5, NOW), 8).modelEma).toBe(0.5)
    expect(m.observe('M1', read(0.95, NOW + 15), 8).modelEma).toBeCloseTo(0.6, 12)
    expect(m.observe('M1', read(0.95, NOW + 15), 8).modelEma).toBeCloseTo(0.6, 12)
    // No model, or an undated or invalid one: the EMA stays.
    expect(m.observe('M1', read(null, NOW + 30), 8).modelEma).toBeCloseTo(0.6, 12)
    expect(m.observe('M1', read(0.1, null), 8).modelEma).toBeCloseTo(0.6, 12)
    expect(m.observe('M1', read(1.5, NOW + 45), 8).modelEma).toBeCloseTo(0.6, 12)
    // Each market keeps its own.
    expect(m.observe('M2', read(0.2, NOW), 8).modelEma).toBe(0.2)
    expect(new MarketMemory().observe('M1', read(null, null), 8).modelEma).toBeNull()
  })

  it('keeps the furthest game clock read with a clock', () => {
    const m = new MarketMemory()
    expect(m.observe('M1', read(0.5, NOW, 0, null), 8).maxElapsed).toBeNull()
    expect(m.observe('M1', read(0.5, NOW, 4, 0), 8).maxElapsed).toBe(2_880)
    // The frame that shows Q4 12:00 again after the horn does not lower it.
    expect(m.observe('M1', read(0.5, NOW, 4, 720), 8).maxElapsed).toBe(2_880)
    // A read with no clock does not count.
    expect(m.observe('M2', read(0.5, NOW, 3, null), 8).maxElapsed).toBeNull()
  })

  it('forgets the markets no longer read', () => {
    const m = new MarketMemory()
    m.observe('M1', read(0.5, NOW), 8)
    m.observe('M2', read(0.2, NOW), 8)
    m.forgetExcept(new Set(['M2']))
    expect(m.observe('M1', read(0.9, NOW + 15), 8).modelEma).toBe(0.9)
    expect(m.observe('M2', read(0.2, NOW), 8).modelEma).toBe(0.2)
  })
})
