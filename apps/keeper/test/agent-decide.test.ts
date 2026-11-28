import { outcomeFor, quoteSwap, winProbability } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import { type AgentParams, defaultAgentParams } from '../src/agent/config'
import { type Decision, decide, type MarketView, sizeSwap } from '../src/agent/decide'
import { gameElapsed, MarketMemory, paceCaps } from '../src/agent/pace'
import { modelProbability } from '../src/tick'
import { lZeroFor, poolAt } from './agent-fixtures'

const NOW = 1_795_003_600
const M = 1_000_000n
const P = defaultAgentParams()

/** A live NBA winner market, 70 min to its end, priced 0.60 with the model at 0.70. */
function view(patch: Partial<MarketView> & { remaining?: number; seed?: number } = {}): MarketView {
  const { remaining = 4_200, seed = 300, ...rest } = patch
  const price = rest.price === undefined ? 0.6 : rest.price
  return {
    market: 'M1',
    gameId: 'nba-1',
    league: 'NBA',
    kind: 0,
    marketStatus: 'open',
    gameStatus: 'live',
    period: 3,
    clockSecs: 300,
    tipoff: NOW - 3_600,
    endTs: NOW + remaining,
    modelProb: 0.7,
    modelAt: NOW - 10,
    lastFanTradeAt: null,
    spent: 0n,
    swaps: 0,
    price,
    pool: price === null ? null : poolAt(price, { now: NOW, remaining, seed }),
    disabled: false,
    held: false,
    modelEma: null,
    maxElapsed: null,
    lastSwap: null,
    ...rest,
  }
}

const run = (v: MarketView, o: { balance?: bigint; params?: Partial<AgentParams> } = {}) =>
  decide(v, { now: NOW, balance: o.balance ?? 5_000n * M, params: { ...P, ...o.params } })

/** Pacing off: the caps as configured, whatever the clock. */
const OFF: Partial<AgentParams> = { paceHead: 1 }

const reason = (d: Decision) => (d.action === 'skip' ? d.reason : 'swap')
const swapOf = (d: Decision) => {
  if (d.action !== 'swap') throw new Error(`expected a swap, got ${reason(d)}`)
  return d
}

describe('modelProb is the YES probability of a winner market', () => {
  it('is the home win probability, and YES is a home win', () => {
    // The keeper's model: margin is home minus away, p0 the pre-game home probability.
    const lead = { status: 'live', homeScore: 60, awayScore: 50, period: 3, clockSecs: 300 }
    const p = modelProbability({ ...lead } as never, 0.5, 13)
    expect(p).toBeGreaterThan(0.5)
    expect(p).toBe(winProbability({ margin: 10, minutesRemaining: 17, p0: 0.5, sigma: 13 }))
    // A winner market (kind 0) resolves YES when the home team wins.
    expect(outcomeFor(0, 101, 99, [])).toBe('yes')
    expect(outcomeFor(0, 99, 101, [])).toBe('no')
  })
})

