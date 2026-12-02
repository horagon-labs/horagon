import {
  type ClutchRow,
  type DbHandle,
  getClutch,
  reserveClutch,
  setFlag,
  updateClutch,
} from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { HORAGON_PROGRAM_ID, lpInstructionName, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  absenceConfirmed,
  bundleDecision,
  haltInstructions,
  type ReserveRead,
} from '../src/clutch/halt-bundle'
import type { PushQueue } from '../src/clutch/push'
import { ClutchRunner } from '../src/clutch/runner'
import { ClutchService } from '../src/clutch/service'
import { ProgramFailure, type SendSpec } from '../src/executor'
import type { Feed, FeedGame } from '../src/feeds/types'
import { DEFAULT_SEEDS, DEFAULT_TIMINGS } from '../src/planner'
import { Keeper } from '../src/tick'
import { account, configBytes, END, ID, S, STATUS, seedGame, seedMarket } from './chain-fixtures'
import { ClutchChain, clutchDeps, program, RESERVE_SHARES } from './clutch-chain'

const lp = Keypair.generate().publicKey
const MARKET_ID = 77n

const row = (over: Partial<ClutchRow> = {}): ClutchRow =>
  ({
    market: 'm',
    gameId: ID,
    state: 'active',
    shares: '500',
    lpSeenSlot: 120n,
    attemptSigs: [],
    withdrawRefused: false,
    ...over,
  }) as ClutchRow

describe('haltInstructions', () => {
  it('puts the reserve withdraw first, then the halt exactly as program.ix.halt builds it', () => {
    const signer = Keypair.generate().publicKey
    const plain = program.ix.halt({ signer, marketId: MARKET_ID }, signer)
    const bundle = haltInstructions({
      program,
      signer,
      payer: signer,
      marketId: MARKET_ID,
      reserve: { lp, shares: 500n },
    })
    expect(bundle).toHaveLength(4)
    expect(lpInstructionName(bundle[0] as never)).toBe('withdraw_liquidity')
    expect(bundle[0]?.programId.equals(PM_AMM_PROGRAM_ID)).toBe(true)
    expect(bundle[0]?.keys[0]).toEqual({ pubkey: lp, isSigner: true, isWritable: true })
    expect(bundle.slice(1)).toEqual(plain)
    expect(bundle[3]?.programId.equals(HORAGON_PROGRAM_ID)).toBe(true)
  })

  it('is exactly program.ix.halt with no reserve', () => {
    const signer = Keypair.generate().publicKey
    expect(
      haltInstructions({ program, signer, payer: signer, marketId: MARKET_ID, reserve: null }),
    ).toEqual(program.ix.halt({ signer, marketId: MARKET_ID }, signer))
  })

  const size = (signers: Keypair[], withAtas: boolean) => {
    const [payer] = signers as [Keypair]
    const ixs = haltInstructions({
      program,
      signer: payer.publicKey,
      payer: payer.publicKey,
      marketId: MARKET_ID,
      reserve: { lp: (signers[1] ?? payer).publicKey, shares: 2n ** 127n },
    })
    const body = withAtas ? ixs : [ixs[0], ...ixs.slice(3)]
    const msg = new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: PublicKey.default.toBase58(),
      instructions: [
        ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 200_000 }),
        ...(body as typeof ixs),
      ],
    }).compileToV0Message()
    const tx = new VersionedTransaction(msg)
    tx.sign(signers)
    return tx.serialize().length
  }
  for (const n of [1, 2]) {
    for (const withAtas of [true, false]) {
      it(`fits in 1,232 bytes with ${n} signer(s), ${withAtas ? 'with' : 'without'} the Authority ATA creates`, () => {
        const signers = Array.from({ length: n }, () => Keypair.generate())
        expect(size(signers, withAtas)).toBeLessThanOrEqual(1_232)
      })
    }
  }
})

