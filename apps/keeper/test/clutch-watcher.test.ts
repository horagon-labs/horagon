import {
  type ClutchRow,
  type DbHandle,
  getClutch,
  reserveClutch,
  updateClutch,
  upsertMarket,
  upsertScheduledGames,
} from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { marketIdFor } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MarketView } from '../src/clutch/chain'
import type { PushQueue } from '../src/clutch/push'
import { ClutchRunner } from '../src/clutch/runner'
import { ClutchService } from '../src/clutch/service'
import { type WatchContext, watchStep } from '../src/clutch/watcher'
import { ProgramFailure } from '../src/executor'
import type { GameState } from '../src/planner'
import { END, ID, STATUS, seedGame, seedMarket } from './chain-fixtures'
import { ClutchChain, clutchDeps, MUSDC, program, RESERVE_SHARES } from './clutch-chain'

const view = (over: Partial<MarketView> = {}): MarketView => ({
  marketId: 1n,
  market: Keypair.generate().publicKey,
  reserve: { kind: 'present', shares: 500n, slot: 150 },
  authorityShares: 10n,
  pool: null,
  ...over,
})

const ctx = (over: Partial<WatchContext> = {}): WatchContext => ({
  view: view(),
  gameId: ID,
  gmStatus: 'open',
  endTs: END,
  chainTime: END - 600,
  feed: { status: 'live', period: 4, clockSecs: 100, homeScore: 99, awayScore: 101 },
  haltedNow: false,
  inFlight: false,
  attempts: 'unknown',
  deadBefore: false,
  ...over,
})

const row = (over: Partial<ClutchRow> = {}): ClutchRow =>
  ({
    market: 'm',
    gameId: ID,
    state: 'active',
    shares: '500',
    lpSeenSlot: 120n,
    attemptSigs: ['a1'],
    depositedAt: new Date(),
    withdrawRefused: false,
    ...over,
  }) as ClutchRow

const ID2 = 'nba-401910008'

const absent = (slot: number) => view({ reserve: { kind: 'absent', slot } })

describe('watchStep', () => {
  const cases: Array<[string, ClutchRow, WatchContext, string]> = [
    ['W1: pending, shares on chain', row({ state: 'pending' }), ctx(), 'activate'],
    [
      'W1: pending, an attempt confirmed',
      row({ state: 'pending' }),
      ctx({ view: absent(150), attempts: 'confirmed' }),
      'activate',
    ],
    [
      'W1b: pending, no attempt signature',
      row({ state: 'pending', attemptSigs: [] }),
      ctx({ view: absent(150) }),
      'fail',
    ],
    [
      'W1b: one clean dead read',
      row({ state: 'pending' }),
      ctx({ view: absent(150), attempts: 'dead' }),
      'wait',
    ],
    [
      'W1b: two clean dead reads',
      row({ state: 'pending' }),
      ctx({ view: absent(150), attempts: 'dead', deadBefore: true }),
      'fail',
    ],
    [
      'W1b: never by time alone',
      row({ state: 'pending' }),
      ctx({ view: absent(150), chainTime: END + 3_600 }),
      'wait',
    ],
    ['W2: halted elsewhere', row(), ctx({ gmStatus: 'halted' }), 'withdraw'],
    ['W2: halted this tick', row(), ctx({ haltedNow: true }), 'withdraw'],
    [
      'W2: Authority absent, GameMarket still open',
      row(),
      ctx({ view: view({ authorityShares: null }) }),
      'withdraw',
    ],
    ['W2: at end_ts', row(), ctx({ chainTime: END }), 'withdraw'],
    [
      'W2: a failed row with shares',
      row({ state: 'failed' }),
      ctx({ gmStatus: 'halted' }),
      'withdraw',
    ],
    [
      'W2: a skipped row with shares',
      row({ state: 'skipped' }),
      ctx({ chainTime: END }),
      'withdraw',
    ],
    [
      'W2: a withdrawn row with shares',
      row({ state: 'withdrawn' }),
      ctx({ gmStatus: 'halted' }),
      'withdraw',
    ],
    [
      'W2: refused after end_ts is not retried',
      row({ state: 'withdrawn', withdrawRefused: true }),
      ctx({ chainTime: END + 5 }),
      'collect',
    ],
    [
      'W5: the horn',
      row(),
      ctx({ feed: { status: 'live', period: 4, clockSecs: 0, homeScore: 103, awayScore: 101 } }),
      'withdraw',
    ],
    [
      'W5: not on a tie',
      row(),
      ctx({ feed: { status: 'live', period: 4, clockSecs: 0, homeScore: 101, awayScore: 101 } }),
      'none',
    ],
    ['W3: confirmed absence', row(), ctx({ view: absent(120) }), 'withdrawn-seen'],
    ['W3: unconfirmed absence', row(), ctx({ view: absent(119) }), 'wait'],
    ['W4: doing its job', row(), ctx(), 'none'],
    [
      'W6: failed, gone, after end_ts',
      row({ state: 'failed', lpSeenSlot: null }),
      ctx({ view: absent(150), chainTime: END }),
      'settle',
    ],
    [
      'W6: skipped before end_ts',
      row({ state: 'skipped', lpSeenSlot: null }),
      ctx({ view: absent(150) }),
      'none',
    ],
    [
      'W6: withdrawn, gone: collect',
      row({ state: 'withdrawn' }),
      ctx({ view: absent(150) }),
      'collect',
    ],
    ['any: a job in flight', row(), ctx({ inFlight: true, gmStatus: 'halted' }), 'wait'],
  ]
  for (const [name, r, c, kind] of cases) {
    it(name, () => {
      expect(watchStep(r, c).kind).toBe(kind)
    })
  }

  it('calls a withdraw of a row never seen active "late", else "watcher"', () => {
    expect(watchStep(row({ depositedAt: null }), ctx({ gmStatus: 'halted' }))).toEqual({
      kind: 'withdraw',
      path: 'late',
      halted: true,
    })
    expect(watchStep(row(), ctx({ chainTime: END }))).toEqual({
      kind: 'withdraw',
      path: 'watcher',
      halted: false,
    })
  })
})

