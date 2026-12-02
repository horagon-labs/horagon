import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  calibrationRows,
  type DbHandle,
  insertPricePoint,
  insertTrades,
  latestChainEvents,
  proofCounts,
  swapsByWallet,
  upsertMarket,
  upsertScheduledGames,
  walletBlockTimes,
} from '../src'
import { createTestDb } from '../src/testing'

let h: DbHandle
beforeAll(async () => {
  h = await createTestDb()
})
beforeEach(async () => {
  await h.db.execute(
    sql`truncate table trades, price_points, redeems_claims, markets, game_snapshots, resolution_drafts, evidence, games cascade`,
  )
})
afterAll(async () => {
  await h.close()
})

const T0 = Date.parse('2026-11-28T00:00:00Z')
const at = (secs: number) => new Date(T0 + secs * 1000)
const unix = (secs: number) => Math.floor(T0 / 1000) + secs

async function game(id: string, league: string, gameDate: string, status = 'final') {
  await upsertScheduledGames(h.db, [
    {
      id,
      league,
      externalId: id,
      gameDate,
      home: 'BOS',
      away: 'ATL',
      scheduledTipoff: new Date(`${gameDate}T23:30:00Z`),
      status,
      p0: 0.6,
    },
  ])
}

async function market(
  pubkey: string,
  gameId: string,
  o: Partial<Parameters<typeof upsertMarket>[1]> = {},
) {
  await upsertMarket(h.db, {
    pubkey,
    gameId,
    kind: 0,
    marketId: `${pubkey}-id`,
    gameMarketPda: `${pubkey}-gm`,
    yesMint: `${pubkey}-y`,
    noMint: `${pubkey}-n`,
    initialPriceBps: 6000,
    endTs: at(10_800),
    seedAmount: 300_000_000n,
    status: 'open',
    createSig: `${pubkey}-create`,
    ...o,
  })
}

let n = 0
const trade = (
  market: string,
  wallet: string,
  secs: number,
  o: {
    direction?: string
    usdc?: bigint
    botMemo?: boolean | null
    agentName?: string | null
    sig?: string
  } = {},
) => ({
  sig: o.sig ?? `sig${String(n++).padStart(4, '0')}`,
  ixIndex: 2,
  market,
  wallet,
  direction: o.direction ?? 'usdcToYes',
  usdcAmount: o.usdc ?? 5_000_000n,
  usdcDelta: -(o.usdc ?? 5_000_000n),
  yesDelta: 1n,
  noDelta: 0n,
  fee: 0n,
  slot: BigInt(secs + 1000),
  blockTime: at(secs),
  botMemo: o.botMemo === undefined ? false : o.botMemo,
  agentName: o.agentName ?? null,
})

describe('proofCounts', () => {
  it('counts NBA markets and their transactions, never Practice', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await game('nba-2', 'NBA', '2026-11-27')
    await game('nba-3', 'NBA', '2026-11-28')
    await game('nba-4', 'NBA', '2026-11-29')
    await game('p-1', 'PRACTICE', '2026-11-28')
    await market('M1', 'nba-1', {
      haltSig: 'h1',
      proposeSig: 'p1',
      finalizeSig: 'f1',
      status: 'finalized',
    })
    await market('M1h', 'nba-1', { kind: 1, haltSig: 'h1h' })
    await market('M2', 'nba-2', {
      haltSig: 'h2',
      proposeSig: 'p2',
      finalizeSig: 'f2',
      recycleSig: 'r2',
      status: 'recycled',
    })
    await market('M3', 'nba-3', { haltSig: 'h3', proposeSig: 'p3', status: 'proposed' })
    // A reserved market whose create never landed: no create_sig, not counted.
    await market('M4', 'nba-4', { createSig: null })
    await market('P1', 'p-1', { haltSig: 'ph', proposeSig: 'pp', finalizeSig: 'pf' })
    expect(await proofCounts(h.db)).toEqual({
      created: 3,
      final: 2,
      creates: 4,
      halts: 4,
      proposals: 3,
      finals: 2,
      recycles: 1,
      nights: 2,
      firstNight: '2026-11-27',
      lastFinalNight: '2026-11-27',
    })
  })

  it('answers zeros on an empty database', async () => {
    expect(await proofCounts(h.db)).toMatchObject({
      created: 0,
      final: 0,
      nights: 0,
      firstNight: null,
      lastFinalNight: null,
    })
  })
})