describe('decide', () => {
  const cases: Array<
    [string, Partial<MarketView> & { remaining?: number }, string, Partial<AgentParams>?]
  > = [
    ['a live market with a gap', {}, 'swap'],
    ['disabled after an anomaly', { disabled: true }, 'disabled'],
    ['held while its anomaly check waits for the indexer', { held: true }, 'held'],
    ['disabled and held', { disabled: true, held: true }, 'disabled'],
    ['a second-half market', { kind: 1 }, 'kind'],
    ['another league', { league: 'NHL' }, 'league'],
    ['PRACTICE while AGENT_PRACTICE is off', { league: 'PRACTICE' }, 'league'],
    ['PRACTICE with AGENT_PRACTICE=1', { league: 'PRACTICE' }, 'swap', { practice: true }],
    ['halted', { marketStatus: 'halted' }, 'market-status'],
    ['proposed', { marketStatus: 'proposed' }, 'market-status'],
    ['challenged', { marketStatus: 'challenged' }, 'market-status'],
    ['finalized', { marketStatus: 'finalized' }, 'market-status'],
    ['a game still scheduled', { gameStatus: 'scheduled' }, 'not-live'],
    ['a final game', { gameStatus: 'final' }, 'not-live'],
    ['live before its scheduled tip-off', { tipoff: NOW + 60 }, 'not-live'],
    ['the horn of Q4: period 4 at 0 s, still live', { period: 4, clockSecs: 0 }, 'horn'],
    ['Q4 with 5 s left', { period: 4, clockSecs: 5 }, 'swap'],
    ['the end of Q3: period 3 at 0 s', { period: 3, clockSecs: 0 }, 'swap'],
    ['the horn of an overtime', { period: 5, clockSecs: 0 }, 'horn'],
    ['an overtime with 5 s left', { period: 5, clockSecs: 5 }, 'swap'],
    ['Q4 with no clock in the feed', { period: 4, clockSecs: null }, 'swap'],
    ['at tip-off', { tipoff: NOW }, 'swap'],
    ['120 s before end_ts', { remaining: 120 }, 'closing'],
    ['60 s before end_ts', { remaining: 60 }, 'closing'],
    ['121 s before end_ts', { remaining: 121 }, 'swap'],
    ['no model', { modelProb: null }, 'no-model'],
    ['a model out of [0, 1]', { modelProb: 1.2 }, 'no-model'],
    ['a model never dated', { modelAt: null }, 'stale-model'],
    ['a model 61 s old', { modelAt: NOW - 61 }, 'stale-model'],
    ['a model 60 s old', { modelAt: NOW - 60 }, 'swap'],
    ['a fan trade 30 s ago', { lastFanTradeAt: NOW - 30 }, 'fan-trade'],
    ['a fan trade 90 s ago', { lastFanTradeAt: NOW - 90 }, 'fan-trade'],
    ['a fan trade 91 s ago', { lastFanTradeAt: NOW - 91 }, 'swap'],
    ['a pool that cannot price', { price: null }, 'no-price'],
    ['a gap of +0.03', { modelProb: 0.63 }, 'in-band'],
    ['a gap of -0.03', { modelProb: 0.57 }, 'in-band'],
    ['a gap of -0.05', { modelProb: 0.55 }, 'swap'],
    ['60 swaps already', { swaps: 60 }, 'swap-count'],
    ['59 swaps, pacing off', { swaps: 59 }, 'swap', { paceHead: 1 }],
    // Q3 5:00 with 70 min to end_ts: 46.4% of the caps, 27 swaps and 928 mUSDC.
    ['27 swaps at Q3 5:00, paced', { swaps: 27 }, 'pace'],
    ['26 swaps at Q3 5:00', { swaps: 26 }, 'swap'],
    ['929 mUSDC spent at Q3 5:00, paced', { spent: 929n * M }, 'pace'],
    ['the game budget spent', { spent: 2_000n * M }, 'game-budget'],
    ['under 1 mUSDC of game budget left', { spent: 1_999_500_000n }, 'game-budget'],
    [
      'a landing size under AGENT_MIN_SWAP',
      {},
      'below-min',
      { minSwap: 60n * M, maxPerSwap: 100n * M },
    ],
  ]
  it.each(cases)('%s: %s', (_name, patch, expected, params) => {
    expect(reason(run(view(patch), { params: params ?? {} }))).toBe(expected)
  })

  it('skips with less than 1 mUSDC in the wallet', () => {
    expect(reason(run(view(), { balance: 999_999n }))).toBe('balance')
  })

  it('buys YES when the model is above the price, towards model - 0.02', () => {
    const d = swapOf(run(view()))
    expect(d).toMatchObject({ side: 'yes', direction: 'usdcToYes', price: 0.6, model: 0.7 })
    expect(d.gap).toBeCloseTo(0.1, 12)
    expect(d.target).toBeCloseTo(0.68, 12)
    expect(d.reachesTarget).toBe(true)
    expect(Math.abs(d.expectedPrice - 0.68)).toBeLessThanOrEqual(0.005)
    expect(d.expectedPrice).toBeLessThanOrEqual(0.68)
    expect(d.amountIn).toBeLessThan(100n * M)
  })

  it('buys NO when the model is below the price, towards model + 0.02', () => {
    const d = swapOf(run(view({ modelProb: 0.5 })))
    expect(d).toMatchObject({ side: 'no', direction: 'usdcToNo' })
    expect(d.gap).toBeCloseTo(-0.1, 12)
    expect(d.target).toBeCloseTo(0.52, 12)
    expect(Math.abs(d.expectedPrice - 0.52)).toBeLessThanOrEqual(0.005)
    expect(d.expectedPrice).toBeGreaterThanOrEqual(0.52)
  })

  it('quotes min_out at the configured slippage', () => {
    const v = view()
    const d = swapOf(run(v))
    const q = quoteSwap({
      pool: v.pool as never,
      direction: 'usdcToYes',
      amountIn: d.amountIn,
      now: NOW,
      slippageBps: 200,
    })
    expect(d.minOut).toBe(q.minOut)
    expect(d.minOut).toBe((q.amountOut * 9_800n) / 10_000n)
  })

  describe('caps', () => {
    // A 1,000 mUSDC pool at 0.40 with the model at 0.95: the target is far beyond one swap.
    const far = (patch: Partial<MarketView> = {}) =>
      view({ seed: 1_000, price: 0.4, modelProb: 0.95, ...patch })

    it('stops at AGENT_MAX_PER_SWAP (100 mUSDC): a partial move', () => {
      const d = swapOf(run(far()))
      expect(d.amountIn).toBe(100n * M)
      expect(d.reachesTarget).toBe(false)
      expect(d.expectedPrice).toBeGreaterThan(0.4)
      expect(d.expectedPrice).toBeLessThan(d.target - 0.005)
    })

    it('stops at what is left of the game budget', () => {
      expect(swapOf(run(far({ spent: 1_970n * M }), { params: OFF })).amountIn).toBe(30n * M)
    })

    it('stops at what is left of the paced budget', () => {
      // Q4 12:00: 55% of 2,000 mUSDC.
      const q4 = { period: 4, clockSecs: 720 }
      expect(swapOf(run(far({ ...q4, spent: 1_050n * M }))).amountIn).toBe(50n * M)
    })

    it('stops at the wallet balance', () => {
      expect(swapOf(run(far(), { balance: 12n * M })).amountIn).toBe(12n * M)
    })

    it('takes the smallest of the three', () => {
      const o = { balance: 40n * M, params: OFF }
      expect(swapOf(run(far({ spent: 1_950n * M }), o)).amountIn).toBe(40n * M)
      expect(swapOf(run(far({ spent: 1_990n * M }), o)).amountIn).toBe(10n * M)
    })
  })
})