describe('absenceConfirmed and bundleDecision', () => {
  const absent = (slot: number): ReserveRead => ({ kind: 'absent', slot })
  it('confirms an absence only at a slot at or past lp_seen_slot', () => {
    expect(absenceConfirmed(absent(119), row())).toBe(false)
    expect(absenceConfirmed(absent(120), row())).toBe(true)
    expect(absenceConfirmed({ kind: 'present', shares: 1n, slot: 200 }, row())).toBe(false)
    expect(absenceConfirmed(absent(1), null)).toBe(true)
  })

  const base = { lp, depositInFlight: false, chainTime: END - 600, endTs: END }
  it('bundles the shares read on chain, with or without a row', () => {
    const read: ReserveRead = { kind: 'present', shares: 9n, slot: 130 }
    expect(bundleDecision({ ...base, read, row: null })).toEqual({ bundle: { lp, shares: 9n } })
    expect(bundleDecision({ ...base, read, row: 'unknown' })).toEqual({
      bundle: { lp, shares: 9n },
    })
  })

  it("bundles an active row's stored shares on an unconfirmed absent read, not on a confirmed one", () => {
    expect(bundleDecision({ ...base, read: absent(110), row: row() })).toEqual({
      bundle: { lp, shares: 500n },
    })
    expect(bundleDecision({ ...base, read: absent(130), row: row() })).toEqual({
      bundle: null,
      why: 'none',
    })
  })

  it('falls back to the stored shares when the read failed, else halts plain and says so', () => {
    expect(bundleDecision({ ...base, read: null, row: row() })).toEqual({
      bundle: { lp, shares: 500n },
    })
    expect(bundleDecision({ ...base, read: null, row: row({ state: 'failed' }) })).toEqual({
      bundle: null,
      why: 'unread',
    })
    expect(bundleDecision({ ...base, read: null, row: null })).toEqual({
      bundle: null,
      why: 'none',
    })
  })

  it('never bundles at or after end_ts', () => {
    const read: ReserveRead = { kind: 'present', shares: 9n, slot: 130 }
    expect(bundleDecision({ ...base, read, row: null, chainTime: END })).toEqual({
      bundle: null,
      why: 'after-end',
    })
  })
})

