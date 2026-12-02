import { type Call, type Ledger, memoryLedger } from '@horagon/agent-kit'
import { describe, expect, it } from 'vitest'
import { Coordinator, GATES, HOLD_LOG_SECS } from '../src/coordinator'
import { input } from './helpers'

const T = 1_000_000
const CALL: Call = { side: 'home', usdc: 30, maxPrice: 0.7, reason: 'test' }

let n = 0
function send(
  ledger: Ledger,
  over: { ts: number; side?: 'home' | 'away'; usdc?: number; market?: string; status?: string },
) {
  const sig = `sig-${++n}`
  ledger.append({
    type: 'send',
    ts: over.ts,
    kind: 'swap',
    gameId: 'nba-1',
    market: over.market ?? 'market-1',
    side: over.side ?? 'home',
    amountIn: String(Math.round((over.usdc ?? 20) * 1_000_000)),
    sig,
    status: 'sending',
  })
  if (over.status) {
    ledger.append({
      type: 'status',
      ts: over.ts,
      sig,
      status: over.status as 'confirmed' | 'failed' | 'unknown',
    })
  }
}

function setup(
  opts: {
    fanAt?: number | null
    fanFails?: boolean
    stopped?: boolean
    bot?: { ts: number; side: 'home' | 'away' | null } | null
    clutch?: boolean
  } = {},
) {
  const ledgers = new Map<string, Ledger>([
    ['fleet-steady', memoryLedger()],
    ['fleet-fade', memoryLedger()],
  ])
  const lines: string[] = []
  let stopped = opts.stopped ?? false
  const fanReads: string[] = []
  const c = new Coordinator({
    ledgers,
    fans: {
      lastFanSwapAt: async (gameId, market) => {
        fanReads.push(`${gameId}/${market}`)
        if (opts.fanFails) throw new Error('read failed')
        return opts.fanAt ?? null
      },
      lastBotSwap: async () => opts.bot ?? null,
      clutchActive: async () => opts.clutch ?? false,
    },
    stopped: () => stopped,
    marketGapSecs: 180,
    log: (l) => lines.push(l),
  })
  const steady = ledgers.get('fleet-steady') as Ledger
  const fadeL = ledgers.get('fleet-fade') as Ledger
  return {
    c,
    steady,
    fade: fadeL,
    lines,
    fanReads,
    stop: (v: boolean) => {
      stopped = v
    },
  }
}

const at = (over: Parameters<typeof input>[0] = {}) =>
  input({ now: T, homePrice: 0.5, liquidityUsdc: 2_000, ...over })

