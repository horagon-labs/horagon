import { quoteSwap } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import { loadFixtures } from '../scripts/agent-sim'
import { defaultAgentParams } from '../src/agent/config'
import { decide as baselineDecide, type Decision } from '../src/agent/decide'
import {
  type Policy,
  type PolicyPast,
  PRE_PACE_PARAMS,
  poolAt,
  realRun,
  type SimRun,
  simulateGame,
  simWindow,
  TODAY_TERMS,
  withMarketTerms,
} from '../src/agent/sim'
import type { SimFixture, SimSnapshot } from '../src/agent/sim-fixture'
import { type GameMetrics, gameMetrics } from '../src/agent/sim-metrics'

const T0 = 1_795_824_000
const P = defaultAgentParams()
/** The agent as it ran on the recorded nights, before pacing. */
const PRE = { ...P, ...PRE_PACE_PARAMS }
const M = 1_000_000n
/** A run of the agent before pacing. */
const prePace = (f: SimFixture, o: Parameters<typeof simulateGame>[1] = {}) =>
  simulateGame(f, { ...o, params: { ...PRE_PACE_PARAMS, ...o.params } })

function fixture(patch: Partial<SimFixture> = {}): SimFixture {
  return {
    schema: 'horagon.agent-sim.v1',
    gameId: 'nba-sim',
    gameDate: '2026-11-27',
    home: 'HOM',
    away: 'AWY',
    tipoff: T0,
    finalTs: null,
    market: {
      pubkey: 'M1',
      startTs: T0 - 3_600,
      endTs: T0 + 10_800,
      initialPriceBps: 5000,
      seedUsdc: 1000,
    },
    snapshots: [],
    prices: [[T0 - 3_600, 0.5]],
    fanTrades: [],
    activity: {
      agentSwaps: 0,
      agentVolumeUsdc: 0,
      fanSwaps: 0,
      fanVolumeUsdc: 0,
      lastAgentTradeTs: null,
      lastFanTradeTs: null,
    },
    fetchedAt: T0 + 20_000,
    ...patch,
  }
}

/** A snapshot every `every` s from `from` to before `to`, the clock running with the wall. */
function steady(
  from: number,
  to: number,
  model: number | ((ts: number) => number),
  o: { period?: number; clock?: number; every?: number } = {},
): SimSnapshot[] {
  const every = o.every ?? 15
  const out: SimSnapshot[] = []
  for (let ts = from; ts < to; ts += every) {
    const clock = Math.max(1, (o.clock ?? 715) - (ts - from))
    out.push([ts, o.period ?? 1, clock, typeof model === 'number' ? model : model(ts)])
  }
  return out
}

const agentTrades = (run: SimRun) => run.trades.filter((t) => t.who === 'agent')

describe('poolAt', () => {
  it('rebuilds a market the way the program seeded it', () => {
    // L0 of the 2026-11-27 featured market, read from the chain: 9050980.4789 (seed 1000 at
    // 78.84%, created 14394 s before its end).
    const f = fixture({
      market: {
        pubkey: 'M1',
        startTs: 1_795_820_406,
        endTs: 1_795_834_800,
        initialPriceBps: 7884,
        seedUsdc: 1000,
      },
    })
    const pool = poolAt(f, 0.7884, f.market.startTs)
    expect(pool.lZero / 9_050_980.4789).toBeCloseTo(1, 6)
    // The larger reserve is the seed.
    expect(Math.max(pool.reserveYes, pool.reserveNo)).toBeCloseTo(1_000 * 1e6, 0)
  })
})