describe('decide: the pace', () => {
  // A 1,000 mUSDC pool at 0.40 with the model at 0.95: every swap is a full one, as far as the
  // caps let it.
  const far = (patch: Partial<MarketView> & { remaining?: number } = {}) =>
    view({ seed: 1_000, price: 0.4, modelProb: 0.95, ...patch })
  const amount = (d: Decision) => swapOf(d).amountIn
  const TIPOFF = { period: 1, clockSecs: 720, tipoff: NOW }
  const Q4 = { period: 4, clockSecs: 720 }

  it('paces the swap count and the budget together over game time', () => {
    // Tip-off: 10% of 60 swaps and of 2,000 mUSDC.
    expect(reason(run(far({ ...TIPOFF, swaps: 6 })))).toBe('pace')
    expect(reason(run(far({ ...TIPOFF, swaps: 5 })))).toBe('swap')
    expect(reason(run(far({ ...TIPOFF, spent: 200n * M })))).toBe('pace')
    expect(reason(run(far({ ...TIPOFF, spent: 199_500_000n })))).toBe('pace')
    expect(amount(run(far({ ...TIPOFF, spent: 150n * M })))).toBe(50n * M)
    // Q4 12:00: 55%, 33 swaps and 1,100 mUSDC.
    expect(reason(run(far({ ...Q4, swaps: 33 })))).toBe('pace')
    expect(reason(run(far({ ...Q4, swaps: 32 })))).toBe('swap')
    expect(reason(run(far({ ...Q4, spent: 1_100n * M })))).toBe('pace')
    // A second before the horn of Q4 (never traded itself): 98.3% of them, 58 swaps.
    expect(reason(run(far({ period: 4, clockSecs: 1, swaps: 57 })))).toBe('swap')
    expect(reason(run(far({ period: 4, clockSecs: 1, swaps: 58 })))).toBe('pace')
    // Pacing off: the configured caps from tip-off.
    expect(reason(run(far({ ...TIPOFF, swaps: 59 }), { params: OFF }))).toBe('swap')
    expect(amount(run(far({ ...TIPOFF, spent: 1_950n * M }), { params: OFF }))).toBe(50n * M)
  })

  it('names the configured cap when it binds, the pace when only the pace does', () => {
    expect(reason(run(far({ ...TIPOFF, swaps: 60 })))).toBe('swap-count')
    expect(reason(run(far({ ...TIPOFF, spent: 2_000n * M })))).toBe('game-budget')
    expect(reason(run(far({ ...TIPOFF, swaps: 7 })))).toBe('pace')
  })

  it('grows both caps for each overtime, all of it usable', () => {
    const ot = { period: 5, clockSecs: 200 }
    expect(reason(run(far({ ...ot, swaps: 65 })))).toBe('swap')
    expect(reason(run(far({ ...ot, swaps: 66 })))).toBe('swap-count')
    expect(amount(run(far({ ...ot, spent: 2_000n * M })))).toBe(100n * M)
    expect(amount(run(far({ ...ot, spent: 2_150n * M })))).toBe(50n * M)
    expect(reason(run(far({ ...ot, spent: 2_200n * M })))).toBe('game-budget')
    expect(reason(run(far({ period: 6, clockSecs: 200, swaps: 71 })))).toBe('swap')
    expect(reason(run(far({ period: 6, clockSecs: 200, swaps: 72 })))).toBe('swap-count')
    // AGENT_OT_EXTRA=0: the regulation caps.
    expect(reason(run(far({ ...ot, swaps: 60 }), { params: { otExtra: 0 } }))).toBe('swap-count')
  })

  it('frees the pace when the market closes before the game ends', () => {
    // Q2 6:00 (62.5% of regulation left) with 10% of the market's span left to its close.
    const late = { period: 2, clockSecs: 360, tipoff: NOW - 9_000, remaining: 1_120 }
    expect(reason(run(far({ ...late, swaps: 40 })))).toBe('swap')
    expect(reason(run(far({ ...late, swaps: 42 })))).toBe('pace')
    // The same clock early in the market's span: the game clock rules, 17 swaps.
    expect(reason(run(far({ period: 2, clockSecs: 360, tipoff: NOW, swaps: 17 })))).toBe('pace')
  })

  it('paces on the furthest clock read when one frame runs ahead of it', () => {
    // The start of Q4 with the clock carried over as "0.0" (read as 1 s): the frame says 98.3%
    // of the caps, but the furthest clock read (Q4 11:45, wall-bounded) frees only about 55%.
    const ahead = { period: 4, clockSecs: 1, maxElapsed: gameElapsed(4, 705) }
    expect(reason(run(far({ ...ahead, swaps: 33 })))).toBe('pace')
    expect(reason(run(far({ ...ahead, spent: 1_110n * M })))).toBe('pace')
    expect(reason(run(far({ ...ahead, swaps: 32 })))).toBe('swap')
    // A frame claiming overtime at Q4 11:45 does not grow the caps or free them all.
    const ot = { period: 5, clockSecs: 200, maxElapsed: gameElapsed(4, 705) }
    expect(reason(run(far({ ...ot, swaps: 40 })))).toBe('pace')
    // A clean read (the furthest clock is its own): the pace is the read's.
    const clean = { period: 4, clockSecs: 1, maxElapsed: gameElapsed(4, 1) }
    expect(reason(run(far({ ...clean, swaps: 57 })))).toBe('swap')
    // A read behind the furthest (within the clock-back slack) paces on its own clock.
    const behind = { period: 4, clockSecs: 720, maxElapsed: gameElapsed(4, 700) }
    expect(reason(run(far({ ...behind, swaps: 33 })))).toBe('pace')
  })

  it('does not buy from Q4 on when the model as read is within 0.001 of 0 or 1', () => {
    for (const modelProb of [0, 0.0005, 0.001, 0.999, 1]) {
      expect(reason(run(far({ period: 4, clockSecs: 1, modelProb, price: 0.5 })))).toBe(
        'settled-model',
      )
      expect(reason(run(far({ period: 5, clockSecs: 100, modelProb, price: 0.5 })))).toBe(
        'settled-model',
      )
    }
    expect(reason(run(far({ period: 4, clockSecs: 60, modelProb: 0.998 })))).toBe('swap')
    // Before Q4 the rule does not apply.
    expect(reason(run(far({ period: 3, clockSecs: 60, modelProb: 0.9995 })))).toBe('swap')
  })
})