describe('gates', () => {
  it('passes a call with nothing in the way, clamped to a 3-point step', async () => {
    const { c } = setup()
    expect(await c.gate('fleet-steady', at(), CALL)).toEqual({
      call: { ...CALL, usdc: 30, maxPrice: 0.53 },
    })
  })

  it('1. the STOP file holds every agent', async () => {
    const { c } = setup({ stopped: true })
    expect(await c.gate('fleet-steady', at(), CALL)).toEqual({ hold: 'stop-file' })
  })

  it('2. one fleet swap per market per 180 s, whichever agent sent it', async () => {
    const { c, fade } = setup()
    send(fade, { ts: T - 100, side: 'home' })
    expect(await c.gate('fleet-steady', at(), CALL)).toMatchObject({ hold: 'market-gap' })
    // Another market is free.
    expect(await c.gate('fleet-steady', at({ market: 'market-2' }), CALL)).toHaveProperty('call')
    // 180 s later it is free again.
    expect(await c.gate('fleet-steady', at({ now: T + 80 }), CALL)).toHaveProperty('call')
  })

  it('2. a swap seen failing does not count', async () => {
    const { c, fade } = setup()
    send(fade, { ts: T - 100, status: 'failed' })
    expect(await c.gate('fleet-steady', at(), CALL)).toHaveProperty('call')
  })

  it('3. no buying the other side within 600 s of another agent; its own side is fine', async () => {
    const { c, fade, steady } = setup()
    send(fade, { ts: T - 400, side: 'away' })
    expect(await c.gate('fleet-steady', at(), CALL)).toMatchObject({ hold: 'ping-pong' })
    expect(
      await c.gate('fleet-steady', at(), { ...CALL, side: 'away', maxPrice: 0.6 }),
    ).toHaveProperty('call')
    // Its own earlier buy of the other side is not ping-pong (the kit's own cooldown governs it).
    const own = setup()
    send(own.steady, { ts: T - 400, side: 'away' })
    expect(await own.c.gate('fleet-steady', at(), CALL)).toHaveProperty('call')
    // 600 s later the other side is open again.
    expect(await c.gate('fleet-steady', at({ now: T + 200 }), CALL)).toHaveProperty('call')
    expect(steady.lines()).toHaveLength(0)
  })

  it('4. no swap within 90 s of a fan swap on the market; a failed read holds', async () => {
    expect(await setup({ fanAt: T - 60 }).c.gate('fleet-steady', at(), CALL)).toMatchObject({
      hold: 'fan-courtesy',
    })
    expect(await setup({ fanAt: T - 91 }).c.gate('fleet-steady', at(), CALL)).toHaveProperty('call')
    expect(await setup({ fanFails: true }).c.gate('fleet-steady', at(), CALL)).toMatchObject({
      hold: 'fan-read-failed',
    })
    const s = setup()
    await s.c.gate('fleet-steady', at(), CALL)
    expect(s.fanReads).toEqual(['nba-1/market-1'])
  })

  it("4b. not against horagon:bot's push within 150 s; with it, or later, passes", async () => {
    const against = setup({ bot: { ts: T - 30, side: 'away' } })
    expect(await against.c.gate('fleet-steady', at(), CALL)).toMatchObject({
      hold: 'bot-courtesy',
      detail: 'horagon:bot pushed away 30 s ago',
    })
    // The same way as the bot: the gap to the model does not grow, so no hold.
    expect(
      await setup({ bot: { ts: T - 30, side: 'home' } }).c.gate('fleet-steady', at(), CALL),
    ).toHaveProperty('call')
    expect(
      await setup({ bot: { ts: T - GATES.botCourtesySecs, side: 'away' } }).c.gate(
        'fleet-steady',
        at(),
        CALL,
      ),
    ).toHaveProperty('call')
    // A direction not known here holds too (fail closed).
    expect(
      await setup({ bot: { ts: T - 30, side: null } }).c.gate('fleet-steady', at(), CALL),
    ).toMatchObject({ hold: 'bot-courtesy' })
  })

  it("4c. never while the Clutch Window's team reserve is in the pool", async () => {
    expect(await setup({ clutch: true }).c.gate('fleet-steady', at(), CALL)).toEqual({
      hold: 'clutch-reserve',
    })
    expect(await setup({ clutch: false }).c.gate('fleet-steady', at(), CALL)).toHaveProperty('call')
  })

  it('5. the fleet together: at most 30 swaps and 900 mUSDC per market', async () => {
    const a = setup()
    for (let i = 0; i < 30; i++) send(i % 2 ? a.steady : a.fade, { ts: T - 10_000 + i, usdc: 1 })
    expect(await a.c.gate('fleet-steady', at(), CALL)).toMatchObject({ hold: 'fleet-game-cap' })
    const b = setup()
    send(b.fade, { ts: T - 10_000, usdc: 450 })
    send(b.steady, { ts: T - 9_000, usdc: 440 })
    // 10 mUSDC left: the call is clamped to it.
    expect(await b.c.gate('fleet-steady', at(), CALL)).toMatchObject({ call: { usdc: 10 } })
    send(b.steady, { ts: T - 8_000, usdc: 10 })
    expect(await b.c.gate('fleet-steady', at(), CALL)).toMatchObject({ hold: 'fleet-game-cap' })
  })

  it('6. each agent: at most 40 swaps and 800 mUSDC per ET night', async () => {
    const a = setup()
    for (let i = 0; i < 40; i++) {
      send(a.steady, { ts: T - 3_000 + i, usdc: 1, market: `m-${i}` })
    }
    expect(await a.c.gate('fleet-steady', at(), CALL)).toMatchObject({ hold: 'night-cap' })
    // Another agent is not held by it.
    expect(await a.c.gate('fleet-fade', at(), CALL)).toHaveProperty('call')
    // The next ET night starts afresh.
    expect(await a.c.gate('fleet-steady', at({ now: T + 86_400 }), CALL)).toHaveProperty('call')
    const b = setup()
    for (let i = 0; i < 20; i++) send(b.steady, { ts: T - 3_000 + i, usdc: 39.5, market: `m-${i}` })
    expect(await b.c.gate('fleet-steady', at(), CALL)).toMatchObject({ call: { usdc: 10 } })
  })

  it('7. at most 3% of the pool depth, and a maxPrice at most 3 points over the price', async () => {
    const { c } = setup()
    expect(await c.gate('fleet-steady', at({ liquidityUsdc: 500 }), CALL)).toMatchObject({
      call: { usdc: 15 },
    })
    expect(await c.gate('fleet-steady', at({ liquidityUsdc: 20 }), CALL)).toMatchObject({
      hold: 'too-small',
    })
    expect(await c.gate('fleet-steady', at({ liquidityUsdc: null }), CALL)).toEqual({
      hold: 'no-depth',
    })
    // The strategy's own lower maxPrice stands; one at or under the price holds.
    expect(await c.gate('fleet-steady', at(), { ...CALL, maxPrice: 0.52 })).toMatchObject({
      call: { maxPrice: 0.52 },
    })
    expect(await c.gate('fleet-steady', at(), { ...CALL, maxPrice: 0.49 })).toMatchObject({
      hold: 'max-price',
    })
    // Away: the side's own price.
    expect(
      await c.gate('fleet-steady', at({ homePrice: 0.3 }), {
        ...CALL,
        side: 'away',
        maxPrice: 0.9,
      }),
    ).toMatchObject({ call: { maxPrice: 0.73 } })
    // Never 1 or more.
    expect(
      await c.gate('fleet-steady', at({ homePrice: 0.98 }), { ...CALL, maxPrice: undefined }),
    ).toMatchObject({ call: { maxPrice: GATES.maxPriceCeiling } })
  })
})