describe('simulateGame', () => {
  const rising = fixture({
    finalTs: T0 + 600,
    snapshots: [
      ...steady(T0 + 5, T0 + 60, 0.5),
      ...steady(T0 + 60, T0 + 600, 0.6, { clock: 660 }),
      [T0 + 600, 4, null, 1],
    ],
  })

  it('trades toward the model on the round grid, capped per swap, until the price is in band', () => {
    const run = prePace(rising)
    const trades = agentTrades(run)
    expect(trades.length).toBeGreaterThan(1)
    for (const t of trades) {
      expect((t.ts - T0) % P.intervalSecs).toBe(0)
      expect(t.side).toBe('yes')
    }
    // The first round that sees 0.6 is the one at T0 + 60; a 100 mUSDC buy does not reach 0.58.
    expect(trades[0]).toMatchObject({ ts: T0 + 60, amountIn: 100n * M })
    // Capped buys until the gap is inside the band; the agent then waits.
    const last = trades.at(-1)
    expect(0.6 - (last?.priceAfter ?? 0)).toBeLessThanOrEqual(P.band)
    expect(0.6 - (trades.at(-2)?.priceAfter ?? 0)).toBeGreaterThan(P.band)
    for (const t of trades.slice(0, -1)) expect(t.amountIn).toBe(P.maxPerSwap)
    expect(run.path.at(-1)?.[1]).toBe(last?.priceAfter)
    expect(run.skips['in-band']).toBeGreaterThan(0)
    // Uncapped, one buy lands on the target, model - stopShort, within the tolerance.
    const one = agentTrades(prePace(rising, { params: { maxPerSwap: 2_000n * M } }))
    expect(one.length).toBe(1)
    expect(Math.abs((one[0]?.priceAfter ?? 0) - (0.6 - P.stopShort))).toBeLessThanOrEqual(
      P.tolerance,
    )
  })

  it('is deterministic', () => {
    expect(simulateGame(rising)).toEqual(simulateGame(rising))
    for (const f of loadFixtures().slice(0, 3)) expect(simulateGame(f)).toEqual(simulateGame(f))
  })

  it('applies each swap as the SDK quotes it', () => {
    const run = prePace(rising)
    const [first] = agentTrades(run)
    if (!first) throw new Error('no trade')
    const q = quoteSwap({
      pool: poolAt(rising, 0.5, rising.market.startTs),
      direction: 'usdcToYes',
      amountIn: first.amountIn ?? 0n,
      now: first.ts,
    })
    expect(first.priceBefore).toBeCloseTo(0.5, 9)
    expect(first.priceAfter).toBe(q.priceAfter)
  })

  it('does not trade on a model older than AGENT_MODEL_MAX_AGE_SECS', () => {
    const f = fixture({
      snapshots: [
        [T0 + 5, 1, 715, 0.9],
        [T0 + 900, 1, 300, 0.9],
      ],
    })
    const trades = agentTrades(simulateGame(f))
    expect(trades.length).toBeGreaterThan(0)
    for (const t of trades) {
      const read = t.ts >= T0 + 900 ? T0 + 900 : T0 + 5
      expect(t.ts - read).toBeLessThanOrEqual(P.modelMaxAgeSecs)
    }
  })

  it('does not trade at the horn', () => {
    const f = fixture({ snapshots: steady(T0 + 5, T0 + 600, 1, { period: 4, clock: 0 }) })
    // steady keeps the clock at 1 s at least: set it to 0 for every frame.
    const horn = fixture({ snapshots: f.snapshots.map(([ts, p, , m]) => [ts, p, 0, m]) })
    const run = simulateGame(horn)
    expect(agentTrades(run)).toEqual([])
    expect(run.skips.horn).toBeGreaterThan(0)
  })

  it('stays within the per-game swap count and budget', () => {
    // The model swings between 0.2 and 0.8 every minute for two hours.
    const swing = fixture({
      snapshots: steady(T0 + 5, T0 + 7_200, (ts) => (Math.floor((ts - T0) / 60) % 2 ? 0.8 : 0.2)),
    })
    // Full 100 mUSDC buys: the 2,000 budget binds after 20.
    const run = prePace(swing)
    const trades = agentTrades(run)
    expect(trades.length).toBeLessThanOrEqual(PRE.maxSwapsPerGame)
    const spent = trades.reduce((a, t) => a + (t.amountIn ?? 0n), 0n)
    expect(spent).toBeLessThanOrEqual(P.maxPerGame)
    expect(spent).toBeGreaterThan(P.maxPerGame - P.minSwap)
    expect(run.skips['game-budget']).toBeGreaterThan(0)
    for (const t of trades) expect(t.amountIn).toBeLessThanOrEqual(P.maxPerSwap)
    // With budget to spare, the swap count binds.
    const counted = prePace(swing, { params: { maxPerGame: 100_000n * M } })
    expect(agentTrades(counted).length).toBe(PRE.maxSwapsPerGame)
    expect(counted.skips['swap-count']).toBeGreaterThan(0)
    const fewer = agentTrades(prePace(swing, { params: { maxSwapsPerGame: 3 } }))
    expect(fewer.length).toBe(3)
  })

  it('stops at the Final read and before the end buffer', () => {
    const run = simulateGame(rising)
    for (const t of run.trades) expect(t.ts).toBeLessThan(T0 + 600)
    const closing = fixture({
      market: { ...rising.market, endTs: T0 + 400 },
      snapshots: steady(T0 + 5, T0 + 600, (ts) => (Math.floor(ts / 40) % 2 ? 0.8 : 0.2)),
    })
    const late = simulateGame(closing)
    for (const t of late.trades) expect(t.ts).toBeLessThan(T0 + 400 - P.endBufferSecs)
    expect(late.skips.closing).toBeGreaterThan(0)
  })

  it('replays a fan trade, and the agent waits the fan lag after it', () => {
    const f = fixture({
      ...rising,
      fanTrades: [{ ts: T0 + 50, direction: 'usdcToNo', amountUsdc: 50 }],
    })
    const run = prePace(f)
    const fan = run.trades.find((t) => t.who === 'fan')
    expect(fan).toMatchObject({ ts: T0 + 50, side: 'no', amountIn: 50n * M })
    expect(fan?.priceAfter).toBeLessThan(0.5)
    const first = agentTrades(run)[0]
    expect(first?.ts).toBeGreaterThan(T0 + 50 + P.fanLagSecs)
    expect(run.skips['fan-trade']).toBeGreaterThan(0)
    const ignored = prePace(f, { fans: 'ignore' })
    expect(ignored.trades.some((t) => t.who === 'fan')).toBe(false)
    expect(ignored).toEqual(prePace(rising))
  })

  it('runs any policy, and shows it its own trades and the snapshots so far', () => {
    const seen: Array<{ now: number; past: PolicyPast }> = []
    const watcher: Policy = (view, ctx, past) => {
      seen.push({ now: ctx.now, past: { trades: [...past.trades], snapshots: past.snapshots } })
      return decideSkip(view.market, view.gameId)
    }
    const run = simulateGame(rising, { policy: watcher })
    expect(run.trades).toEqual([])
    // One round every interval from tip-off to the Final read.
    expect(run.rounds).toBe(600 / P.intervalSecs)
    expect(seen.length).toBe(run.rounds)
    for (const { now, past } of seen) {
      expect(past.trades).toEqual([])
      for (const s of past.snapshots) expect(s[0]).toBeLessThanOrEqual(now)
    }
    const counting: Policy = (view, ctx, past) => {
      if (past.trades.length >= 2) return decideSkip(view.market, view.gameId)
      return baselineDecide(view, ctx)
    }
    expect(agentTrades(simulateGame(rising, { policy: counting })).length).toBe(2)
  })
})

