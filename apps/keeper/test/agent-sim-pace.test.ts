import { describe, expect, it } from 'vitest'
import {
  CHOSEN,
  CHOSEN_PARAMS,
  HOLDOUT,
  paceGame,
  summarize,
  syntheticOvertime,
  TUNE,
} from '../scripts/agent-pace'
import { loadFixtures } from '../scripts/agent-sim'
import { defaultAgentParams } from '../src/agent/config'
import {
  PRE_PACE_PARAMS,
  type SimRun,
  simulateGame,
  snapshotIndexAt,
  TODAY_TERMS,
  withMarketTerms,
} from '../src/agent/sim'
import type { SimFixture, SimSnapshot } from '../src/agent/sim-fixture'
import {
  allowance,
  gameElapsed,
  NEUTRAL,
  type PaceConfig,
  pacePolicy,
  smoothedModel,
} from '../src/agent/sim-pace'

const T0 = 1_795_824_000
const P = defaultAgentParams()
const M = 1_000_000n

/**
 * A game read every 15 s while its clock runs 5 s, from Q1 12:00 to the horn of `periods`
 * (4, or 5 and up with overtimes), the model a function of the period and clock. Market seeded
 * with 1,000, end_ts S + 3h.
 */
function scripted(
  model: (period: number, clock: number, ts: number) => number,
  o: { periods?: number; open?: number } = {},
): SimFixture {
  const snapshots: SimSnapshot[] = []
  let ts = T0
  for (let period = 1; period <= (o.periods ?? 4); period++) {
    const length = period <= 4 ? 720 : 300
    for (let clock = length; clock >= 0; clock -= 5) {
      snapshots.push([ts, period, clock, model(period, clock, ts)])
      ts += 15
    }
  }
  const finalTs = ts + 15
  snapshots.push([finalTs, o.periods ?? 4, null, model(o.periods ?? 4, 0, finalTs)])
  return {
    schema: 'horagon.agent-sim.v1',
    gameId: 'nba-pace',
    gameDate: '2026-12-01',
    home: 'HOM',
    away: 'AWY',
    tipoff: T0,
    finalTs,
    market: {
      pubkey: 'M1',
      startTs: T0 - 3_600,
      endTs: T0 + 10_800,
      initialPriceBps: Math.round((o.open ?? 0.5) * 10_000),
      seedUsdc: 1_000,
    },
    snapshots,
    prices: [[T0 - 3_600, o.open ?? 0.5]],
    fanTrades: [],
    activity: {
      agentSwaps: 0,
      agentVolumeUsdc: 0,
      fanSwaps: 0,
      fanVolumeUsdc: 0,
      lastAgentTradeTs: null,
      lastFanTradeTs: null,
    },
    fetchedAt: finalTs + 60,
  }
}

const agent = (run: SimRun) => run.trades.filter((t) => t.who === 'agent')
const snapAt = (f: SimFixture, ts: number) =>
  f.snapshots[snapshotIndexAt(f.snapshots, ts)] as SimSnapshot
const cfg = (patch: Partial<PaceConfig>): PaceConfig => ({ ...NEUTRAL, ...patch })
const flips = (run: SimRun, secs: number) => {
  const a = agent(run)
  return a.filter(
    (t, i) => i > 0 && a[i - 1]?.side !== t.side && t.ts - (a[i - 1]?.ts ?? 0) <= secs,
  ).length
}

describe('gameElapsed', () => {
  it('counts game seconds over 48 minutes, plus 5 per overtime', () => {
    expect(gameElapsed(1, 720)).toBe(0)
    expect(gameElapsed(3, 360)).toBe(1_800)
    expect(gameElapsed(4, 0)).toBe(2_880)
    expect(gameElapsed(5, 300)).toBe(2_880)
    expect(gameElapsed(6, 150)).toBe(3_330)
    // No clock: the start of its period. Before tip-off: none.
    expect(gameElapsed(2, null)).toBe(720)
    expect(gameElapsed(0, 720)).toBeNull()
  })
})