describe('swapsByWallet', () => {
  it('groups swaps per wallet over NBA markets, the memo and name over every market', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await game('nba-2', 'NBA', '2026-11-28')
    await game('p-1', 'PRACTICE', '2026-11-28')
    await market('M1', 'nba-1')
    await market('M2', 'nba-2')
    await market('P1', 'p-1')
    await insertTrades(h.db, [
      trade('M1', 'FAN', 10, { usdc: 2_500_000n }),
      trade('M2', 'FAN', 20, { usdc: 1_000_000n }),
      // One transaction with two swap instructions counts once, its volume twice.
      { ...trade('M1', 'AG', 30, { sig: 'two', botMemo: true, agentName: 'old' }), ixIndex: 2 },
      { ...trade('M1', 'AG', 30, { sig: 'two', botMemo: true, agentName: 'old' }), ixIndex: 3 },
      trade('M2', 'AG', 40, { botMemo: true, agentName: 'new' }),
      // Practice only: absent; its memo still marks the wallet for rule (a) elsewhere.
      trade('P1', 'PRAC', 50, { botMemo: true }),
      trade('P1', 'MIX', 60, { botMemo: true, agentName: 'prac-name' }),
      trade('M1', 'MIX', 70, { botMemo: null }),
    ])
    const rows = await swapsByWallet(h.db)
    expect(rows.map((r) => r.wallet)).toEqual(['AG', 'FAN', 'MIX'])
    const byWallet = new Map(rows.map((r) => [r.wallet, r]))
    expect(byWallet.get('FAN')).toEqual({
      wallet: 'FAN',
      swaps: 2,
      volume: 3_500_000n,
      botMemo: false,
      agentName: null,
      first: unix(10),
      last: unix(20),
      games: 2,
    })
    expect(byWallet.get('AG')).toMatchObject({
      swaps: 2,
      volume: 15_000_000n,
      botMemo: true,
      agentName: 'new',
      games: 2,
    })
    expect(byWallet.get('MIX')).toMatchObject({
      swaps: 1,
      volume: 5_000_000n,
      botMemo: true,
      agentName: 'prac-name',
      first: unix(70),
    })
  })
})

describe('walletBlockTimes', () => {
  it('lists the NBA block times of the wallets asked, oldest first', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await game('p-1', 'PRACTICE', '2026-11-28')
    await market('M1', 'nba-1')
    await market('P1', 'p-1')
    await insertTrades(h.db, [
      trade('M1', 'A', 30),
      trade('M1', 'A', 10),
      trade('P1', 'A', 20),
      trade('M1', 'B', 5),
    ])
    const times = await walletBlockTimes(h.db, ['A', 'C'])
    expect([...times.entries()]).toEqual([['A', [unix(10), unix(30)]]])
    expect((await walletBlockTimes(h.db, [])).size).toBe(0)
  })
})

