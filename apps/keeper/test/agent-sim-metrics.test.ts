import { describe, expect, it } from 'vitest'
import { defaultAgentParams } from '../src/agent/config'
import type { SimRun, SimTrade } from '../src/agent/sim'
import type { SimFixture } from '../src/agent/sim-fixture'
import {
  formatClock,
  gameMetrics,
  metricsTables,
  overallMetrics,
  quarterOf,
} from '../src/agent/sim-metrics'

const P = defaultAgentParams()
const M = 1_000_000n

/**
 * A tiny game, 100 s per quarter: the model 0.5, 0.6, 0.4, then 0.7 and 0.8 in Q4 (the last 5
 * minutes from 1400), the horn at 1500 and the Final read at 1550.
 */
const fixture: SimFixture = {
  schema: 'horagon.agent-sim.v1',
  gameId: 'nba-tiny',
  gameDate: '2026-11-27',
  home: 'HOM',
  away: 'AWY',
  tipoff: 1_000,
  finalTs: 1_550,
  market: { pubkey: 'M1', startTs: 0, endTs: 5_000, initialPriceBps: 5000, seedUsdc: 1000 },
  snapshots: [
    [1_000, 1, 720, 0.5],
    [1_100, 2, 720, 0.6],
    [1_200, 3, 720, 0.4],
    [1_300, 4, 720, 0.7],
    [1_400, 4, 200, 0.8],
    [1_500, 4, 0, 1],
    [1_550, 4, null, 1],
  ],
  prices: [[0, 0.5]],
  fanTrades: [],
  activity: {
    agentSwaps: 0,
    agentVolumeUsdc: 0,
    fanSwaps: 0,
    fanVolumeUsdc: 0,
    lastAgentTradeTs: null,
    lastFanTradeTs: null,
  },
  fetchedAt: 2_000,
}

const t = (ts: number, side: 'yes' | 'no', usdc: bigint, before: number, after: number) =>
  ({
    ts,
    who: 'agent',
    side,
    amountIn: usdc * M,
    priceBefore: before,
    priceAfter: after,
  }) satisfies SimTrade

const trades: SimTrade[] = [
  t(1_150, 'yes', 10n, 0.5, 0.55),
  t(1_250, 'no', 20n, 0.55, 0.45),
  t(1_350, 'yes', 30n, 0.45, 0.65),
  t(1_450, 'yes', 40n, 0.65, 0.75),
]

const run: SimRun = {
  gameId: 'nba-tiny',
  source: 'sim',
  trades,
  path: [[0, 0.5], ...trades.map((x) => [x.ts, x.priceAfter] as [number, number])],
  rounds: 30,
  skips: {},
}

describe('gameMetrics on a tiny game', () => {
  const m = gameMetrics(fixture, run, P)

  it('counts swaps and spend by quarter and in the last 5 minutes', () => {
    expect(m.swaps).toBe(4)
    expect(m.spendUsdc).toBe(100)
    expect(m.quarters.Q1).toMatchObject({ swaps: 0, spendUsdc: 0 })
    expect(m.quarters.Q2).toMatchObject({ swaps: 1, spendUsdc: 10 })
    expect(m.quarters.Q3).toMatchObject({ swaps: 1, spendUsdc: 20 })
    expect(m.quarters.Q4).toMatchObject({ swaps: 2, spendUsdc: 70 })
    expect(m.quarters.OT).toMatchObject({ swaps: 0, spendUsdc: 0, meanGap: null, secs: 0 })
    expect(m.clutch).toMatchObject({ swaps: 1, spendUsdc: 40 })
  })

  it('weights |price - model| by time, leaving out the horn', () => {
    expect(m.quarters.Q1.meanGap).toBeCloseTo(0, 9)
    expect(m.quarters.Q1.secs).toBe(100)
    // Q2: 50 s at 0.10, then 50 s at 0.05.
    expect(m.quarters.Q2.meanGap).toBeCloseTo(0.075, 9)
    expect(m.quarters.Q2.maxGap).toBeCloseTo(0.1, 9)
    expect(m.quarters.Q3.meanGap).toBeCloseTo(0.1, 9)
    expect(m.quarters.Q3.maxGap).toBeCloseTo(0.15, 9)
    // Q4: 0.25, 0.05, 0.15, 0.05 for 50 s each; the horn (1500 on) does not count.
    expect(m.quarters.Q4.meanGap).toBeCloseTo(0.125, 9)
    expect(m.quarters.Q4.maxGap).toBeCloseTo(0.25, 9)
    expect(m.quarters.Q4.secs).toBe(200)
    expect(m.maxGapQ4).toBeCloseTo(0.25, 9)
    expect(m.clutch.meanGap).toBeCloseTo(0.1, 9)
    expect(m.clutch.maxGap).toBeCloseTo(0.15, 9)
    expect(m.clutch.secs).toBe(100)
  })

  it('counts side changes within 120 s as flips', () => {
    // yes -> no after 100 s, no -> yes after 100 s; yes -> yes is no flip.
    expect(m.flips).toBe(2)
    expect(gameMetrics(fixture, run, P, { flipSecs: 99 }).flips).toBe(0)
  })

  it('reads what is left at the start of Q4 and when the last trade came', () => {
    expect(m.atQ4).toEqual({
      ts: 1_300,
      swapsLeft: P.maxSwapsPerGame - 2,
      budgetLeftUsdc: Number(P.maxPerGame / M) - 30,
    })
    expect(m.lastTrade).toEqual({ ts: 1_450, period: 4, clockSecs: 200 })
    expect(m.endPrice).toBeCloseTo(0.75, 9)
  })

  it('says when a cap ran out: the swap count, or the budget under AGENT_MIN_SWAP', () => {
    expect(m.capOut).toBeNull()
    const swaps = gameMetrics(fixture, run, { ...P, maxSwapsPerGame: 3 })
    expect(swaps.capOut).toEqual({ cap: 'swaps', ts: 1_350, period: 4, clockSecs: 720 })
    const budget = gameMetrics(fixture, run, { ...P, maxPerGame: 60n * M + M / 2n })
    expect(budget.capOut).toEqual({ cap: 'budget', ts: 1_350, period: 4, clockSecs: 720 })
  })

  it('has no Q4 numbers for a game that never reached Q4, and no last trade without trades', () => {
    const short = { ...fixture, snapshots: fixture.snapshots.slice(0, 3), finalTs: null }
    const quiet = gameMetrics(short, { ...run, trades: [], path: [[0, 0.5]] }, P)
    expect(quiet.atQ4).toBeNull()
    expect(quiet.lastTrade).toBeNull()
    expect(quiet.quarters.Q4.meanGap).toBeNull()
    expect(quiet.maxGapQ4).toBeNull()
    expect(quiet.flips).toBe(0)
    expect(quiet.capOut).toBeNull()
  })

  it('leaves spend unknown when a trade size is unknown', () => {
    const unsized = {
      ...run,
      trades: trades.map((x, i) => (i === 0 ? { ...x, amountIn: null } : x)),
    }
    const u = gameMetrics(fixture, unsized, P)
    expect(u.spendUsdc).toBeNull()
    expect(u.quarters.Q2.spendUsdc).toBeNull()
    expect(u.quarters.Q3.spendUsdc).toBe(20)
    expect(u.atQ4?.budgetLeftUsdc).toBeNull()
  })

  it('counts the agent only, never a fan trade', () => {
    const fan: SimTrade = { ...t(1_160, 'no', 10n, 0.55, 0.54), who: 'fan' }
    const withFan = { ...run, trades: [trades[0] as SimTrade, fan, ...trades.slice(1)] }
    const f = gameMetrics(fixture, withFan, P)
    expect(f.swaps).toBe(4)
    expect(f.flips).toBe(2)
  })
})