describe('wrap', () => {
  it('asks the strategy first, then logs a hold as held <reason> and returns null', async () => {
    const s = setup({ fanAt: T - 10 })
    const seen: number[] = []
    const wrapped = s.c.wrap('fleet-steady', {
      name: 'x',
      decide: (i) => {
        seen.push(i.now)
        return CALL
      },
    })
    expect(wrapped.name).toBe('fleet-steady')
    expect(await wrapped.decide(at())).toBeNull()
    expect(seen).toEqual([T])
    expect(s.lines[0]).toMatch(
      /\[fleet-steady\] MIA@NYK held fan-courtesy \(a fan swapped 10 s ago\)/,
    )
    expect(s.c.holds).toBe(1)
  })

  it('logs a repeated hold on the same agent and market once per 5 minutes', async () => {
    const s = setup({ fanAt: T - 10 })
    const wrapped = s.c.wrap('fleet-steady', { name: 'x', decide: () => CALL })
    await wrapped.decide(at())
    await wrapped.decide(at({ now: T + 20 }))
    expect(s.lines).toHaveLength(1)
    await wrapped.decide(at({ market: 'market-2' }))
    expect(s.lines).toHaveLength(2)
    s.stop(true)
    await wrapped.decide(at({ now: T + 40 }))
    expect(s.lines.at(-1)).toMatch(/held stop-file/)
    s.stop(false)
    // Another reason logs; the same one again 5 minutes on logs too.
    await wrapped.decide(at({ now: T + 60 }))
    expect(s.lines).toHaveLength(4)
    s.stop(true)
    await wrapped.decide(at({ now: T + 70 }))
    await wrapped.decide(at({ now: T + 70 + HOLD_LOG_SECS - 1 }))
    expect(s.lines).toHaveLength(5)
    await wrapped.decide(at({ now: T + 70 + HOLD_LOG_SECS }))
    expect(s.lines).toHaveLength(6)
    expect(s.c.holds).toBe(8)
  })

  it('passes a null from the strategy without reading anything', async () => {
    const s = setup()
    const wrapped = s.c.wrap('fleet-steady', { name: 'x', decide: () => null })
    expect(await wrapped.decide(at())).toBeNull()
    expect(s.fanReads).toEqual([])
  })

  it('returns the clamped call (3% of a 2,000 mUSDC depth; the kit then caps it at 40 a swap)', async () => {
    const s = setup()
    const wrapped = s.c.wrap('fleet-steady', { name: 'x', decide: () => ({ ...CALL, usdc: 99 }) })
    expect(await wrapped.decide(at())).toMatchObject({ usdc: 60, maxPrice: 0.53 })
  })
})