describe('latestChainEvents', () => {
  it('merges swaps, proposals and finals of NBA winner markets, newest first', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await game('p-1', 'PRACTICE', '2026-11-28')
    await market('M1', 'nba-1', {
      proposeSig: 'prop1',
      proposedAt: at(500),
      finalizeSig: 'fin1',
      finalizedAt: at(900),
      outcome: 'yes',
      status: 'finalized',
    })
    await market('M1h', 'nba-1', { kind: 1 })
    await market('P1', 'p-1', { proposeSig: 'pp', proposedAt: at(950) })
    await insertTrades(h.db, [
      trade('M1', 'FAN', 100, { sig: 's100', direction: 'usdcToNo', usdc: 7_000_000n }),
      { ...trade('M1', 'AG', 200, { sig: 's200', agentName: 'fleet-steady' }), ixIndex: 2 },
      { ...trade('M1', 'AG', 200, { sig: 's200', agentName: 'fleet-steady' }), ixIndex: 3 },
      trade('M1h', 'FAN', 300, { sig: 's300' }),
      trade('P1', 'FAN', 400, { sig: 's400' }),
    ])
    const events = await latestChainEvents(h.db, 10)
    expect(events.map((e) => `${e.kind}:${e.sig}`)).toEqual([
      'finalize:fin1',
      'propose:prop1',
      'swap:s200',
      'swap:s100',
    ])
    expect(events[0]).toEqual({
      kind: 'finalize',
      sig: 'fin1',
      ts: unix(900),
      gameId: 'nba-1',
      home: 'BOS',
      away: 'ATL',
      outcome: 'yes',
    })
    expect(events[3]).toEqual({
      kind: 'swap',
      sig: 's100',
      ts: unix(100),
      gameId: 'nba-1',
      home: 'BOS',
      away: 'ATL',
      wallet: 'FAN',
      direction: 'usdcToNo',
      usdc: 7_000_000n,
      agentName: null,
    })
    expect((await latestChainEvents(h.db, 2)).map((e) => e.sig)).toEqual(['fin1', 'prop1'])
    expect(await latestChainEvents(h.db, 0)).toEqual([])
  })

  it('keeps the newest results in the list when newer swaps would push them off', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await market('M1', 'nba-1', {
      proposeSig: 'prop1',
      proposedAt: at(50),
      finalizeSig: 'fin1',
      finalizedAt: at(60),
      outcome: 'no',
      status: 'finalized',
    })
    await insertTrades(
      h.db,
      [100, 200, 300, 400].map((s) => trade('M1', 'AG', s, { sig: `s${s}` })),
    )
    const sigs = async (keep?: number) => (await latestChainEvents(h.db, 3, keep)).map((e) => e.sig)
    expect(await sigs()).toEqual(['s400', 's300', 's200'])
    expect(await sigs(1)).toEqual(['s400', 's300', 'fin1'])
    expect(await sigs(2)).toEqual(['s400', 'fin1', 'prop1'])
  })

  it('names no winner for a game that was not played (a postponed game resolves no)', async () => {
    await game('nba-1', 'NBA', '2026-11-27', 'postponed')
    await game('nba-2', 'NBA', '2026-11-27', 'scheduled')
    for (const [m, g] of [
      ['M1', 'nba-1'],
      ['M2', 'nba-2'],
    ] as const) {
      await market(m, g, {
        proposeSig: `prop-${m}`,
        proposedAt: at(50),
        finalizeSig: `fin-${m}`,
        finalizedAt: at(60),
        outcome: 'no',
        status: 'finalized',
      })
    }
    const events = await latestChainEvents(h.db, 10)
    expect(events).toHaveLength(4)
    for (const e of events) expect(e).toMatchObject({ outcome: null })
  })
})

