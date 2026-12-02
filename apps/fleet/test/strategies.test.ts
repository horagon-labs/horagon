import { loadRecordedGames, replay } from '@horagon/agent-kit'
import { FLEET_AGENTS } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import { FLEET_RUN } from '../src/config'
import { STRATEGIES } from '../src/strategies'
import { ANCHOR, anchor } from '../src/strategies/anchor'
import { CLOSER, closer } from '../src/strategies/closer'
import { FADE, fade } from '../src/strategies/fade'
import { baseline, MEMORY_SECS, Memory } from '../src/strategies/memory'
import { MOMENTUM, momentum } from '../src/strategies/momentum'
import { STEADY, steady } from '../src/strategies/steady'
import { input } from './helpers'

const T = 1_000_000

describe('the roster', () => {
  it('has one strategy per FLEET_AGENTS name, under that name', () => {
    expect(Object.keys(STRATEGIES)).toEqual(FLEET_AGENTS.map((a) => a.name))
    for (const [name, make] of Object.entries(STRATEGIES)) expect(make().name).toBe(name)
  })

  it('stays under the kit ceilings: 40 mUSDC a swap, 400 and 15 swaps a game', () => {
    expect(FLEET_RUN.caps).toEqual({ perSwap: 40, perGame: 400, swapsPerGame: 15 })
    expect(FLEET_RUN.slippageBps).toBe(200)
    expect(FLEET_RUN.intervalSecs).toBe(20)
    for (const s of [STEADY, MOMENTUM, FADE, CLOSER, ANCHOR]) expect(s.usdc).toBeLessThanOrEqual(40)
  })
})

describe('memory', () => {
  it('keeps 20 minutes of readings per market, one per moment, and forgets markets that left', () => {
    const m = new Memory()
    for (let t = 0; t <= 3_000; t += 20) m.see(input({ now: T + t }))
    m.see(input({ now: T + 3_000, homePrice: 0.6 }))
    expect(m.held()).toBe(MEMORY_SECS / 20 + 1)
    m.see(input({ now: T + 3_000, market: 'market-2' }))
    expect(m.marketCount()).toBe(2)
    m.forget(new Set(['market-2']))
    expect(m.marketCount()).toBe(1)
    expect(m.held()).toBe(1)
  })

  it('baseline: the oldest reading in the window, only when old enough', () => {
    const r = (now: number) => ({ now, homePrice: 0.5, model: 0.5, homeScore: 0, awayScore: 0 })
    const readings = [r(T - 400), r(T - 250), r(T - 100), r(T)]
    expect(baseline(readings, T, 240, 300)?.now).toBe(T - 250)
    expect(baseline(readings, T, 260, 300)).toBeNull()
    expect(baseline([r(T)], T, 0, 300)?.now).toBe(T)
  })
})

describe('fleet-steady (slow model)', () => {
  const feed = (s: ReturnType<typeof steady>, models: number[], price: number, live?: number) => {
    let out = null
    models.forEach((model, i) => {
      const last = i === models.length - 1
      out = s.decide(
        input({
          now: T + i * 20,
          homePrice: price,
          model: last && live !== undefined ? live : model,
        }),
      )
    })
    return out
  }

  it('buys toward its 5-minute average when the live model agrees, under the average', () => {
    const call = feed(steady(), [0.7, 0.7, 0.7], 0.55)
    expect(call).toMatchObject({ side: 'home', usdc: 30, maxPrice: 0.685 })
    const away = feed(steady(), [0.3, 0.3, 0.3], 0.45)
    expect(away).toMatchObject({ side: 'away', usdc: 30, maxPrice: 0.685 })
  })

  it('needs 3 readings in the last 300 s', () => {
    expect(feed(steady(), [0.7, 0.7], 0.55)).toBeNull()
    const s = steady()
    s.decide(input({ now: T, homePrice: 0.55, model: 0.7 }))
    s.decide(input({ now: T + 10, homePrice: 0.55, model: 0.7 }))
    // 400 s later the first two are out of the window.
    expect(s.decide(input({ now: T + 410, homePrice: 0.55, model: 0.7 }))).toBeNull()
  })

  it('one basket does not move it', () => {
    expect(feed(steady(), [0.5, 0.5, 0.5, 0.5, 0.7], 0.5)).toBeNull()
  })

  it('holds when the live model is not on the same side by more than 0.04', () => {
    expect(feed(steady(), [0.7, 0.7, 0.7], 0.55, 0.58)).toBeNull()
    expect(feed(steady(), [0.7, 0.7, 0.7], 0.55, 0.5)).toBeNull()
  })

  it('keeps 180 s between its own swaps on a market', () => {
    const s = steady()
    s.decide(input({ now: T, homePrice: 0.55, model: 0.7 }))
    s.decide(input({ now: T + 20, homePrice: 0.55, model: 0.7 }))
    expect(
      s.decide(input({ now: T + 40, homePrice: 0.55, model: 0.7, lastSwapAt: T - 100 })),
    ).toBeNull()
    expect(
      s.decide(input({ now: T + 60, homePrice: 0.55, model: 0.7, lastSwapAt: T - 130 })),
    ).not.toBeNull()
  })
})