describe('simulateGame: the paced agent (decide() at the defaults)', () => {
  /** Agent trades on the other side from the one before, within `secs` of it. */
  const flips = (run: SimRun, secs = 120) => {
    const a = agentTrades(run)
    return a.filter(
      (t, i) => i > 0 && a[i - 1]?.side !== t.side && t.ts - (a[i - 1]?.ts ?? 0) <= secs,
    ).length
  }
  const spentBy = (run: SimRun, ts: number) =>
    agentTrades(run)
      .filter((t) => t.ts < ts)
      .reduce((a, t) => a + (t.amountIn ?? 0n), 0n)

  it('paces spend by game time: 10% of the budget at tip-off', () => {
    // The model reads 0.95 from tip-off: before pacing, three full buys in the first minute.
    const f = fixture({ snapshots: steady(T0 + 5, T0 + 1_200, 0.95) })
    expect(spentBy(prePace(f), T0 + 61)).toBe(300n * M)
    // Paced: 10% of 2,000 mUSDC at tip-off, 11% a minute in.
    const paced = simulateGame(f)
    expect(spentBy(paced, T0 + 61)).toBeGreaterThanOrEqual(190n * M)
    expect(spentBy(paced, T0 + 61)).toBeLessThanOrEqual(220n * M)
    expect(paced.skips.pace).toBeGreaterThan(0)
  })

  it('does not reverse its last buy within 120 s', () => {
    // In Q4 (no smoothing), the model swings 10 points either way every 45 s.
    const f = fixture({
      snapshots: steady(T0 + 5, T0 + 700, (ts) => (Math.floor((ts - T0) / 45) % 2 ? 0.4 : 0.6), {
        period: 4,
        clock: 710,
      }),
    })
    expect(flips(prePace(f))).toBeGreaterThan(3)
    const paced = simulateGame(f)
    expect(flips(paced)).toBe(0)
    expect(agentTrades(paced).length).toBeGreaterThan(3)
    expect(paced.skips['reverse-hold']).toBeGreaterThan(0)
  })

  it('aims at the EMA of the model before Q4: a two-read spike is not traded', () => {
    const spike = (ts: number) => (ts >= T0 + 305 && ts < T0 + 335 ? 0.58 : 0.5)
    const f = fixture({ snapshots: steady(T0 + 5, T0 + 900, spike, { period: 2 }) })
    expect(agentTrades(prePace(f)).length).toBeGreaterThan(0)
    expect(agentTrades(simulateGame(f))).toEqual([])
  })

  it('does not trade the frame that shows Q4 12:00 again after the horn', () => {
    // Q4 runs out at a model of 0.5; 18 s after the 0:00 read the feed shows Q4 12:00 again at
    // 0.9, then Final.
    const f = fixture({
      finalTs: T0 + 700,
      snapshots: [
        ...steady(T0 + 5, T0 + 600, 0.5, { period: 4, clock: 300 }),
        [T0 + 600, 4, 0, 0.5],
        [T0 + 618, 4, 720, 0.9],
        [T0 + 700, 4, null, 0.5],
      ],
    })
    const late = (run: SimRun) => agentTrades(run).filter((t) => t.ts >= T0 + 618)
    expect(late(prePace(f)).length).toBeGreaterThan(0)
    const paced = simulateGame(f)
    expect(late(paced)).toEqual([])
    expect(paced.skips['clock-back']).toBeGreaterThan(0)
  })

  it('is not held off a market by one frame whose clock runs ahead', () => {
    // Q3 from 5:00 at a model of 0.5; 60 s in, one frame shows Q4 0:30 (935 game seconds ahead of
    // the game), then the feed goes on in Q3, the model at 0.7.
    const f = fixture({
      snapshots: [
        ...steady(T0 + 5, T0 + 60, 0.5, { period: 3, clock: 300 }),
        [T0 + 60, 4, 30, 0.5],
        ...steady(T0 + 75, T0 + 600, 0.7, { period: 3, clock: 230 }),
      ],
    })
    const paced = simulateGame(f)
    expect(paced.skips['clock-back']).toBeUndefined()
    expect(agentTrades(paced).filter((t) => t.ts > T0 + 75).length).toBeGreaterThan(0)
  })
})