describe('calibrationRows', () => {
  async function settled(pubkey: string, gameId: string, outcome: string | null) {
    await market(pubkey, gameId, {
      finalizeSig: outcome ? `${pubkey}-fin` : null,
      outcome,
      status: outcome ? 'finalized' : 'proposed',
    })
  }

  it('reads the price around each swap of the wallets asked, on final NBA winner markets', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await game('nba-2', 'NBA', '2026-11-27')
    await game('p-1', 'PRACTICE', '2026-11-28')
    await settled('M1', 'nba-1', 'yes')
    await settled('M2', 'nba-2', null)
    await settled('P1', 'p-1', 'no')
    for (const [s, p] of [
      [92, 0.4],
      [100, 0.41],
      [108, 0.43],
      [190, 0.43],
      [205, 0.41],
      [290, 0.5],
      [340, 0.52],
      [400, 0.55],
    ] as const) {
      await insertPricePoint(h.db, { market: 'M1', ts: at(s), price: p })
    }
    await insertPricePoint(h.db, { market: 'M2', ts: at(95), price: 0.5 })
    await insertPricePoint(h.db, { market: 'P1', ts: at(95), price: 0.5 })
    await insertTrades(h.db, [
      // Clean: 0.4 at 92 (the point at 100, the swap's own second, may already hold it) and 0.43
      // at 108.
      trade('M1', 'AG', 100, { sig: 'clean' }),
      // Overlapped: a fan's swap at 200 falls between 190 and 205.
      trade('M1', 'AG', 198, { sig: 'overlap' }),
      trade('M1', 'FAN', 200, { sig: 'fan' }),
      // The point before is 35 s old (290): too far, so `before` is null; 340 is within 30 s.
      trade('M1', 'AG', 325, { sig: 'far' }),
      // Not final, Practice, and another wallet: absent.
      trade('M2', 'AG', 100, { sig: 'open' }),
      trade('P1', 'AG', 100, { sig: 'prac' }),
    ])
    const rows = await calibrationRows(h.db, ['AG'])
    expect(rows).toEqual([
      {
        wallet: 'AG',
        sig: 'clean',
        market: 'M1',
        ts: unix(100),
        y: 1,
        before: 0.4,
        after: 0.43,
        overlapped: false,
      },
      {
        wallet: 'AG',
        sig: 'overlap',
        market: 'M1',
        ts: unix(198),
        y: 1,
        before: 0.43,
        after: 0.41,
        overlapped: true,
      },
      {
        wallet: 'AG',
        sig: 'far',
        market: 'M1',
        ts: unix(325),
        y: 1,
        before: null,
        after: 0.52,
        overlapped: false,
      },
    ])
    expect(await calibrationRows(h.db, [])).toEqual([])
  })

  it('never takes a point within the margin of the swap as its before; overlap reaches past after', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await settled('M1', 'nba-1', 'yes')
    for (const [s, p] of [
      [80, 0.4],
      [97, 0.45],
      [100, 0.46],
      [110, 0.5],
    ] as const) {
      await insertPricePoint(h.db, { market: 'M1', ts: at(s), price: p })
    }
    await insertTrades(h.db, [
      trade('M1', 'AG', 100, { sig: 'mine' }),
      // A fan 3 s after the after point: that point may already hold it.
      trade('M1', 'FAN', 113, { sig: 'fan' }),
    ])
    expect(await calibrationRows(h.db, ['AG'])).toEqual([
      {
        wallet: 'AG',
        sig: 'mine',
        market: 'M1',
        ts: unix(100),
        y: 1,
        before: 0.4,
        after: 0.5,
        overlapped: true,
      },
    ])
  })

  it('scores no swap on a game that was not played', async () => {
    await game('nba-1', 'NBA', '2026-11-27', 'postponed')
    await game('nba-2', 'NBA', '2026-11-27', 'scheduled')
    await settled('M1', 'nba-1', 'no')
    await settled('M2', 'nba-2', 'no')
    for (const m of ['M1', 'M2']) {
      await insertPricePoint(h.db, { market: m, ts: at(80), price: 0.5 })
      await insertPricePoint(h.db, { market: m, ts: at(110), price: 0.55 })
    }
    await insertTrades(h.db, [
      trade('M1', 'AG', 100, { sig: 'pp' }),
      trade('M2', 'AG', 100, { sig: 'unplayed' }),
    ])
    expect(await calibrationRows(h.db, ['AG'])).toEqual([])
  })

  it('leaves a side null when no price point is within 30 s', async () => {
    await game('nba-1', 'NBA', '2026-11-27')
    await settled('M1', 'nba-1', 'no')
    await insertPricePoint(h.db, { market: 'M1', ts: at(0), price: 0.6 })
    await insertPricePoint(h.db, { market: 'M1', ts: at(100), price: 0.55 })
    await insertTrades(h.db, [trade('M1', 'AG', 50, { sig: 'gap' })])
    expect(await calibrationRows(h.db, ['AG'])).toEqual([
      {
        wallet: 'AG',
        sig: 'gap',
        market: 'M1',
        ts: unix(50),
        y: 0,
        before: null,
        after: null,
        overlapped: false,
      },
    ])
  })
})