describe('fleet-momentum (scoring runs)', () => {
  const run = (over: Parameters<typeof input>[0] = {}, base: Parameters<typeof input>[0] = {}) => {
    const s = momentum()
    s.decide(input({ now: T, homeScore: 40, awayScore: 38, homePrice: 0.5, model: 0.6, ...base }))
    return s.decide(
      input({ now: T + 200, homeScore: 49, awayScore: 38, homePrice: 0.51, model: 0.6, ...over }),
    )
  }

  it('buys the team on a 7-point run the price has not caught up with', () => {
    expect(run()).toMatchObject({ side: 'home', usdc: 20, maxPrice: 0.54 })
    // A run for the away team: 40-38 to 40-46.
    expect(run({ homeScore: 40, awayScore: 46, homePrice: 0.49, model: 0.45 })).toMatchObject({
      side: 'away',
      maxPrice: 0.54,
    })
  })

  it('holds when the price caught up, the run is short, or the model sits under the price', () => {
    expect(run({ homePrice: 0.53 })).toBeNull()
    expect(run({ homeScore: 46 })).toBeNull()
    expect(run({ model: 0.5 })).toBeNull()
  })

  it('needs a reading at least 180 s old, within 240 s', () => {
    expect(run({ now: T + 100 })).toBeNull()
    expect(run({ now: T + 300 })).toBeNull()
  })

  it('in Q4 needs more than 120 s of regulation left; acts in periods 1 to 3', () => {
    expect(run({ period: 4, clockSecs: 100 }, { period: 4, clockSecs: 300 })).toBeNull()
    expect(run({ period: 4, clockSecs: 300 }, { period: 4, clockSecs: 500 })).not.toBeNull()
    expect(run({ period: 5, clockSecs: 200 }, { period: 5, clockSecs: 400 })).toBeNull()
    expect(run({ period: 1 })).not.toBeNull()
  })

  it('keeps 240 s between its own swaps', () => {
    expect(run({ lastSwapAt: T + 10 })).toBeNull()
    expect(run({ lastSwapAt: T - 50 })).not.toBeNull()
  })
})

describe('fleet-fade (fade the swing)', () => {
  const swing = (
    over: Parameters<typeof input>[0] = {},
    base: Parameters<typeof input>[0] = {},
  ) => {
    const s = fade()
    s.decide(input({ now: T, homePrice: 0.5, model: 0.5, ...base }))
    return s.decide(input({ now: T + 250, homePrice: 0.6, model: 0.52, ...over }))
  }

  it('buys the side the price moved away from, never above the model', () => {
    expect(swing()).toMatchObject({ side: 'away', usdc: 20, maxPrice: 0.48 })
    expect(swing({ homePrice: 0.4, model: 0.48 })).toMatchObject({ side: 'home', maxPrice: 0.48 })
  })

  it('fades a move the model went against', () => {
    expect(swing({ model: 0.45 })).toMatchObject({ side: 'away', maxPrice: 0.55 })
  })

  it('holds when the model moved more than half as far, or the move is under 0.07', () => {
    expect(swing({ model: 0.56 })).toBeNull()
    expect(swing({ homePrice: 0.56 })).toBeNull()
  })

  it('periods 1 to 3 only, and the move measured over 240 to 300 s', () => {
    expect(swing({ period: 4 })).toBeNull()
    expect(swing({ now: T + 200 })).toBeNull()
    expect(swing({ now: T + 320 })).toBeNull()
  })

  it('holds when the model gives that side no more than its price, and keeps 300 s spacing', () => {
    expect(swing({ model: 0.61 }, { model: 0.6 })).toBeNull()
    expect(swing({ lastSwapAt: T })).toBeNull()
  })
})