describe('decide: the reversal hold', () => {
  // The model is above the price: a YES buy.
  const bought = (side: 'yes' | 'no', ago: number, patch: Partial<MarketView> = {}) =>
    view({ lastSwap: { side, at: NOW - ago }, ...patch })
  const cases: Array<[string, MarketView, string, Partial<AgentParams>?]> = [
    ['a NO buy 60 s ago', bought('no', 60), 'reverse-hold'],
    ['a NO buy 120 s ago', bought('no', 120), 'reverse-hold'],
    ['a NO buy 121 s ago', bought('no', 121), 'swap'],
    ['a YES buy 10 s ago: same side', bought('yes', 10), 'swap'],
    ['no buy yet', view(), 'swap'],
    ['a NO buy 60 s ago, hold off', bought('no', 60), 'swap', { reverseHoldSecs: 0 }],
    ['a NO buy 200 s ago, hold 300 s', bought('no', 200), 'reverse-hold', { reverseHoldSecs: 300 }],
    // A 6x Practice replay: 120 / 6 = 20 s.
    [
      'Practice, a NO buy 20 s ago',
      bought('no', 20, { league: 'PRACTICE' }),
      'reverse-hold',
      { practice: true },
    ],
    [
      'Practice, a NO buy 21 s ago',
      bought('no', 21, { league: 'PRACTICE' }),
      'swap',
      { practice: true },
    ],
  ]
  it.each(cases)('%s', (_name, v, expected, params) => {
    expect(reason(run(v, { params: params ?? {} }))).toBe(expected)
  })

  it('holds a NO buy after a YES one the same way', () => {
    expect(reason(run(bought('yes', 60, { modelProb: 0.5 })))).toBe('reverse-hold')
    expect(reason(run(bought('yes', 121, { modelProb: 0.5 })))).toBe('swap')
  })
})