describe('allowance', () => {
  const power = { kind: 'power', head: 0.1, gamma: 0.5 } as const

  it('holds back (1 - head) * sqrt(game time left / 48 min) of the caps through regulation', () => {
    expect(allowance(power, 1, 720)).toBeCloseTo(0.1, 9)
    expect(allowance(power, 4, 720)).toBeCloseTo(0.55, 9)
    expect(allowance(power, 4, 300)).toBeCloseTo(1 - 0.9 * Math.sqrt(300 / 2_880), 9)
    expect(allowance(power, 4, 60)).toBeCloseTo(0.87, 2)
    expect(allowance(power, 4, 0)).toBe(1)
    expect(allowance(power, 5, 300)).toBe(1)
    // gamma 1 is a straight line.
    expect(allowance({ ...power, gamma: 1 }, 3, 0)).toBeCloseTo(0.1 + 0.9 * 0.75, 9)
    // Overtime share: regulation tops out under it, the first overtime frees it.
    expect(allowance({ ...power, otShare: 0.1 }, 4, 0)).toBeCloseTo(0.9, 9)
    expect(allowance({ ...power, otShare: 0.1 }, 5, 300)).toBe(1)
  })

  it('reads the market clock too, so a market closing before the game ends frees its reserve', () => {
    const market = { tipoff: T0, endTs: T0 + 7_800, endBufferSecs: 120 }
    // Q3 6:00 on the game clock, but only 10% of the market's span to its close.
    const now = T0 + 0.9 * (7_800 - 120)
    const s = { ...power, marketClock: true }
    expect(allowance(power, 3, 360, { ...market, now })).toBeCloseTo(1 - 0.9 * Math.sqrt(0.375), 9)
    expect(allowance(s, 3, 360, { ...market, now })).toBeCloseTo(1 - 0.9 * Math.sqrt(0.1), 9)
    // Early in the market's span the game clock rules.
    expect(allowance(s, 3, 360, { ...market, now: T0 + 60 })).toBeCloseTo(
      1 - 0.9 * Math.sqrt(0.375),
      9,
    )
    // Past the close: all of it.
    expect(allowance(s, 2, 360, { ...market, now: T0 + 7_800 })).toBe(1)
  })

  it('reserve schedules: linear over Q1-Q3, then a step, a line or a clutch release in Q4', () => {
    const r = { head: 0.1, reserve: 0.4, clutchShare: 0.15, otShare: 0.1 }
    const step = { ...r, release: 'step' } as const
    expect(allowance(step, 1, 720)).toBeCloseTo(0.1, 9)
    expect(allowance(step, 3, 0)).toBeCloseTo(0.6, 9)
    expect(allowance(step, 4, 719)).toBeCloseTo(0.9, 9)
    expect(allowance(step, 5, 300)).toBe(1)
    expect(allowance(step, 0, null)).toBe(0.1)
    expect(allowance({ ...r, release: 'linear' }, 4, 360)).toBeCloseTo(0.75, 9)
    expect(allowance({ ...r, release: 'clutch' }, 4, 301)).toBeCloseTo(0.75, 9)
    expect(allowance({ ...r, release: 'clutch' }, 4, 300)).toBeCloseTo(0.9, 9)
  })
})

describe('smoothedModel', () => {
  const reads: SimSnapshot[] = [
    [T0, 1, 720, 0.5],
    [T0 + 15, 1, 715, 0.6],
    [T0 + 30, 1, 715, 0.8],
    [T0 + 45, 1, 700, null],
  ]

  it('returns the last read, a median or an EMA of the reads', () => {
    expect(smoothedModel(reads, { kind: 'none' })).toBe(0.8)
    expect(smoothedModel(reads, { kind: 'median', n: 3 })).toBe(0.6)
    expect(smoothedModel(reads, { kind: 'median', n: 2 })).toBeCloseTo(0.7, 9)
    // alpha 0.5: 0.5 -> 0.55 -> 0.675.
    expect(smoothedModel(reads, { kind: 'ema', n: 3 })).toBeCloseTo(0.675, 9)
    expect(smoothedModel([], { kind: 'ema', n: 3 })).toBeNull()
  })

  it('over game time, a read on a stopped clock waits for the clock to run', () => {
    // 0.5 held for 5 game seconds; 0.6 was read at 715 and replaced by 0.8 with the clock
    // stopped there, so neither has counted yet.
    const smoothing = { kind: 'emaGame', tauSecs: 5 } as const
    expect(smoothedModel(reads, smoothing)).toBe(0.5)
    // Once the clock runs 5 s on 0.8, the EMA moves 1 - 1/e of the way to it.
    const ran: SimSnapshot[] = [...reads, [T0 + 60, 1, 710, 0.8]]
    expect(smoothedModel(ran, smoothing)).toBeCloseTo(0.5 + (1 - Math.exp(-1)) * 0.3, 9)
  })
})