describe('realRun', () => {
  it('reads the trades off the price changes, the fan one apart, and sizes them', () => {
    // Build a price path from known swaps, then read it back.
    const f0 = fixture()
    const steps: Array<{ ts: number; direction: 'usdcToYes' | 'usdcToNo'; usdc: bigint }> = [
      { ts: T0 + 100, direction: 'usdcToYes', usdc: 80n },
      { ts: T0 + 200, direction: 'usdcToNo', usdc: 10n },
      { ts: T0 + 300, direction: 'usdcToNo', usdc: 100n },
    ]
    let price = 0.5
    let at = f0.market.startTs
    const prices: Array<[number, number]> = [[at, price]]
    for (const s of steps) {
      const q = quoteSwap({
        pool: poolAt(f0, price, at),
        direction: s.direction,
        amountIn: s.usdc * M,
        now: s.ts,
      })
      price = q.priceAfter
      at = s.ts
      prices.push([s.ts, price])
    }
    const f = fixture({
      prices,
      fanTrades: [{ ts: T0 + 195, direction: 'usdcToNo', amountUsdc: 10 }],
      snapshots: steady(T0 + 5, T0 + 400, 0.5),
    })
    const run = realRun(f)
    expect(run.trades.map((t) => [t.ts, t.who, t.side])).toEqual([
      [T0 + 100, 'agent', 'yes'],
      [T0 + 200, 'fan', 'no'],
      [T0 + 300, 'agent', 'no'],
    ])
    for (const [i, t] of run.trades.entries()) {
      const known = Number((steps[i]?.usdc ?? 0n) * M)
      expect(Math.abs(Number(t.amountIn) - known)).toBeLessThanOrEqual(2)
    }
    expect(run.path).toEqual(prices)
  })
})