describe('decide: the clock-back guard', () => {
  // The default view reads Q3 5:00: 1,860 game seconds.
  const e = gameElapsed(3, 300) as number
  const cases: Array<[string, Partial<MarketView>, string, Partial<AgentParams>?]> = [
    ['no clock read before', { maxElapsed: null }, 'swap'],
    ['the clock where it was', { maxElapsed: e }, 'swap'],
    ['30 s behind the furthest read', { maxElapsed: e + 30 }, 'swap'],
    ['31 s behind the furthest read', { maxElapsed: e + 31 }, 'clock-back'],
    ['31 s behind, guard off', { maxElapsed: e + 31 }, 'swap', { clockBackSecs: null }],
    // The frame that shows Q4 12:00 again after the horn.
    [
      'Q4 12:00 after a Q4 0:00 read',
      { period: 4, clockSecs: 720, maxElapsed: 2_880 },
      'clock-back',
    ],
    // No clock: the start of its period, here Q4 after a Q4 5:00 read.
    [
      'Q4 with no clock after Q4 5:00',
      { period: 4, clockSecs: null, maxElapsed: 2_580 },
      'clock-back',
    ],
  ]
  it.each(cases)('%s: %s', (_name, patch, expected, params) => {
    expect(reason(run(view(patch), { params: params ?? {} }))).toBe(expected)
  })
})