describe('pacePolicy', () => {
  it('neutral, it is decide() as it ran before pacing', () => {
    const f = scripted((period) => (period >= 2 ? 0.7 : 0.5))
    const params = PRE_PACE_PARAMS
    expect(agent(simulateGame(f, { policy: pacePolicy(NEUTRAL), params }))).toEqual(
      agent(simulateGame(f, { params })),
    )
    // decide()'s own pace rules stay off inside the study's policies, whatever the parameters.
    expect(agent(simulateGame(f, { policy: pacePolicy(NEUTRAL) }))).toEqual(
      agent(simulateGame(f, { params: { ...PRE_PACE_PARAMS, maxSwapsPerGame: 60 } })),
    )
  })

  it('paces spend and swaps by game time', () => {
    // The model jumps to 0.95 at tip-off: unpaced, the agent buys its way there at once.
    const f = scripted(() => 0.95)
    const sum = (ts: SimRun['trades']) => ts.reduce((s, t) => s + (t.amountIn ?? 0n), 0n)
    const minute = (run: SimRun) => sum(agent(run).filter((t) => t.ts < T0 + 60))
    expect(minute(simulateGame(f, { params: PRE_PACE_PARAMS }))).toBe(300n * M)
    const schedule = { kind: 'power', head: 0.1, gamma: 0.5 } as const
    const run = simulateGame(f, { policy: pacePolicy(cfg({ schedule })) })
    let spent = 0n
    for (const [i, t] of agent(run).entries()) {
      spent += t.amountIn ?? 0n
      const snap = snapAt(f, t.ts)
      const a = allowance(schedule, snap[1], snap[2])
      expect(Number(spent)).toBeLessThanOrEqual(a * Number(P.maxPerGame) + 1)
      expect(i + 1).toBeLessThanOrEqual(Math.floor(a * P.maxSwapsPerGame))
    }
    // The tip-off allowance is 10%: 200 mUSDC, growing slowly.
    expect(minute(run)).toBeGreaterThanOrEqual(200n * M)
    expect(minute(run)).toBeLessThan(210n * M)
  })

  it('holds a reversal of side for more than holdWallSecs since the last trade', () => {
    // The model swings 10 points either way every 45 s.
    const f = scripted((_, __, ts) => (Math.floor((ts - T0) / 45) % 2 ? 0.4 : 0.6))
    const loose = simulateGame(f, { policy: pacePolicy(NEUTRAL) })
    expect(flips(loose, 120)).toBeGreaterThan(5)
    const held = simulateGame(f, { policy: pacePolicy(cfg({ holdWallSecs: 120 })) })
    expect(flips(held, 120)).toBe(0)
    expect(agent(held).length).toBeGreaterThan(5)
    // A wider gap for a reversal, a hold in game seconds, a hold that gives way to a big gap.
    expect(flips(simulateGame(f, { policy: pacePolicy(cfg({ reverseX: 5 })) }), 120)).toBe(0)
    // 60 game seconds run in 180 s of wall time here.
    expect(flips(simulateGame(f, { policy: pacePolicy(cfg({ holdGameSecs: 60 })) }), 120)).toBe(0)
    expect(
      flips(
        simulateGame(f, { policy: pacePolicy(cfg({ holdWallSecs: 120, holdBreakX: 1 })) }),
        120,
      ),
    ).toBeGreaterThan(0)
  })

  it('smooths the target before Q4 only', () => {
    // Two reads 8 points up, once in Q2 and once in Q4.
    const spike = (period: number, clock: number) =>
      (period === 2 || period === 4) && (clock === 400 || clock === 395) ? 0.58 : 0.5
    const f = scripted(spike)
    const raw = agent(simulateGame(f, { policy: pacePolicy(NEUTRAL) }))
    expect(raw.length).toBeGreaterThanOrEqual(2)
    for (const smoothing of [
      { kind: 'emaReads', n: 8 },
      { kind: 'ema', n: 8 },
    ] as const) {
      const smooth = agent(
        simulateGame(f, { policy: pacePolicy(cfg({ smoothing, smoothEarlyOnly: true })) }),
      )
      // The Q2 spike moves the EMA under the band; the Q4 one is traded on.
      expect(smooth.length).toBeGreaterThan(0)
      for (const t of smooth) {
        const snap = snapAt(f, t.ts)
        expect(snap[1]).toBe(4)
      }
    }
  })

  it('does not trade on a read whose game clock ran backwards', () => {
    // After the horn of Q4 the feed shows Q4 12:00 again for 90 s, with a model far from the
    // price, then Final.
    const f = scripted(() => 0.5)
    const at = (f.snapshots.at(-2) as SimSnapshot)[0]
    f.snapshots.splice(-1, 1, [at + 40, 4, 720, 0.9], [at + 130, 4, null, 0.5])
    f.finalTs = at + 130
    const loose = agent(simulateGame(f, { policy: pacePolicy(NEUTRAL) }))
    expect(loose.some((t) => t.ts >= at + 40)).toBe(true)
    const guarded = agent(simulateGame(f, { policy: pacePolicy(cfg({ regressionSecs: 30 })) }))
    expect(guarded.some((t) => t.ts >= at + 40)).toBe(false)
  })

  it('extends both caps for each overtime', () => {
    // The model runs away in Q1 (the 10 swaps go), then the overtime swings back.
    const f = scripted((period) => (period >= 5 ? 0.2 : 0.99), { periods: 5 })
    const params = { ...PRE_PACE_PARAMS, maxSwapsPerGame: 10 }
    const plain = agent(simulateGame(f, { params }))
    expect(plain.length).toBe(10)
    expect(plain.some((t) => t.side === 'no')).toBe(false)
    const extra = agent(simulateGame(f, { policy: pacePolicy(cfg({ otExtra: 0.1 })), params }))
    const ot = extra.filter((t) => t.side === 'no')
    expect(ot.length).toBe(1)
    expect(ot[0]?.amountIn ?? 0n).toBeLessThanOrEqual(P.maxPerSwap)
  })

  it('persistence, follow, floor, phase bands and a minimum paced swap', () => {
    const f = scripted((period) => (period >= 2 ? 0.995 : 0.5))
    const base = agent(simulateGame(f, { policy: pacePolicy(NEUTRAL) }))
    // Persistence: the first round beyond the band waits for the second.
    const persist = agent(simulateGame(f, { policy: pacePolicy(cfg({ persist: 2 })) }))
    expect((persist[0]?.ts ?? 0) - (base[0]?.ts ?? 0)).toBe(P.intervalSecs)
    // Floor: the price stops short of 3% from the edge.
    const floor = agent(simulateGame(f, { policy: pacePolicy(cfg({ floor: 0.03 })) }))
    expect(Math.max(...floor.map((t) => t.priceAfter))).toBeLessThanOrEqual(0.97)
    // Follow: each swap closes part of the gap (uncapped, one swap would land on the target).
    const big = { maxPerSwap: 2_000n * M }
    const half = agent(simulateGame(f, { policy: pacePolicy(cfg({ follow: 0.5 })), params: big }))
    expect(half[0]?.priceAfter ?? 1).toBeLessThan(0.8)
    // An early band of 0.6: nothing before Q4.
    const early = agent(simulateGame(f, { policy: pacePolicy(cfg({ bandEarly: 0.6 })) }))
    expect(early.length).toBeGreaterThan(0)
    for (const t of early) {
      expect(snapAt(f, t.ts)[1]).toBe(4)
    }
    // Minimum paced swap: fewer crumbs under 10 mUSDC from a binding allowance.
    const schedule = { kind: 'power', head: 0.1, gamma: 0.5 } as const
    const crumbs = (minPacedUsdc: number) =>
      agent(simulateGame(f, { policy: pacePolicy(cfg({ schedule, minPacedUsdc })) })).filter(
        (t) => (t.amountIn ?? 0n) < 10n * M,
      ).length
    expect(crumbs(0)).toBeGreaterThan(crumbs(10))
  })
})