describe('overallMetrics', () => {
  it('sums the counts and pools the gaps by time', () => {
    const a = gameMetrics(fixture, run, P)
    const b = gameMetrics(fixture, { ...run, trades: [], path: [[0, 0.5]] }, P)
    const all = overallMetrics([a, b], P)
    expect(all.games).toBe(2)
    expect(all.swaps).toBe(4)
    expect(all.spendUsdc).toBe(100)
    expect(all.quarters.Q4.swaps).toBe(2)
    // b holds 0.5 all game: Q2 gap 0.1 for 100 s; pooled with a's 0.075 over 100 s.
    expect(all.quarters.Q2.meanGap).toBeCloseTo((0.075 + 0.1) / 2, 9)
    expect(all.quarters.Q2.secs).toBe(200)
    expect(all.maxGapQ4).toBeCloseTo(0.3, 9)
    expect(all.meanMaxGapQ4).toBeCloseTo((0.25 + 0.3) / 2, 9)
    expect(all.flips).toBe(2)
    expect(all.atQ4.games).toBe(2)
    expect(all.atQ4.meanSwapsLeft).toBeCloseTo(P.maxSwapsPerGame - 1, 9)
    expect(all.atQ4.outOfSwaps).toBe(0)
    expect(all.lastTradeLate).toBe(1)
    expect(all.gamesWithTrades).toBe(1)
    expect(all.capOut).toEqual({ swaps: 0, budget: 0, beforeQ4: 0 })
    const capped = gameMetrics(fixture, run, { ...P, maxSwapsPerGame: 2 })
    expect(overallMetrics([capped, b], P).capOut).toEqual({ swaps: 1, budget: 0, beforeQ4: 1 })
    expect(all.atQ4.outOfBudget).toBe(0)
    // 70 mUSDC left at Q4 is less than one full-size swap.
    const thin = gameMetrics(fixture, run, { ...P, maxPerGame: 100n * M })
    expect(overallMetrics([thin, b], P).atQ4).toMatchObject({ outOfBudget: 1, outOfSwaps: 0 })
  })
})

describe('helpers', () => {
  it('names quarters and clocks', () => {
    expect([0, 1, 4, 5, 7].map(quarterOf)).toEqual([null, 'Q1', 'Q4', 'OT', 'OT'])
    expect(formatClock({ period: 3, clockSecs: 398 })).toBe('Q3 6:38')
    expect(formatClock({ period: 5, clockSecs: 9 })).toBe('OT1 0:09')
    expect(formatClock({ period: 4, clockSecs: null })).toBe('Q4 -')
  })

  it('renders the tables with a row per game and the overall row', () => {
    const a = gameMetrics(fixture, run, P)
    const text = metricsTables([{ label: 'AWY@HOM', metrics: a }], overallMetrics([a], P))
    expect(text).toContain('| AWY@HOM |')
    expect(text).toContain('| Overall |')
    expect(text).toContain('Q4 3:20')
    expect(text).toContain('Cap out')
    expect(text.split('\n').filter((l) => l.startsWith('|')).length).toBe(2 * (2 + 2))
  })
})