describe('decide: the smoothed target', () => {
  it('aims at the EMA before Q4, for the band, the side and the size', () => {
    // The raw model jumped to 0.70; the EMA is at 0.62: in band.
    const d = run(view({ modelEma: 0.62 }))
    expect(d).toMatchObject({ action: 'skip', reason: 'in-band', model: 0.62, rawModel: 0.7 })
    expect(d.gap).toBeCloseTo(0.02, 12)
    // EMA 0.66: a YES buy toward 0.64, not 0.68.
    const s = swapOf(run(view({ modelEma: 0.66 })))
    expect(s).toMatchObject({ side: 'yes', model: 0.66, rawModel: 0.7 })
    expect(s.target).toBeCloseTo(0.64, 12)
    expect(Math.abs(s.expectedPrice - 0.64)).toBeLessThanOrEqual(P.tolerance)
  })

  it('never buys a side that moves the price away from the model as read', () => {
    // The EMA (0.50) under the price (0.60), the keeper's model (0.70) over it: no NO buy.
    expect(run(view({ modelEma: 0.5 }))).toMatchObject({
      action: 'skip',
      reason: 'against-model',
      model: 0.5,
      rawModel: 0.7,
    })
    // The model as read at the price, or in band on the other side of it: the same.
    expect(reason(run(view({ modelEma: 0.5, modelProb: 0.6 })))).toBe('against-model')
    expect(reason(run(view({ modelEma: 0.5, modelProb: 0.62 })))).toBe('against-model')
    expect(reason(run(view({ modelEma: 0.7, modelProb: 0.58 })))).toBe('against-model')
    // The model as read on the EMA's side of the price but nearer it (the model fell back, the
    // EMA lags): the target is the model as read, here in band, so no buy past it.
    expect(run(view({ modelEma: 0.5, modelProb: 0.58 }))).toMatchObject({
      action: 'skip',
      reason: 'in-band',
      model: 0.58,
    })
    expect(reason(run(view({ modelEma: 0.7, modelProb: 0.62 })))).toBe('in-band')
    // Out of band, the buy aims at the model as read, never at the EMA beyond it.
    const back = swapOf(run(view({ modelEma: 0.8, modelProb: 0.66 })))
    expect(back).toMatchObject({ side: 'yes', model: 0.66, rawModel: 0.66 })
    expect(back.target).toBeLessThanOrEqual(0.66)
    expect(back.expectedPrice).toBeLessThanOrEqual(0.66 + P.tolerance)
    // From Q4 on the target is the model as read: a YES buy, the EMA aside.
    expect(swapOf(run(view({ modelEma: 0.5, period: 4, clockSecs: 600 }))).side).toBe('yes')
  })

  it('after a gap in its reads, does not trade against the model on an EMA from before it', () => {
    // Q2: 20 reads at 0.50, 15 s apart, then none for AGENT_PAUSE_SECS (a failure pause). The
    // model is now 0.85, and another wallet set the price there more than 90 s ago.
    const memory = new MarketMemory()
    for (let i = 0; i < 20; i++) {
      const read = { modelProb: 0.5, modelAt: NOW - 900 + 15 * i, period: 2, clockSecs: 400 }
      memory.observe('M1', read, P.smoothReads, read.modelAt + 5)
    }
    const reasons: string[] = []
    for (let t = 0; t <= 160; t += 20) {
      const read = { modelProb: 0.85, modelAt: NOW + t - 5, period: 2, clockSecs: 300 - t }
      const memo = memory.observe('M1', read, P.smoothReads, NOW + t)
      const v = view({ ...read, ...memo, price: 0.85, lastFanTradeAt: NOW - 95 })
      reasons.push(reason(decide(v, { now: NOW + t, balance: 5_000n * M, params: P })))
    }
    // The EMA climbs from 0.578 back to the model, and nothing is bought until it is in band. On
    // the EMA alone the agent would buy 100 mUSDC of NO at once, 10 points off the model.
    expect(reasons).toEqual([...Array(8).fill('against-model'), 'in-band'])
  })

  it('aims at the raw model from Q4 on, in Practice, with AGENT_SMOOTH_READS=1, or with no EMA', () => {
    const raw = (v: MarketView, params: Partial<AgentParams> = {}) => {
      const d = swapOf(run(v, { params }))
      expect(d.model).toBe(0.7)
      expect(d.target).toBeCloseTo(0.68, 12)
    }
    raw(view({ modelEma: 0.62, period: 4, clockSecs: 600 }))
    raw(view({ modelEma: 0.62, period: 5, clockSecs: 200 }))
    raw(view({ modelEma: 0.62, league: 'PRACTICE' }), { practice: true })
    raw(view({ modelEma: 0.62 }), { smoothReads: 1 })
    raw(view({ modelEma: null }))
  })
})

describe('decide: the order of the checks', () => {
  it('guards first, then the clock, the target, the band, the caps and the hold', () => {
    const back = { maxElapsed: (gameElapsed(3, 300) as number) + 60 }
    // A fan trade and a stale model come before the clock.
    expect(reason(run(view({ ...back, lastFanTradeAt: NOW - 30 })))).toBe('fan-trade')
    expect(reason(run(view({ ...back, modelAt: NOW - 61 })))).toBe('stale-model')
    // The clock before the band.
    expect(reason(run(view({ ...back, modelProb: 0.62 })))).toBe('clock-back')
    // The band (on the EMA), then the model as read, before the caps.
    expect(reason(run(view({ modelEma: 0.62, swaps: 60 })))).toBe('in-band')
    expect(reason(run(view({ modelEma: 0.5, swaps: 60 })))).toBe('against-model')
    // The caps before the hold.
    expect(reason(run(view({ swaps: 27, lastSwap: { side: 'no', at: NOW - 30 } })))).toBe('pace')
    // The horn and the closing buffer whatever the pace allows.
    expect(reason(run(view({ period: 5, clockSecs: 0 })))).toBe('horn')
    expect(reason(run(view({ remaining: 100 })))).toBe('closing')
  })
})