describe('ClutchService.watch', () => {
  let h: DbHandle
  let chain: ClutchChain
  let service: ClutchService
  let market: string
  let states: GameState[]
  let paged: Array<[string, string]>

  beforeEach(async () => {
    h = await createTestDb()
    await seedGame(h.db)
    const marketId = await seedMarket(h.db, 'open')
    chain = new ClutchChain(marketId)
    const deps = clutchDeps(chain, h.db)
    paged = deps.paged
    market = program.addresses(marketId).market.toBase58()
    service = new ClutchService({
      ...deps,
      mode: 'off',
      runner: new ClutchRunner(pino({ level: 'silent' })),
      push: { enqueue: () => {}, idle: async () => {} } as unknown as PushQueue,
    })
    await reserveClutch(h.db, {
      market,
      gameId: ID,
      state: 'pending',
      lpWallet: chain.attestor.publicKey.toBase58(),
      period: 4,
      clockSecs: 192,
      homeScore: 99,
      awayScore: 101,
      amount: 1_000n * MUSDC,
    })
    // No tick states: the watcher reads the market itself (rows of games the tick does not list).
    states = []
  })
  afterEach(async () => {
    await service.runner.idle()
    await h.close()
  })

  it('W1: makes a pending row active from the shares on chain', async () => {
    chain.setReserve(RESERVE_SHARES)
    await service.watch(states, new Set())
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'active',
      shares: RESERVE_SHARES.toString(),
    })
  })

  it('W1b: fails a pending row only after two clean reads 2 s apart, past its last valid height', async () => {
    await updateClutch(h.db, market, { attemptSigs: ['gone1'], lastValidHeight: 900n })
    await service.watch(states, new Set(), 1_000_000)
    expect((await getClutch(h.db, market))?.state).toBe('pending')
    await service.watch(states, new Set(), 1_001_000)
    expect((await getClutch(h.db, market))?.state).toBe('pending')
    await service.watch(states, new Set(), 1_002_500)
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'failed',
      error: 'deposit never landed',
    })
  })

  it('W1b: keeps a pending row whose height is still valid', async () => {
    await updateClutch(h.db, market, { attemptSigs: ['gone1'], lastValidHeight: 5_000n })
    await service.watch(states, new Set(), 1_000_000)
    await service.watch(states, new Set(), 1_010_000)
    expect((await getClutch(h.db, market))?.state).toBe('pending')
  })

  it('W2 runs whatever the mode, and pages once the reserve is out of a halted market', async () => {
    chain.setReserve(RESERVE_SHARES)
    chain.setGm(STATUS.halted)
    chain.setAuthority(null)
    await service.watch(states, new Set())
    await service.runner.idle()
    expect(chain.labels).toEqual([`clutch-withdraw ${ID}`])
    expect((await getClutch(h.db, market))?.state).toBe('withdrawn')
    expect(paged.map(([k]) => k)).toContain(`clutch-withdrawn-late:${ID}`)
  })

  it('W3: an active row whose reserve is gone at a confirmed slot becomes withdrawn', async () => {
    await updateClutch(h.db, market, {
      state: 'active',
      shares: '5',
      lpSeenSlot: BigInt(chain.slot),
      depositedAt: new Date(),
    })
    await service.watch(states, new Set())
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawPath: 'watcher',
    })
  })

  it('W6: settles a skipped row after end_ts', async () => {
    await updateClutch(h.db, market, { state: 'skipped', skipReason: 'balance' })
    chain.clock = END + 10
    await service.watch(states, new Set())
    expect((await getClutch(h.db, market))?.settledAt).not.toBeNull()
  })

  it('one row that fails never stops the next row, and the pass still counts as failed', async () => {
    // Row A (pending, first): its signature read fails. Row B (active, second game): its reserve
    // is gone from chain and must still become withdrawn in the same pass.
    await updateClutch(h.db, market, { attemptSigs: ['a1'], lastValidHeight: 900n })
    await upsertScheduledGames(h.db, [
      {
        id: ID2,
        league: 'NBA',
        externalId: '401910008',
        gameDate: '2026-11-18',
        home: 'PHI',
        away: 'TOR',
        scheduledTipoff: new Date(),
        status: 'scheduled',
        p0: 0.5,
      },
    ])
    const id2 = await marketIdFor('NBA', '401910008', 0)
    const a2 = program.addresses(id2)
    await upsertMarket(h.db, {
      pubkey: a2.market.toBase58(),
      gameId: ID2,
      kind: 0,
      marketId: id2.toString(),
      gameMarketPda: a2.gameMarket.toBase58(),
      yesMint: a2.yesMint.toBase58(),
      noMint: a2.noMint.toBase58(),
      initialPriceBps: 5_000,
      endTs: new Date(END * 1000),
      seedAmount: 300_000_000n,
      status: 'open',
    })
    const m2 = a2.market.toBase58()
    await reserveClutch(h.db, {
      market: m2,
      gameId: ID2,
      state: 'pending',
      lpWallet: chain.attestor.publicKey.toBase58(),
      period: 4,
      clockSecs: 100,
      homeScore: 90,
      awayScore: 91,
      amount: 1_000n * MUSDC,
    })
    await updateClutch(h.db, m2, {
      state: 'active',
      shares: '5',
      lpSeenSlot: 1n,
      depositedAt: new Date(),
    })
    const conn = chain.connection as unknown as { getSignatureStatuses: () => Promise<never> }
    conn.getSignatureStatuses = async () => {
      throw new Error('fetch failed')
    }
    for (let i = 0; i < 12; i++) await service.watch(states, new Set())
    expect((await getClutch(h.db, m2))?.state).toBe('withdrawn')
    expect((await getClutch(h.db, market))?.state).toBe('pending')
    expect(paged.map(([k]) => k)).toEqual(['clutch-watch-failing'])
  })

  it('pages clutch-collect-stuck after three failed collects in a row', async () => {
    await updateClutch(h.db, market, {
      state: 'withdrawn',
      withdrawnAt: new Date(),
      withdrawPath: 'watcher',
    })
    chain.setPool(chain.pool, { resolved: true })
    chain.setToken(chain.a.noMint, chain.attestor.publicKey, 10n)
    chain.fail = (spec) => new ProgramFailure(spec.label, 'pm-amm', 6001, 'MarketNotResolved', [])
    for (let i = 0; i < 3; i++) {
      chain.clock += 601
      await service.watch(states, new Set())
      await service.runner.idle()
    }
    expect(chain.labels).toEqual(Array(3).fill(`clutch-collect ${ID}`))
    expect(paged.map(([k]) => k)).toEqual([`clutch-collect-stuck:${ID}`])
    expect((await getClutch(h.db, market))?.state).toBe('withdrawn')
  })

  it('pages clutch-watch-failing after 12 failed passes in a row', async () => {
    chain.readsDown = true
    for (let i = 0; i < 12; i++) await service.watch(states, new Set())
    expect(paged.map(([k]) => k)).toEqual(['clutch-watch-failing'])
  })
})
