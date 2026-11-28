import { describe, expect, it } from 'vitest'
import { fixtureJson } from '../scripts/agent-sim-fixtures'
import {
  type ApiGameDetail,
  type ApiHistory,
  type ApiMarketState,
  compactGame,
  SimFixtureSchema,
} from '../src/agent/sim-fixture'

const TIPOFF = 1_795_824_000
const MARKET = '7dTSuzATDHVJCqfZpNGhXENYbQtrhFJntKobcouD4wwE'

function game(patch: Partial<ApiGameDetail> = {}): ApiGameDetail {
  return {
    id: 'nba-1',
    league: 'NBA',
    home: 'HOM',
    away: 'AWY',
    scheduledTipoff: new Date(TIPOFF * 1000).toISOString(),
    status: 'final',
    markets: [
      {
        pubkey: MARKET,
        kind: 'winner',
        endTs: TIPOFF + 10_800,
        initialPriceBps: 6000,
        seedUsdc: '1000',
      },
    ],
    activity: {
      agent: { swaps: 2, volumeUsdc: '150.5' },
      fans: { swaps: 1, volumeUsdc: '10' },
      others: { swaps: 0, volumeUsdc: '0' },
      lastFanTradeTs: TIPOFF + 300,
      lastAgentTradeTs: TIPOFF + 400,
    },
    ...patch,
  }
}

const snap = (ts: number, period: number, clockSecs: number | null, modelProb: number | null) => ({
  ts,
  homeScore: 0,
  awayScore: 0,
  period,
  clockSecs,
  modelProb,
})
const price = (ts: number, p: number) => ({ market: MARKET, ts, price: p })

function history(patch: Partial<ApiHistory> = {}): ApiHistory {
  return {
    gameId: 'nba-1',
    snapshots: [
      snap(TIPOFF + 100, 1, 700, 0.6),
      snap(TIPOFF + 200, 1, 650, 0.7),
      snap(TIPOFF + 9_000, 4, 0, 1),
      snap(TIPOFF + 9_020, 4, null, 1),
    ],
    prices: [
      price(TIPOFF - 3_590, 0.6),
      price(TIPOFF - 3_585, 0.6),
      price(TIPOFF + 205, 0.68),
      price(TIPOFF + 210, 0.68),
      // Float drift from accrual: not a trade.
      price(TIPOFF + 215, 0.68 + 1e-15),
      // The fan's buy, indexed 5 s after its block time.
      price(TIPOFF + 305, 0.6853),
      price(TIPOFF + 405, 0.66),
    ],
    ...patch,
  }
}

const market: ApiMarketState = { pubkey: MARKET, startTs: TIPOFF - 3_594, endTs: TIPOFF + 10_800 }

const compact = (g = game(), h = history()) =>
  compactGame({ game: g, history: h, market, gameDate: '2026-11-27', fetchedAt: TIPOFF + 20_000 })

describe('compactGame', () => {
  it('keeps only what the simulation reads', () => {
    const f = compact()
    expect(SimFixtureSchema.parse(f)).toEqual(f)
    expect(f).toMatchObject({
      schema: 'horagon.agent-sim.v1',
      gameId: 'nba-1',
      gameDate: '2026-11-27',
      home: 'HOM',
      away: 'AWY',
      tipoff: TIPOFF,
      finalTs: TIPOFF + 9_020,
      market: {
        pubkey: MARKET,
        startTs: TIPOFF - 3_594,
        endTs: TIPOFF + 10_800,
        initialPriceBps: 6000,
        seedUsdc: 1000,
      },
      activity: {
        agentSwaps: 2,
        agentVolumeUsdc: 150.5,
        fanSwaps: 1,
        fanVolumeUsdc: 10,
        lastAgentTradeTs: TIPOFF + 400,
        lastFanTradeTs: TIPOFF + 300,
      },
      fetchedAt: TIPOFF + 20_000,
    })
    expect(f.snapshots).toEqual([
      [TIPOFF + 100, 1, 700, 0.6],
      [TIPOFF + 200, 1, 650, 0.7],
      [TIPOFF + 9_000, 4, 0, 1],
      [TIPOFF + 9_020, 4, null, 1],
    ])
  })

  it('keeps the first price and every change, and drops float drift', () => {
    expect(compact().prices).toEqual([
      [TIPOFF - 3_590, 0.6],
      [TIPOFF + 205, 0.68],
      [TIPOFF + 305, 0.6853],
      [TIPOFF + 405, 0.66],
    ])
  })

  it('places the one fan trade at its block time, on the side its price move shows', () => {
    expect(compact().fanTrades).toEqual([
      { ts: TIPOFF + 300, direction: 'usdcToYes', amountUsdc: 10 },
    ])
    const down = history({
      prices: [price(TIPOFF - 3_590, 0.6), price(TIPOFF + 305, 0.59)],
    })
    expect(compact(game(), down).fanTrades).toEqual([
      { ts: TIPOFF + 300, direction: 'usdcToNo', amountUsdc: 10 },
    ])
  })

  it('has no fan trade when no other wallet traded', () => {
    const g = game({
      activity: {
        agent: { swaps: 0, volumeUsdc: '0' },
        fans: { swaps: 0, volumeUsdc: '0' },
        others: { swaps: 0, volumeUsdc: '0' },
        lastFanTradeTs: null,
        lastAgentTradeTs: null,
      },
    })
    expect(compact(g).fanTrades).toEqual([])
  })

  it('refuses what the public API cannot place: several other trades, or one with no price move', () => {
    const several = game({
      activity: { ...game().activity, fans: { swaps: 2, volumeUsdc: '20' } },
    })
    expect(() => compact(several)).toThrow(/2 trades by other wallets/)
    const others = game({
      activity: { ...game().activity, others: { swaps: 1, volumeUsdc: '5' } },
    })
    expect(() => compact(others)).toThrow(/2 trades by other wallets/)
    const flat = history({ prices: [price(TIPOFF - 3_590, 0.6)] })
    expect(() => compact(game(), flat)).toThrow(/no price move/)
  })

  it('leaves finalTs null for a game that is not final yet', () => {
    const live = history({ snapshots: [snap(TIPOFF + 100, 1, 700, 0.6)] })
    expect(compact(game({ status: 'live' }), live).finalTs).toBeNull()
  })

  it('takes the first Final read as finalTs', () => {
    // A null clock in Q4 or later, with nothing live after it.
    const f = compact()
    expect(f.finalTs).toBe(TIPOFF + 9_020)
  })

  it('refuses a game without exactly one winner market', () => {
    expect(() => compact(game({ markets: [] }))).toThrow(/one winner market/)
  })

  it('refuses a market account that is not the game market', () => {
    expect(() =>
      compactGame({
        game: game(),
        history: history(),
        market: { ...market, pubkey: 'other' },
        gameDate: '2026-11-27',
        fetchedAt: 0,
      }),
    ).toThrow(/market/)
  })
})

describe('fixtureJson', () => {
  it('writes a row per snapshot and price point, and reads back the same fixture', () => {
    const f = compact()
    const text = fixtureJson(f)
    expect(SimFixtureSchema.parse(JSON.parse(text))).toEqual(f)
    expect(text).toContain(`\n    [${TIPOFF + 100},1,700,0.6],\n`)
    expect(text.endsWith('}\n')).toBe(true)
    expect(fixtureJson({ ...f, fanTrades: [] })).toContain('"fanTrades": []')
  })
})