describe('decide: the caps hold, paced or not', () => {
  it('never sends over the per-swap, per-game or swap-count caps, or the wallet', () => {
    const clocks: Array<[number, number | null]> = [
      [1, 720],
      [1, 400],
      [2, null],
      [3, 0],
      [4, 720],
      [4, 300],
      [4, 1],
      [5, 300],
      [5, 1],
      [6, 150],
    ]
    const paramSets: Array<Partial<AgentParams>> = [
      {},
      OFF,
      { paceHead: 0 },
      { paceGamma: 2 },
      { otExtra: 1, maxSwapsPerGame: 10 },
      { maxPerSwap: 500n * M },
    ]
    let swaps = 0
    for (const [period, clockSecs] of clocks) {
      for (const params of paramSets) {
        const p = { ...P, ...params }
        for (const spent of [0n, 150n * M, 1_099n * M, 1_990n * M, 2_150n * M]) {
          for (const done of [0, 5, 33, 59, 65]) {
            for (const balance of [5_000n * M, 30n * M]) {
              const v = view({
                seed: 1_000,
                price: 0.4,
                modelProb: 0.95,
                period,
                clockSecs,
                spent,
                swaps: done,
              })
              const d = decide(v, { now: NOW, balance, params: p })
              if (d.action !== 'swap') continue
              swaps++
              const caps = paceCaps(v, NOW, p)
              const ots = Math.max(0, period - 4)
              expect(d.amountIn <= p.maxPerSwap).toBe(true)
              expect(d.amountIn <= balance).toBe(true)
              expect(spent + d.amountIn <= caps.paceUsdc).toBe(true)
              expect(done + 1).toBeLessThanOrEqual(caps.paceSwaps)
              // The configured caps, grown only by AGENT_OT_EXTRA for each overtime.
              const growth = 1 + p.otExtra * ots
              expect(Number(spent + d.amountIn)).toBeLessThanOrEqual(Number(p.maxPerGame) * growth)
              expect(done + 1).toBeLessThanOrEqual(Math.floor(p.maxSwapsPerGame * growth + 1e-9))
              if (ots === 0) {
                expect(spent + d.amountIn <= p.maxPerGame).toBe(true)
                expect(done + 1).toBeLessThanOrEqual(p.maxSwapsPerGame)
              }
            }
          }
        }
      }
    }
    expect(swaps).toBeGreaterThan(50)
  })
})