describe('withMarketTerms', () => {
  it("re-seeds a recorded market and moves its end_ts, as today's markets are made", () => {
    const old = fixture({
      market: {
        pubkey: 'M1',
        startTs: T0 - 3_594,
        endTs: T0 + 7_800,
        initialPriceBps: 6000,
        seedUsdc: 300,
      },
    })
    expect(TODAY_TERMS).toEqual({ seedUsdc: 1000, endOffsetSecs: 10_800 })
    const now = withMarketTerms(old, TODAY_TERMS)
    expect(now.market).toEqual({ ...old.market, seedUsdc: 1000, endTs: T0 + 10_800 })
    expect({ ...now, market: old.market }).toEqual(old)
    // A market already on these terms is the same fixture.
    expect(withMarketTerms(now, TODAY_TERMS)).toEqual(now)
    expect(withMarketTerms(old, {})).toEqual(old)
    expect(withMarketTerms(old, { seedUsdc: 500 }).market.endTs).toBe(T0 + 7_800)
  })
})

describe('simWindow', () => {
  it('runs from the first live snapshot to the Final read, end_ts at the latest', () => {
    const f = fixture({ finalTs: T0 + 600, snapshots: steady(T0 + 5, T0 + 600, 0.5) })
    expect(simWindow(f)).toEqual({ start: T0 + 5, end: T0 + 600 })
    expect(simWindow({ ...f, market: { ...f.market, endTs: T0 + 300 } })?.end).toBe(T0 + 300)
    // Not final when fetched: up to the last snapshot.
    expect(simWindow({ ...f, finalTs: null })?.end).toBe(T0 + 590 + 1)
    expect(simWindow(fixture())).toBeNull()
  })
})

describe('the recorded games', () => {
  const games = loadFixtures()

  it('has the recorded games: 9 on ET 2026-11-25, 11 on ET 2026-11-27, all final', () => {
    expect(games.filter((f) => f.gameDate === '2026-11-25').length).toBe(9)
    expect(games.filter((f) => f.gameDate === '2026-11-27').length).toBe(11)
    for (const f of games) expect(f.finalTs).not.toBeNull()
  })

  it('sizes the real trades on the rebuilt pool to the volume the API reports', () => {
    for (const f of games) {
      const sized = agentTrades(realRun(f)).reduce((a, t) => a + Number(t.amountIn ?? 0n), 0)
      expect(Math.abs(sized / 1e6 - f.activity.agentVolumeUsdc), f.gameId).toBeLessThan(2)
      expect(agentTrades(realRun(f)).length, f.gameId).toBe(f.activity.agentSwaps)
    }
  })

  it('reproduces the 2026-11-27 featured game: 40 swaps, all spent in Q3, the price left near 37%', () => {
    const f = games.find((g) => g.gameId === 'nba-401909326')
    if (!f) throw new Error('fixture missing')
    const real = gameMetrics(f, realRun(f), PRE)
    expect(real).toMatchObject({ swaps: 40, capOut: { cap: 'swaps', period: 3, clockSecs: 398 } })
    expect(real.endPrice).toBeCloseTo(0.373, 3)
    // The agent as it ran that night, before pacing.
    const sim = gameMetrics(f, prePace(f), PRE)
    expect(sim).toMatchObject({ swaps: 40, capOut: { cap: 'swaps', period: 3 } })
    expect(Math.abs(sim.endPrice - real.endPrice)).toBeLessThan(0.05)
    expect(Math.abs((sim.spendUsdc ?? 0) - (real.spendUsdc ?? 0))).toBeLessThan(20)
  })

  it.each(games.map((f) => [`${f.gameDate} ${f.away}@${f.home}`, f] as const))(
    '%s, paced: never over the caps, never at the horn, the closing buffer, a stale model or a fan lag',
    (_, f) => {
      const run = simulateGame(f)
      const trades = agentTrades(run)
      expect(trades.length).toBeLessThanOrEqual(P.maxSwapsPerGame)
      expect(trades.reduce((a, t) => a + (t.amountIn ?? 0n), 0n)).toBeLessThanOrEqual(P.maxPerGame)
      for (const t of trades) {
        expect(t.amountIn).toBeLessThanOrEqual(P.maxPerSwap)
        const snap = [...f.snapshots].reverse().find(([ts]) => ts <= t.ts)
        if (!snap) throw new Error('a trade before the first snapshot')
        const [ts, period, clock] = snap
        expect(period >= 4 && clock === 0, `horn at ${t.ts}`).toBe(false)
        expect(t.ts - ts).toBeLessThanOrEqual(P.modelMaxAgeSecs)
        expect(t.ts).toBeLessThan(f.market.endTs - P.endBufferSecs)
        if (f.finalTs !== null) expect(t.ts).toBeLessThan(f.finalTs)
        for (const fan of f.fanTrades) {
          expect(t.ts - fan.ts > P.fanLagSecs || t.ts < fan.ts).toBe(true)
        }
      }
    },
  )
})

