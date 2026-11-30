// First screen v2 S8, "Night facts in the API": the reference agent's cap (`agent.cappedAt`,
// `capKind`, and `activity.agent.cappedAt` on GET /games/{id}), the hero's frames (`moments`),
// the first Final read, the halt's block time and `closedAt`, and the evidence hash. Accepted on
// the saved ET 11-24, 11-25 and 11-27 captures (tests/fixtures/nights), where every expected
// time, score and price is the capture's own, and on a seeded night whose low falls after the
// cap. The caps come from AGENT_CAP_ERAS (@horagon/sdk), never from a number typed here.
import { readFileSync, writeFileSync } from 'node:fs'
import type { TradeRow } from '@horagon/db'
import {
  insertTrades,
  schema,
  updateGameLive,
  upsertMarket,
  upsertScheduledGames,
} from '@horagon/db'
import {
  AGENT_CAP_ERAS,
  type AgentCapEra,
  agentCapEra,
  agentCaps,
  formatAmount,
  GameDetailSchema,
  type Night,
  type NightGame,
  NightSchema,
  parseAmount,
  REFERENCE_AGENT_WALLET,
} from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { agentCap } from '../src/activity'
import { createApp } from '../src/app'
import { HALT_TIME_RETRY_MS, haltTimeReader } from '../src/halt-time'
import { MOVED_MIN, type MomentInput, nightMoments } from '../src/nights'
import { FakeChain, makeEnv, type TestEnv } from './helpers'
import { type RawNight, readCapture, seedCapture } from './night-capture'

const utc = (iso: string) => Date.parse(iso) / 1000

const ATL_BOS = 'nba-401909330'
const MIA_NYK = 'nba-401909326'
const PHI_IND = 'nba-401909328'
const GSW_POR = 'nba-401909336'

/** The capture's halts, as the devnet RPC answered: one slot per signature, finalized. */
function chainOf(chain: FakeChain, raw: RawNight) {
  let slot = 500_000_000
  for (const [sig, time] of Object.entries(raw.haltBlockTimes ?? {})) {
    slot++
    chain.statuses.set(sig, {
      slot,
      confirmations: null,
      err: null,
      confirmationStatus: 'finalized',
    })
    chain.blockTimes.set(slot, time)
  }
}

const gameOf = (night: Night, id: string): NightGame => {
  const g = night.games.find((x) => x.id === id)
  if (!g) throw new Error(`no ${id}`)
  return g
}

/** The non-null moments' names, in frame order. */
const frames = (g: NightGame) =>
  Object.entries(g.moments)
    .filter(([, m]) => m !== null)
    .map(([k]) => k)

/** The capture's first Final read of a game: its first snapshot with period >= 4 and no clock. */
const firstFinalRead = (raw: RawNight, id: string) =>
  raw.history[id]?.snapshots.find((s) => s[3] >= 4 && s[4] === null)?.[0]