describe('fleet-closer (late game)', () => {
  it('trades toward the model in the last 6 minutes and in overtime', () => {
    expect(
      closer().decide(input({ period: 4, clockSecs: 300, model: 0.8, homePrice: 0.7 })),
    ).toMatchObject({ side: 'home', usdc: 40, maxPrice: 0.79 })
    expect(
      closer().decide(input({ period: 5, clockSecs: 200, model: 0.2, homePrice: 0.3 })),
    ).toMatchObject({ side: 'away', maxPrice: 0.79 })
  })

  it('holds earlier in the game, and when the gap is 0.03 or less', () => {
    expect(
      closer().decide(input({ period: 4, clockSecs: 400, model: 0.8, homePrice: 0.7 })),
    ).toBeNull()
    expect(
      closer().decide(input({ period: 3, clockSecs: 100, model: 0.8, homePrice: 0.7 })),
    ).toBeNull()
    expect(
      closer().decide(input({ period: 4, clockSecs: null, model: 0.8, homePrice: 0.7 })),
    ).toBeNull()
    expect(
      closer().decide(input({ period: 4, clockSecs: 300, model: 0.72, homePrice: 0.7 })),
    ).toBeNull()
  })

  it('keeps 60 s between its own swaps', () => {
    const at = (lastSwapAt: number) =>
      closer().decide(input({ period: 4, clockSecs: 300, model: 0.8, homePrice: 0.7, lastSwapAt }))
    expect(at(T - 30)).toBeNull()
    expect(at(T - 61)).not.toBeNull()
  })
})

describe('fleet-anchor (pregame anchor)', () => {
  it('holds the price halfway between the model and the first price it saw', () => {
    const s = anchor()
    expect(s.decide(input({ now: T, homePrice: 0.5, model: 0.5 }))).toBeNull()
    expect(s.decide(input({ now: T + 20, homePrice: 0.5, model: 0.8 }))).toMatchObject({
      side: 'home',
      usdc: 25,
      maxPrice: 0.65,
    })
  })

  it('keeps its first price after the 20-minute memory moved on', () => {
    const s = anchor()
    s.decide(input({ now: T, homePrice: 0.3, model: 0.3 }))
    for (let t = 20; t <= 1_500; t += 20)
      s.decide(input({ now: T + t, homePrice: 0.5, model: 0.5 }))
    // Target (0.3 + 0.5) / 2 = 0.4: 0.1 under the price.
    expect(s.decide(input({ now: T + 1_520, homePrice: 0.5, model: 0.5 }))).toMatchObject({
      side: 'away',
      maxPrice: 0.6,
    })
  })

  it('first half only, a gap over 0.08, and 300 s spacing', () => {
    const at = (over: Parameters<typeof input>[0]) => {
      const s = anchor()
      s.decide(input({ now: T, homePrice: 0.5 }))
      return s.decide(input({ now: T + 20, homePrice: 0.5, model: 0.8, ...over }))
    }
    expect(at({ period: 3 })).toBeNull()
    expect(at({ model: 0.64 })).toBeNull()
    expect(at({ lastSwapAt: T - 100 })).toBeNull()
    expect(at({ period: 1 })).not.toBeNull()
  })
})

describe('replay over the kit fixtures', () => {
  const games = loadRecordedGames()

  for (const make of Object.values(STRATEGIES)) {
    const name = make().name
    it(`${name} runs over the three recorded games within its caps`, async () => {
      const lines: string[] = []
      const out = await replay(games, make(), FLEET_RUN, (l) => lines.push(l))
      expect(out).toHaveLength(games.length)
      for (const g of out) {
        expect(g.calls.length).toBeLessThanOrEqual(FLEET_RUN.caps.swapsPerGame)
        expect(g.totalUsdc).toBeLessThanOrEqual(FLEET_RUN.caps.perGame)
        for (const c of g.calls) expect(c.usdc).toBeLessThanOrEqual(FLEET_RUN.caps.perSwap)
      }
    })
  }
})