describe('Keeper halts with the reserve (H1)', () => {
  let h: DbHandle
  let chain: ClutchChain
  let deps: ReturnType<typeof clutchDeps>
  let current: FeedGame
  let keeper: Keeper
  let service: ClutchService
  let market: string
  let marketId: bigint

  beforeEach(async () => {
    h = await createTestDb()
    await seedGame(h.db)
    marketId = await seedMarket(h.db, 'open')
    chain = new ClutchChain(marketId, END - 1_800)
    chain.accounts.set(program.config.toBase58(), account(configBytes(chain.attestor.publicKey)))
    deps = clutchDeps(chain, h.db)
    market = program.addresses(marketId).market.toBase58()
    current = {
      league: 'NBA',
      externalId: '401910007',
      gameDate: '2026-11-18',
      home: 'CLE',
      away: 'MEM',
      tipoff: new Date(S * 1000),
      status: 'live',
      period: 4,
      clockSecs: 192,
      homeScore: 99,
      awayScore: 101,
      periods: [],
      cup: false,
    }
    const feed: Feed = {
      name: 'fake',
      async fetchDay(date) {
        return {
          source: 'espn',
          url: 'https://site.api.espn.com/x',
          fetchedAt: new Date(chain.clock * 1000),
          games: date === current.gameDate ? [current] : [],
        }
      },
    }
    service = new ClutchService({
      ...deps,
      mode: 'off',
      runner: new ClutchRunner(pino({ level: 'silent' })),
      push: { enqueue: () => {}, idle: async () => {} } as unknown as PushQueue,
    })
    keeper = new Keeper({
      db: h.db,
      sender: chain.sender,
      program,
      attestor: chain.attestor,
      feed,
      alerts: deps.alerts,
      log: pino({ level: 'silent' }),
      now: () => chain.clock,
      timings: DEFAULT_TIMINGS,
      seeds: DEFAULT_SEEDS,
      sigma: 13,
      priority: { normal: 10_000, halt: 200_000 },
      feedEverySecs: 0,
      clutch: service,
    })
  })
  afterEach(async () => {
    await service.runner.idle()
    await h.close()
  })

  const final = () => {
    current = { ...current, status: 'final', clockSecs: null, homeScore: 103, awayScore: 101 }
  }
  const activeRow = async () => {
    await reserveClutch(h.db, {
      market,
      gameId: ID,
      state: 'pending',
      lpWallet: chain.attestor.publicKey.toBase58(),
      period: 4,
      clockSecs: 192,
      homeScore: 99,
      awayScore: 101,
      amount: 1_000_000_000n,
    })
    await updateClutch(h.db, market, {
      state: 'active',
      shares: RESERVE_SHARES.toString(),
      lpSeenSlot: BigInt(chain.slot),
      depositSig: 'dep',
      depositedAt: new Date(),
    })
  }
  const halts = () => chain.sent.filter((t) => t.spec.label.startsWith('halt'))
  const firstIx = (spec: SendSpec) => lpInstructionName(spec.instructions[0] as never)

  it('bundles the shares on chain with no DB row, and the reserve leaves with the halt', async () => {
    chain.setReserve(RESERVE_SHARES)
    final()
    await keeper.tick()
    expect(halts()).toHaveLength(1)
    expect(firstIx(halts()[0]?.spec as SendSpec)).toBe('withdraw_liquidity')
    expect(chain.accounts.has(chain.reserveLp.toBase58())).toBe(false)
  })

  it('marks an active row withdrawn with the halt signature (path halt)', async () => {
    chain.setReserve(RESERVE_SHARES)
    await activeRow()
    final()
    await keeper.tick()
    const r = await getClutch(h.db, market)
    expect(r).toMatchObject({
      state: 'withdrawn',
      withdrawPath: 'halt',
      withdrawSig: halts()[0]?.signature,
    })
  })

  it("bundles an active row's stored shares when the read shows nothing yet (unconfirmed)", async () => {
    await activeRow()
    await updateClutch(h.db, market, { lpSeenSlot: BigInt(chain.slot + 50) })
    final()
    await keeper.tick()
    expect(firstIx(halts()[0]?.spec as SendSpec)).toBe('withdraw_liquidity')
  })

  it('halts byte-identically to today with no reserve', async () => {
    final()
    await keeper.tick()
    expect(halts()[0]?.spec.instructions).toEqual(
      program.ix.halt({ signer: chain.attestor.publicKey, marketId }, chain.attestor.publicKey),
    )
  })

  it('takes the split path on a bundle failure: withdraw at once and the plain halt', async () => {
    chain.setReserve(RESERVE_SHARES)
    final()
    let first = true
    chain.fail = (spec) => {
      if (spec.label.startsWith('halt') && first) {
        first = false
        return new ProgramFailure(spec.label, 'runtime', null, 'ComputationalBudgetExceeded', [])
      }
      return undefined
    }
    await keeper.tick()
    await service.runner.idle()
    const labels = chain.labels
    expect(labels.filter((l) => l.startsWith('halt'))).toHaveLength(2)
    expect(labels).toContain(`clutch-withdraw ${ID}`)
    expect(firstIx(chain.sent[1]?.spec as SendSpec)).toBeNull()
    expect(deps.paged.map(([k]) => k)).toContain(`clutch-halt-split:${ID}`)
    expect(chain.accounts.has(chain.reserveLp.toBase58())).toBe(false)
  })

  it('sends no plain halt when the bundle failed on BadStatus (halted elsewhere)', async () => {
    chain.setReserve(RESERVE_SHARES)
    final()
    chain.fail = (spec) =>
      spec.label.startsWith('halt')
        ? new ProgramFailure(spec.label, 'horagon', 6000, 'BadStatus', [])
        : undefined
    await keeper.tick()
    await service.runner.idle()
    expect(chain.labels.filter((l) => l.startsWith('halt'))).toHaveLength(1)
    expect(chain.labels).toContain(`clutch-withdraw ${ID}`)
  })

  it('does not mark withdrawn on an already-done bundle', async () => {
    chain.setReserve(RESERVE_SHARES)
    await activeRow()
    final()
    chain.alreadyDone = true
    await keeper.tick()
    expect((await getClutch(h.db, market))?.state).not.toBe('withdrawn')
  })

  it('watcher: withdraws a reserve from a market halted elsewhere, and pages', async () => {
    chain.setReserve(RESERVE_SHARES)
    await activeRow()
    chain.setGm(STATUS.halted)
    chain.setAuthority(null)
    await keeper.tick()
    await service.runner.idle()
    expect(chain.labels).toEqual([`clutch-withdraw ${ID}`])
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawPath: 'watcher',
    })
    expect(deps.paged.map(([k]) => k)).toContain(`clutch-withdrawn-late:${ID}`)
  })

  it('watcher: withdraws on the first horn frame, not on a tie', async () => {
    chain.setReserve(RESERVE_SHARES)
    await activeRow()
    current = { ...current, clockSecs: 0, homeScore: 101, awayScore: 101 }
    await keeper.tick()
    await service.runner.idle()
    expect(chain.labels).toEqual([])
    current = { ...current, homeScore: 103 }
    await keeper.tick()
    await service.runner.idle()
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawPath: 'horn',
    })
  })

  it('detect: fires once on a close Q4 when on and FLAG_CLUTCH is on, and the deposit runs off the tick', async () => {
    ;(service.d as { mode: string }).mode = 'on'
    await keeper.tick()
    await service.runner.idle()
    expect(chain.labels).toEqual([]) // the flag is off
    await setFlag(h.db, 'FLAG_CLUTCH', true, 'test')
    await keeper.tick()
    await service.runner.idle()
    await keeper.tick()
    await service.runner.idle()
    expect(chain.labels).toEqual([`clutch-deposit ${ID}`])
    expect((await getClutch(h.db, market))?.state).toBe('active')
  })
})