describe('sizeSwap', () => {
  const GRID: Array<{ seed: number; remaining: number }> = [
    { seed: 300, remaining: 7_200 },
    { seed: 300, remaining: 1_200 },
    { seed: 1_000, remaining: 4_200 },
    { seed: 1_000, remaining: 300 },
    { seed: 5_000, remaining: 9_000 },
  ]
  const MOVES: Array<[number, number, 'usdcToYes' | 'usdcToNo']> = [
    [0.5, 0.58, 'usdcToYes'],
    [0.3, 0.42, 'usdcToYes'],
    [0.8, 0.93, 'usdcToYes'],
    [0.6, 0.48, 'usdcToNo'],
    [0.15, 0.07, 'usdcToNo'],
  ]

  it('lands within 0.005 of the target for several L and time-left values', () => {
    for (const { seed, remaining } of GRID) {
      for (const [price, target, direction] of MOVES) {
        const pool = poolAt(price, { now: NOW, remaining, lZero: lZeroFor(seed, 0.6) })
        const size = sizeSwap({
          pool,
          direction,
          target,
          cap: 1_000_000n * M,
          now: NOW,
          tolerance: 0.005,
        })
        const label = `${seed}/${remaining}: ${price} -> ${target}`
        expect(size, label).not.toBeNull()
        if (!size) continue
        expect(size.reachesTarget, label).toBe(true)
        expect(Math.abs(size.priceAfter - target), label).toBeLessThanOrEqual(0.005)
        // The quote of the returned amount is the price the agent expects.
        const q = quoteSwap({ pool, direction, amountIn: size.amountIn, now: NOW })
        expect(q.priceAfter, label).toBe(size.priceAfter)
        // One raw unit more passes the target.
        const next = quoteSwap({ pool, direction, amountIn: size.amountIn + 1n, now: NOW })
        expect(Math.sign(target - next.priceAfter), label).toBe(direction === 'usdcToYes' ? -1 : 1)
      }
    }
  })

  it('uses the time left: the same amount moves a pool more near its end', () => {
    const lZero = lZeroFor(1_000, 0.6)
    const early = poolAt(0.5, { now: NOW, remaining: 7_200, lZero })
    const late = poolAt(0.5, { now: NOW, remaining: 600, lZero })
    const at = (pool: typeof early) =>
      sizeSwap({
        pool,
        direction: 'usdcToYes',
        target: 0.58,
        cap: 100_000n * M,
        now: NOW,
        tolerance: 0.005,
      })
    expect((at(late)?.amountIn ?? 0n) < (at(early)?.amountIn ?? 0n)).toBe(true)
  })

  it('respects the cap', () => {
    const pool = poolAt(0.5, { now: NOW, lZero: lZeroFor(1_000, 0.6) })
    const uncapped = sizeSwap({
      pool,
      direction: 'usdcToYes',
      target: 0.58,
      cap: 100_000n * M,
      now: NOW,
      tolerance: 0.005,
    })
    expect(uncapped && uncapped.amountIn > 100n * M).toBe(true)
    const capped = sizeSwap({
      pool,
      direction: 'usdcToYes',
      target: 0.58,
      cap: 100n * M,
      now: NOW,
      tolerance: 0.005,
    })
    expect(capped?.amountIn).toBe(100n * M)
    expect(capped?.reachesTarget).toBe(false)
    expect(capped?.priceAfter).toBe(
      quoteSwap({ pool, direction: 'usdcToYes', amountIn: 100n * M, now: NOW }).priceAfter,
    )
  })

  it('sends the cap as a partial move when the cap cannot reach the target (ruling 2026-11-26)', () => {
    // The brief's case: a pool at 0.62 while the model says 0.99, and the reverse.
    const cases: Array<[number, number, 'usdcToYes' | 'usdcToNo', number]> = [
      [0.62, 0.97, 'usdcToYes', 1_000],
      [0.62, 0.97, 'usdcToYes', 300],
      [0.8, 0.12, 'usdcToNo', 1_000],
    ]
    for (const [price, target, direction, seed] of cases) {
      const pool = poolAt(price, { now: NOW, lZero: lZeroFor(seed, 0.6) })
      for (const cap of [1n * M, 25n * M, 100n * M]) {
        const label = `${seed}: ${price} -> ${target}, cap ${cap}`
        const size = sizeSwap({ pool, direction, target, cap, now: NOW, tolerance: 0.005 })
        expect(size, label).not.toBeNull()
        expect(size?.reachesTarget, label).toBe(false)
        expect(size?.amountIn, label).toBe(cap)
        // It moves the price toward the target, and stops short of it.
        const moved = (size?.priceAfter ?? price) - price
        expect(Math.sign(moved), label).toBe(direction === 'usdcToYes' ? 1 : -1)
        expect(Math.abs((size?.priceAfter ?? 0) - target), label).toBeGreaterThan(0.005)
      }
    }
  })

  it('returns null when no amount moves the price toward the target', () => {
    const pool = poolAt(0.5, { now: NOW })
    const base = { pool, direction: 'usdcToYes' as const, now: NOW, tolerance: 0.005 }
    // No cap left.
    expect(sizeSwap({ ...base, target: 0.58, cap: 0n })).toBeNull()
    // A YES buy only raises the price: a target below it is out of reach at any size.
    expect(sizeSwap({ ...base, target: 0.45, cap: 100n * M })).toBeNull()
    expect(sizeSwap({ ...base, direction: 'usdcToNo', target: 0.55, cap: 100n * M })).toBeNull()
    // A pool that cannot fill any amount (no liquidity).
    expect(
      sizeSwap({ ...base, pool: { ...pool, hasLiquidity: false }, target: 0.58, cap: 100n * M }),
    ).toBeNull()
  })
})