describe("the paced agent on the recorded nights, at today's market terms (simulation)", () => {
  const nights = loadFixtures().map((f) => withMarketTerms(f, TODAY_TERMS))
  /** decide() at today's defaults, or before pacing (40 swaps, no pace, hold, EMA or guard). */
  const metrics = (f: SimFixture, paced: boolean) =>
    paced ? gameMetrics(f, simulateGame(f), P) : gameMetrics(f, prePace(f), PRE)
  /** The time-weighted mean |price - model| over a set of games. */
  const pooled = (ms: GameMetrics[], pick: (m: GameMetrics) => GameMetrics['clutch']) => {
    const secs = ms.reduce((a, m) => a + pick(m).secs, 0)
    return ms.reduce((a, m) => a + (pick(m).meanGap ?? 0) * pick(m).secs, 0) / secs
  }
  const q4 = (m: GameMetrics) => m.quarters.Q4
  const last5 = (m: GameMetrics) => m.clutch
  const outBeforeQ4 = (ms: GameMetrics[]) =>
    ms.filter((m) => m.capOut !== null && m.capOut.period < 4).length

  it.each(['2026-11-27', '2026-11-25'])(
    'ET %s: the Q4 and last-5-minute gaps cut by more than half, no flip, no game out of caps before Q4',
    (date) => {
      const games = nights.filter((f) => f.gameDate === date)
      const before = games.map((f) => metrics(f, false))
      const after = games.map((f) => metrics(f, true))
      expect(pooled(after, q4)).toBeLessThan(pooled(before, q4) / 2)
      expect(pooled(after, last5)).toBeLessThan(pooled(before, last5) / 2)
      expect(before.reduce((a, m) => a + m.flips, 0)).toBeGreaterThan(20)
      expect(after.reduce((a, m) => a + m.flips, 0)).toBe(0)
      expect(outBeforeQ4(before)).toBeGreaterThan(2)
      expect(outBeforeQ4(after)).toBe(0)
      // The clutch is traded: swaps in the last 5 minutes on every night.
      expect(after.reduce((a, m) => a + m.clutch.swaps, 0)).toBeGreaterThan(30)
    },
  )

  it('keeps MIA@NYK (ET 2026-11-27) on the model through Q4, with swaps and budget left for it', () => {
    const f = nights.find((g) => g.gameId === 'nba-401909326')
    if (!f) throw new Error('fixture missing')
    const before = metrics(f, false)
    const after = metrics(f, true)
    // Before pacing: out of swaps in Q3, nothing left for Q4.
    expect(before.atQ4?.swapsLeft).toBe(0)
    expect(before.quarters.Q4.swaps).toBe(0)
    expect(before.quarters.Q4.meanGap ?? 0).toBeGreaterThan(0.15)
    // Paced: a reserve at the start of Q4, spent in it, the gap well under the baseline's.
    expect(after.atQ4?.swapsLeft ?? 0).toBeGreaterThanOrEqual(20)
    expect(after.atQ4?.budgetLeftUsdc ?? 0).toBeGreaterThanOrEqual(800)
    expect(after.quarters.Q4.swaps).toBeGreaterThanOrEqual(10)
    expect(after.clutch.swaps).toBeGreaterThanOrEqual(5)
    expect(after.quarters.Q4.meanGap ?? 1).toBeLessThan(0.1)
    expect(after.quarters.Q4.meanGap ?? 1).toBeLessThan((before.quarters.Q4.meanGap ?? 0) / 1.8)
    expect(after.capOut).toBeNull()
    expect(after.flips).toBe(0)
    // NYK's comeback fell short: the model ends at 0, and the price follows it down.
    expect(after.endPrice).toBeLessThan(0.15)
    expect(before.endPrice).toBeGreaterThan(0.3)
  })
})

/** A skip, for the policy tests. */
function decideSkip(market: string, gameId: string): Decision {
  return {
    market,
    gameId,
    price: null,
    model: null,
    rawModel: null,
    gap: null,
    action: 'skip',
    reason: 'in-band',
  }
}