describe('S8 on the ET 11-27 capture', () => {
  const RAW = readCapture('2026-11-27')
  let env: TestEnv
  let app: ReturnType<typeof createApp>
  let night: Night

  beforeAll(async () => {
    env = await makeEnv()
    chainOf(env.chain, RAW)
    app = createApp(env.deps)
    await seedCapture(env.h.db, RAW, '2026-11-27')
    const res = await app.request('/api/v1/nights/2026-11-27')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('s-maxage=600, stale-while-revalidate=600')
    night = NightSchema.parse(await res.json())
  }, 180_000)
  afterAll(async () => {
    await env.h.close()
  })

  it('reads the night under the first era: 40 swaps, 2,000 mUSDC, no overtime growth', () => {
    const era = agentCapEra(utc(gameOf(night, ATL_BOS).scheduledTipoff))
    expect(era).toBe(AGENT_CAP_ERAS[0])
    expect(era?.maxSwapsPerGame).toBe(40)
    expect(formatAmount(era?.maxPerGameRaw ?? 0n)).toBe('2000')
  })

  it('ATL @ BOS: capped by budget at Q4 2:37, 81–78, 69.5%, its last swap', () => {
    const g = gameOf(night, ATL_BOS)
    const detail = RAW.details[ATL_BOS]?.activity
    expect(g.agent).toEqual({
      swaps: detail?.agent.swaps,
      volumeUsdc: detail?.agent.volumeUsdc,
      lastTs: detail?.lastAgentTradeTs,
      cappedAt: detail?.lastAgentTradeTs,
      capKind: 'budget',
    })
    expect(g.agent.cappedAt).toBe(utc('2026-11-28T03:11:50Z'))
    expect(g.moments.cap).toEqual({
      ts: g.agent.cappedAt,
      prob: expect.closeTo(0.695, 3),
      period: 4,
      clockSecs: 2 * 60 + 37,
      winnerScore: 81,
      loserScore: 78,
      stoodStill: true,
    })
    // No other wallet traded after it: the price stood still to the close.
    expect(g.moments.final).toMatchObject({ prob: g.moments.cap?.prob, stoodStill: true })
    expect(g.closed).toBeCloseTo(g.moments.cap?.prob ?? -1, 9)
  })

  it('ATL @ BOS: halted on chain at 03:24:40Z, 4 s after the first Final read at 03:24:36Z', () => {
    const g = gameOf(night, ATL_BOS)
    expect(g.firstFinalReadTs).toBe(utc('2026-11-28T03:24:36Z'))
    expect(g.firstFinalReadTs).toBe(firstFinalRead(RAW, ATL_BOS))
    expect(g.haltTs).toBe(utc('2026-11-28T03:24:40Z'))
    expect((g.haltTs ?? 0) - (g.firstFinalReadTs ?? 0)).toBe(4)
    expect(g.closedAt).toEqual({ ts: g.haltTs, from: 'halt' })
    expect(g.resolution.evidenceHash).toBe(
      RAW.details[ATL_BOS]?.resolutions.find((r) => r.kind === 'winner')?.evidenceHash,
    )
    expect(g.resolution.evidenceHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('ATL @ BOS: its flat Q2 is not a cap', () => {
    const g = gameOf(night, ATL_BOS)
    const [q2, q3] = [g.periodStarts[1] as number, g.periodStarts[2] as number]
    const market = RAW.games.find((x) => x.id === ATL_BOS)?.markets[0]?.pubkey ?? ''
    const points = (RAW.history[ATL_BOS]?.prices[market] ?? []).filter(([t]) => t >= q2 && t < q3)
    // The price sat still most of Q2 (the agent inside its band) ...
    let flat = 0
    let start = points[0] as [number, number]
    for (const p of points) {
      if (Math.abs(p[1] - start[1]) > 1e-9) start = p
      else flat = Math.max(flat, p[0] - start[0])
    }
    expect(flat).toBeGreaterThan((q3 - q2) / 2)
    // ... yet the only cap is the Q4 one, and nothing before it stood still.
    expect(g.agent.cappedAt).toBeGreaterThan(g.periodStarts[3] as number)
    for (const m of [g.moments.open, g.moments.low, g.moments.firstLead]) {
      expect(m?.stoodStill).toBe(false)
    }
  })

  it('ATL @ BOS: the frames are Open, Low Q3 6:07 53–65 5.9%, First lead Q3 0:25 70–69 40%, the cap, Final', () => {
    const g = gameOf(night, ATL_BOS)
    expect(frames(g)).toEqual(['open', 'low', 'firstLead', 'cap', 'final'])
    expect(g.moments.open).toEqual({
      ts: g.price[0]?.[0],
      prob: g.openedBps / 10_000,
      period: 0,
      clockSecs: null,
      winnerScore: 0,
      loserScore: 0,
      stoodStill: false,
    })
    expect(g.moments.low).toMatchObject({
      prob: expect.closeTo(0.059, 3),
      period: 3,
      clockSecs: 6 * 60 + 7,
      winnerScore: 53,
      loserScore: 65,
    })
    expect(g.moments.firstLead).toMatchObject({
      prob: expect.closeTo(0.4, 3),
      period: 3,
      clockSecs: 25,
      winnerScore: 70,
      loserScore: 69,
    })
    expect(g.moments.final).toMatchObject({
      ts: g.firstFinalReadTs,
      period: 4,
      clockSecs: null,
      winnerScore: 87,
      loserScore: 86,
    })
  })

  it('MIA @ NYK: capped by swaps at Q3 6:38', () => {
    const g = gameOf(night, MIA_NYK)
    expect(g.agent.capKind).toBe('swaps')
    expect(g.agent.swaps).toBe(agentCaps(AGENT_CAP_ERAS[0] as AgentCapEra, g.period).swaps)
    expect(g.moments.cap).toMatchObject({
      ts: g.agent.cappedAt,
      period: 3,
      clockSecs: 6 * 60 + 38,
      winnerScore: 70,
      loserScore: 61,
      // The one fan swap came early, before the cap.
      stoodStill: true,
    })
    expect(g.calls.fans).toBe(1)
  })

  it('PHI @ IND: not capped, with 34.81 mUSDC of its budget left', () => {
    const g = gameOf(night, PHI_IND)
    const era = agentCapEra(utc(g.scheduledTipoff))
    if (!era) throw new Error('no era')
    expect(formatAmount(agentCaps(era, g.period).usdcRaw - parseAmount(g.agent.volumeUsdc))).toBe(
      '34.810398',
    )
    expect(g.agent.swaps).toBeLessThan(agentCaps(era, g.period).swaps)
    expect(g.agent).toMatchObject({ cappedAt: null, capKind: null })
    expect(g.moments.cap).toBeNull()
  })

  it('GSW @ POR: no cap, and its frames are Open and Final only', () => {
    const g = gameOf(night, GSW_POR)
    expect(g.agent).toMatchObject({ cappedAt: null, capKind: null })
    expect(frames(g)).toEqual(['open', 'final'])
  })

  it('counts 7 of 11 games capped, from cappedAt', () => {
    expect(night.games).toHaveLength(11)
    const capped = night.games.filter((g) => g.agent.cappedAt !== null)
    expect(capped).toHaveLength(7)
    expect(capped.filter((g) => g.agent.capKind === 'swaps').map((g) => g.id)).toEqual([MIA_NYK])
    // Every capped game has the cap frame, and no game without a cap has one.
    for (const g of night.games) expect(g.moments.cap !== null).toBe(g.agent.cappedAt !== null)
  })

  it('reads every halt once: one status call, then the cache', async () => {
    const before = { status: env.chain.statusCalls, time: env.chain.blockTimeCalls }
    expect(before.status).toBe(1)
    expect(before.time).toBe(11)
    for (const g of night.games) {
      expect(g.haltTs).toBe(
        RAW.haltBlockTimes?.[
          RAW.details[g.id]?.resolutions.find((r) => r.kind === 'winner')?.haltSig ?? ''
        ],
      )
    }
    await app.request('/api/v1/nights/2026-11-27')
    expect(env.chain.statusCalls).toBe(before.status)
    expect(env.chain.blockTimeCalls).toBe(before.time)
  })

  it('says on GET /games/{id} when the agent reached its cap', async () => {
    for (const [id, cappedAt, capKind] of [
      [ATL_BOS, gameOf(night, ATL_BOS).agent.cappedAt, 'budget'],
      [MIA_NYK, gameOf(night, MIA_NYK).agent.cappedAt, 'swaps'],
      [PHI_IND, null, null],
    ] as const) {
      const res = await app.request(`/api/v1/games/${id}`)
      const d = GameDetailSchema.parse(await res.json())
      expect(d.activity.agent).toMatchObject({ cappedAt, capKind })
    }
  })

  it('is the night the web draws its faces from: tests/fixtures/nights/2026-11-27.night.json', () => {
    // The web's face tests (apps/web/test/kept-face*.test.tsx) read this file, the API's own
    // answer for the capture. Regenerate it with UPDATE_NIGHT_FIXTURES=1 after a change to /nights.
    const file = new URL('../../../tests/fixtures/nights/2026-11-27.night.json', import.meta.url)
    const served = `${JSON.stringify(night, null, 2)}\n`
    if (process.env.UPDATE_NIGHT_FIXTURES === '1') writeFileSync(file, served)
    expect(readFileSync(file, 'utf8')).toBe(served)
  })
})

describe('S8 degrade: no halt block time', () => {
  const RAW = readCapture('2026-11-27')
  let env: TestEnv
  let night: Night
  let cacheControl: string | null = null

  beforeAll(async () => {
    env = await makeEnv()
    env.chain.statusesFail = true
    await seedCapture(env.h.db, RAW, '2026-11-27')
    const res = await createApp(env.deps).request('/api/v1/nights/2026-11-27')
    expect(res.status).toBe(200)
    cacheControl = res.headers.get('cache-control')
    night = NightSchema.parse(await res.json())
  }, 180_000)
  afterAll(async () => {
    await env.h.close()
  })

  it('answers haltTs null and closes at the first Final read, labelled as such', () => {
    for (const g of night.games) {
      expect(g.haltTs).toBeNull()
      expect(g.closedAt).toEqual({ ts: g.firstFinalReadTs, from: 'final-read' })
    }
    expect(gameOf(night, ATL_BOS).closedAt?.ts).toBe(utc('2026-11-28T03:24:36Z'))
  })

  it('caches the night briefly while a halt time is unread, so it shows once final', () => {
    expect(cacheControl).toBe('s-maxage=30, stale-while-revalidate=30')
  })
})

describe('S8 on the ET 11-24 and 11-25 captures (before the agent traded)', () => {
  for (const date of ['2026-11-24', '2026-11-25']) {
    describe(date, () => {
      const RAW = readCapture(date)
      let env: TestEnv
      let night: Night
      beforeAll(async () => {
        env = await makeEnv()
        await seedCapture(env.h.db, RAW, date)
        night = NightSchema.parse(
          await (await createApp(env.deps).request(`/api/v1/nights/${date}`)).json(),
        )
      }, 180_000)
      afterAll(async () => {
        await env.h.close()
      })

      it('has no cap and no stood-still frame; no halt, so it closes at the first Final read', () => {
        expect(night.games).toHaveLength(RAW.games.length)
        for (const g of night.games) {
          expect(g.agent).toEqual({
            swaps: 0,
            volumeUsdc: '0',
            lastTs: null,
            cappedAt: null,
            capKind: null,
          })
          expect(g.moments.cap).toBeNull()
          expect(Object.values(g.moments).some((m) => m?.stoodStill)).toBe(false)
          // Where no wallet moved the price half a point under the open, the open is the low,
          // and the frames are Open and Final. On ET 11-24 3 swaps by a team or bot wallet moved
          // BOS @ WAS (BOS from 74.9% to 65.8%), so it has a Low frame too.
          const low = Math.min(...g.price.map(([, p]) => p))
          const dipped = g.openedBps / 10_000 - low >= MOVED_MIN
          expect(frames(g)).toEqual(dipped ? ['open', 'low', 'final'] : ['open', 'final'])
          expect(dipped).toBe(g.id === 'nba-401909315')
          expect(g.haltTs).toBeNull()
          expect(g.firstFinalReadTs).toBe(firstFinalRead(RAW, g.id))
          expect(g.closedAt).toEqual({ ts: g.firstFinalReadTs, from: 'final-read' })
        }
      })
    })
  }
})

// A seeded night in the pace era (ET 11-29): NYK (home) opened 60% and beat MIA 104–100. The
// agent bought MIA 20 times for 100 mUSDC each, its whole budget, and its capping swap set NYK's
// lowest price, 30%, at Q3 5:00, down 60–70. Nobody traded after it: the price stood still while
// NYK came back.
describe('S8 on a seeded low-after-cap night', () => {
  const TIP = utc('2026-11-30T00:30:00Z')
  const MARKET = Keypair.fromSeed(new Uint8Array(32).fill(21)).publicKey.toBase58()
  const era = agentCapEra(TIP)
  let env: TestEnv
  let night: Night

  beforeAll(async () => {
    if (!era) throw new Error('no era')
    env = await makeEnv()
    const db = env.h.db
    const at = (s: number) => new Date((TIP + s) * 1000)
    await upsertScheduledGames(db, [
      {
        id: 'nba-401909500',
        league: 'NBA',
        externalId: '401909500',
        gameDate: '2026-11-29',
        home: 'NYK',
        away: 'MIA',
        scheduledTipoff: at(0),
        status: 'scheduled',
        p0: 0.6,
      },
    ])
    await updateGameLive(db, 'nba-401909500', {
      status: 'final',
      homeScore: 104,
      awayScore: 100,
      period: 4,
      clockSecs: null,
      periods: [],
      modelProb: 1,
      feedUpdatedAt: at(7000),
    })
    await upsertMarket(db, {
      pubkey: MARKET,
      gameId: 'nba-401909500',
      kind: 0,
      marketId: 'low-after-cap',
      gameMarketPda: 'gm-low-after-cap',
      yesMint: 'yes',
      noMint: 'no',
      initialPriceBps: 6000,
      endTs: at(7800),
      seedAmount: 1_000_000_000n,
      status: 'halted',
    })
    // [secs, period, clock, home, away]
    const snaps: Array<[number, number, number | null, number, number]> = [
      [0, 1, 720, 0, 0],
      [1800, 2, 720, 30, 31],
      [3600, 3, 720, 52, 55],
      [4000, 3, 300, 60, 70],
      [5400, 4, 720, 80, 82],
      [6000, 4, 300, 95, 92],
      [6600, 4, null, 104, 100],
    ]
    await db.insert(schema.gameSnapshots).values(
      snaps.map(([s, period, clockSecs, homeScore, awayScore]) => ({
        gameId: 'nba-401909500',
        ts: at(s),
        period,
        clockSecs,
        homeScore,
        awayScore,
        modelProb: 0.5,
      })),
    )
    const swaps = era.maxPerGameRaw / 100_000_000n
    const capAt = 4000
    const prices: Array<[number, number]> = [[-3600, 0.6]]
    const trades = Array.from({ length: Number(swaps) }, (_, k) => {
      const s = k === Number(swaps) - 1 ? capAt : 300 + k * 180
      prices.push([s + 3, 0.59 - (k + 1) * (0.29 / Number(swaps))])
      return {
        sig: `lac${k}`,
        ixIndex: 0,
        market: MARKET,
        wallet: REFERENCE_AGENT_WALLET,
        direction: 'usdcToNo',
        usdcAmount: 100_000_000n,
        usdcDelta: -100_000_000n,
        yesDelta: 0n,
        noDelta: 150_000_000n,
        fee: 0n,
        slot: BigInt(k + 1),
        blockTime: at(s),
        botMemo: true,
      }
    })
    // Flat from the cap to the final buzzer.
    for (const s of [4500, 5400, 6000, 6590]) prices.push([s, prices.at(-1)?.[1] as number])
    await db
      .insert(schema.pricePoints)
      .values(prices.map(([s, price]) => ({ market: MARKET, ts: at(s), price })))
    await insertTrades(db, trades)
    night = NightSchema.parse(
      await (await createApp(env.deps).request('/api/v1/nights/2026-11-29')).json(),
    )
  }, 120_000)
  afterAll(async () => {
    await env.h.close()
  })

  it('reads it under the pace era, capped by budget at its last swap', () => {
    expect(era).toBe(AGENT_CAP_ERAS.at(-1))
    const g = night.games[0] as NightGame
    expect(g.agent).toMatchObject({ cappedAt: TIP + 4000, capKind: 'budget' })
  })

  it('marks the rest frame, the low, as stood still: it falls after the cap', () => {
    const g = night.games[0] as NightGame
    const { low, cap, firstLead, final, open } = g.moments
    expect(low?.ts).toBeGreaterThanOrEqual(g.agent.cappedAt as number)
    expect(low).toMatchObject({
      prob: expect.closeTo(0.3, 9),
      period: 3,
      clockSecs: 300,
      winnerScore: 60,
      loserScore: 70,
      stoodStill: true,
    })
    expect(cap).toMatchObject({ ts: TIP + 4000, prob: low?.prob, stoodStill: true })
    // NYK's first lead after the low, still at the price the cap left.
    expect(firstLead).toMatchObject({
      period: 4,
      clockSecs: 300,
      winnerScore: 95,
      loserScore: 92,
      prob: low?.prob,
      stoodStill: true,
    })
    expect(final).toMatchObject({ stoodStill: true, winnerScore: 104, loserScore: 100 })
    expect(open?.stoodStill).toBe(false)
  })
})

describe('nightMoments: pinned rules (pure)', () => {
  const live = [
    { ts: 100, period: 1, clockSecs: 720, winnerScore: 0, loserScore: 0 },
    { ts: 200, period: 2, clockSecs: 300, winnerScore: 20, loserScore: 30 },
    { ts: 300, period: 3, clockSecs: 300, winnerScore: 50, loserScore: 48 },
    { ts: 400, period: 4, clockSecs: 100, winnerScore: 70, loserScore: 68 },
  ]
  const base: MomentInput = {
    price: [
      [0, 0.5],
      [210, 0.3],
      [310, 0.35],
      [320, 0.45],
      [410, 0.6],
    ],
    live,
    opened: 0.5,
    final: { ts: 500, period: 4, clockSecs: null, winnerScore: 80, loserScore: 75 },
    closed: 0.6,
    cappedAt: 410,
    otherTrades: [],
  }

  it('with cappedAt null: no cap frame and nothing stood still', () => {
    const m = nightMoments({ ...base, cappedAt: null })
    expect(m.cap).toBeNull()
    expect(Object.values(m).some((x) => x?.stoodStill)).toBe(false)
    expect(m.low).toMatchObject({ ts: 210, prob: 0.3, winnerScore: 20, loserScore: 30 })
    // The first lead's price is the one its score stood at: 45%, not the 35% of its first read.
    expect(m.firstLead).toMatchObject({ ts: 300, prob: 0.45, winnerScore: 50, loserScore: 48 })
  })

  it('a swap by another wallet after the cap ends the stand-still', () => {
    const m = nightMoments({ ...base, otherTrades: [450] })
    expect(m.cap).toMatchObject({ ts: 410, prob: 0.6, stoodStill: true })
    expect(m.final?.stoodStill).toBe(false)
  })

  it('drops the low when it is not half a point under the open, and the first lead with it', () => {
    const m = nightMoments({
      ...base,
      cappedAt: null,
      price: [
        [0, 0.5],
        [210, 0.5 - MOVED_MIN / 2],
        [410, 0.6],
      ],
    })
    expect(m.low).toBeNull()
    expect(m.firstLead).toBeNull()
    expect(
      Object.entries(m)
        .filter(([, x]) => x)
        .map(([k]) => k),
    ).toEqual(['open', 'final'])
  })

  it('has no first lead when the winner led at the low', () => {
    const m = nightMoments({
      ...base,
      cappedAt: null,
      live: live.map((s) => ({ ...s, loserScore: 0 })),
    })
    expect(m.low).not.toBeNull()
    expect(m.firstLead).toBeNull()
  })

  it('has no open frame without a price, and no final frame without a Final read', () => {
    const m = nightMoments({ ...base, price: [], final: null, cappedAt: null })
    expect(m).toEqual({ open: null, low: null, firstLead: null, cap: null, final: null })
  })
})

describe('agentCap: the caps of the game era, never a flat price', () => {
  const MKT = 'TheWinnerMarket'
  const PACE_TIP = utc('2026-11-29T00:00:00Z')
  let seq = 0
  const swap = (secs: number, raw: bigint, over: Partial<TradeRow> = {}): TradeRow => ({
    sig: `cap${seq++}`,
    ixIndex: 0,
    market: MKT,
    wallet: REFERENCE_AGENT_WALLET,
    direction: 'usdcToYes',
    usdcAmount: raw,
    usdcDelta: -raw,
    yesDelta: raw,
    noDelta: 0n,
    fee: 0n,
    slot: 1n,
    blockTime: new Date(secs * 1000),
    botMemo: true,
    agentName: null,
    ...over,
  })
  const run = (n: number, raw: bigint) =>
    Array.from({ length: n }, (_, k) => swap(PACE_TIP + k, raw))

  it('grows both caps by a tenth per overtime in the pace era: 60 swaps is a cap in Q4, not in OT', () => {
    const era = agentCapEra(PACE_TIP)
    if (!era) throw new Error('no era')
    const q4 = agentCaps(era, 4)
    const ot = agentCaps(era, 5)
    expect(ot.swaps).toBe(q4.swaps + Math.floor(q4.swaps * era.otExtra))
    expect(ot.usdcRaw).toBe(era.maxPerGameRaw + era.maxPerGameRaw / 10n)
    const rows = run(q4.swaps, 1_000_000n)
    const ctx = { market: MKT, tipoff: PACE_TIP, period: 4 }
    expect(agentCap(rows, ctx)).toEqual({ cappedAt: PACE_TIP + q4.swaps - 1, capKind: 'swaps' })
    expect(agentCap(rows, { ...ctx, period: 5 })).toEqual({ cappedAt: null, capKind: null })
    expect(agentCap(run(ot.swaps, 1_000_000n), { ...ctx, period: 5 }).capKind).toBe('swaps')
  })

  it('the same 40 swaps cap an ET 11-27 game and not an ET 11-28 one', () => {
    const rows = run(40, 1_000_000n)
    expect(
      agentCap(rows, { market: MKT, tipoff: utc('2026-11-28T03:00:00Z'), period: 4 }).capKind,
    ).toBe('swaps')
    expect(
      agentCap(rows, { market: MKT, tipoff: utc('2026-11-28T22:00:00Z'), period: 4 }).capKind,
    ).toBeNull()
  })

  it('counts budget as used only under the minimum swap left, and only buys on this market', () => {
    const era = agentCapEra(PACE_TIP)
    if (!era) throw new Error('no era')
    const ctx = { market: MKT, tipoff: PACE_TIP, period: 4 }
    const short = era.maxPerGameRaw - era.minSwapRaw
    expect(agentCap([swap(PACE_TIP, short)], ctx).capKind).toBeNull()
    expect(agentCap([swap(PACE_TIP, short + 1n)], ctx).capKind).toBe('budget')
    // A sell, another market or another wallet never counts against the budget.
    expect(
      agentCap([swap(PACE_TIP, era.maxPerGameRaw, { direction: 'yesToUsdc' })], ctx).capKind,
    ).toBeNull()
    expect(
      agentCap([swap(PACE_TIP, era.maxPerGameRaw, { market: 'Other' })], ctx).capKind,
    ).toBeNull()
    expect(
      agentCap([swap(PACE_TIP, era.maxPerGameRaw, { wallet: 'SomeFan' })], ctx).capKind,
    ).toBeNull()
  })

  it('has no cap before the agent existed, nor without a context', () => {
    const rows = run(40, 50_000_000n)
    expect(agentCap(rows, { market: MKT, tipoff: utc('2026-11-20T00:00:00Z'), period: 4 })).toEqual(
      {
        cappedAt: null,
        capKind: null,
      },
    )
    expect(agentCap(rows, undefined)).toEqual({ cappedAt: null, capKind: null })
  })
})

describe('haltTimeReader: once per market, failure-tolerant', () => {
  const SIG =
    '4QRnkJmxywDdaLogRVMq5FEVdXxfHyoVzXD5usVfteuVgiHdVi6V6NAbFLvnSthGFuPyy5oi2kKCvQxBD91Cpzge'
  const status = (slot: number, confirmationStatus: 'finalized' | 'confirmed' = 'finalized') => ({
    slot,
    confirmations: null,
    err: null,
    confirmationStatus,
  })

  it('keeps a finalized block time and never asks again', async () => {
    const chain = new FakeChain()
    chain.statuses.set(SIG, status(7))
    chain.blockTimes.set(7, 1_795_836_280)
    const read = haltTimeReader({ connection: chain.asConnection() })
    expect((await read([SIG])).get(SIG)).toBe(1_795_836_280)
    expect((await read([SIG, SIG])).get(SIG)).toBe(1_795_836_280)
    expect([chain.statusCalls, chain.blockTimeCalls]).toEqual([1, 1])
  })

  it('answers unknown on a failure, a missing status or a status not finalized, and waits before asking again', async () => {
    const chain = new FakeChain()
    chain.statusesFail = true
    const read = haltTimeReader({ connection: chain.asConnection() })
    expect((await read([SIG])).has(SIG)).toBe(false)
    expect((await read([SIG])).has(SIG)).toBe(false)
    expect(chain.statusCalls).toBe(1)
    expect(HALT_TIME_RETRY_MS).toBeGreaterThan(0)

    const pending = new FakeChain()
    pending.statuses.set(SIG, status(8, 'confirmed'))
    pending.blockTimes.set(8, 1)
    expect((await haltTimeReader({ connection: pending.asConnection() })([SIG])).size).toBe(0)
    expect(pending.blockTimeCalls).toBe(0)

    const none = new FakeChain()
    none.statuses.set(SIG, status(9))
    expect((await haltTimeReader({ connection: none.asConnection() })([SIG])).size).toBe(0)
  })
})