describe('the chosen pace on the recorded games', () => {
  const fixtures = loadFixtures().map((f) => withMarketTerms(f, TODAY_TERMS))
  const baseline = { name: 'baseline', cfg: NEUTRAL }
  const chosen = { name: 'chosen', cfg: CHOSEN, params: CHOSEN_PARAMS }
  const night = (date: string, c: typeof chosen | typeof baseline) =>
    summarize(fixtures.filter((f) => f.gameDate === date).map((f) => paceGame(f, c)))

  it('halves the weighted gap on the tuning night and the holdout, with no flip', () => {
    for (const date of [TUNE, HOLDOUT]) {
      const before = night(date, baseline)
      const after = night(date, chosen)
      expect(after.weighted).toBeLessThan(before.weighted / 1.8)
      expect(after.clutchMean).toBeLessThan(before.clutchMean / 3)
      expect(after.flips).toBe(0)
      // Every close game keeps swaps and budget for its last 5 minutes.
      expect(after.closeGames).toBeGreaterThan(0)
      expect(after.closeMinSwaps).toBeGreaterThanOrEqual(10)
      expect(after.closeMinBudget).toBeGreaterThanOrEqual(400)
    }
  })

  it('keeps MIA@NYK on the model through Q4', () => {
    const mia = fixtures.find((f) => f.gameId === 'nba-401909326') as SimFixture
    const before = paceGame(mia, baseline)
    const after = paceGame(mia, chosen)
    expect(before.m.quarters.Q4.meanGap ?? 0).toBeGreaterThan(0.15)
    expect(after.m.quarters.Q4.meanGap ?? 1).toBeLessThan(0.1)
    expect(after.m.clutch.swaps).toBeGreaterThan(5)
    expect(after.m.endPrice).toBeLessThan(0.15)
  })

  it("is what the agent's own decide() does at the defaults, and the baseline is decide() before pacing", () => {
    const games = [...fixtures, ...[1, 2, 3].map((seed) => syntheticOvertime(seed))]
    const shape = (run: SimRun) => agent(run).map((t) => [t.ts, t.side])
    for (const f of games) {
      // decide() at the defaults: the chosen policy's trades, at the same rounds on the same
      // sides; the sizes agree to a few raw units (the pace rounds its shares exactly).
      const built = simulateGame(f)
      const study = simulateGame(f, {
        policy: pacePolicy(CHOSEN),
        params: { ...PRE_PACE_PARAMS, ...CHOSEN_PARAMS },
      })
      expect(shape(built), f.gameId).toEqual(shape(study))
      for (const [i, t] of agent(built).entries()) {
        const other = agent(study)[i]?.amountIn ?? 0n
        const diff = (t.amountIn ?? 0n) - other
        expect(diff <= 10n && diff >= -10n, f.gameId).toBe(true)
      }
      // decide() with the parameters before pacing: the study's baseline, trade for trade.
      const params = PRE_PACE_PARAMS
      expect(simulateGame(f, { params }).trades, f.gameId).toEqual(
        simulateGame(f, { policy: pacePolicy(NEUTRAL), params }).trades,
      )
    }
  })

  it('trades through an overtime', () => {
    for (const seed of [1, 2, 3]) {
      const g = paceGame(syntheticOvertime(seed), chosen)
      expect(g.m.quarters.OT.swaps).toBeGreaterThan(0)
      expect(g.m.flips).toBe(0)
    }
  })
})
