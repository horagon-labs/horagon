import { type DbHandle, getClutch, listOps } from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { lpInstructionName, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import { ASSOCIATED_TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ClutchTrigger } from '../src/clutch/detector'
import { type DepositJob, depositReserve, withdrawReserve } from '../src/clutch/reserve'
import { DEPOSIT_BODY, NO_DEPOSIT_BODY } from '../src/clutch/text'
import { ProgramFailure, UnresolvedAttempt } from '../src/executor'
import { poolAt } from './agent-fixtures'
import { END, ID, STATUS, seedGame, seedMarket } from './chain-fixtures'
import { ClutchChain, clutchDeps, MUSDC, program, RESERVE_SHARES } from './clutch-chain'

const TRIGGER: ClutchTrigger = {
  period: 4,
  clockSecs: 192,
  homeScore: 99,
  awayScore: 101,
  price: 0.5,
}

let h: DbHandle
let chain: ClutchChain
let deps: ReturnType<typeof clutchDeps>
let job: DepositJob
let market: string

beforeEach(async () => {
  h = await createTestDb()
  await seedGame(h.db)
  const marketId = await seedMarket(h.db, 'open')
  chain = new ClutchChain(marketId)
  deps = clutchDeps(chain, h.db)
  market = program.addresses(marketId).market.toBase58()
  job = {
    gameId: ID,
    away: 'MEM',
    home: 'CLE',
    marketId,
    endTs: END,
    mode: 'on',
    trigger: TRIGGER,
    feedSeenAt: () => chain.clock - 5,
  }
})
afterEach(async () => {
  await h.close()
})

describe('depositReserve', () => {
  it('writes the row before the send and every attempt before its send, then goes active', async () => {
    const seen: string[] = []
    const send = chain.sender.send.bind(chain.sender)
    chain.sender.send = async (spec) =>
      send({
        ...spec,
        onAttempt: async (sig, height) => {
          const before = await getClutch(h.db, market)
          seen.push(`row:${before?.state}`)
          await spec.onAttempt?.(sig, height)
          seen.push(`attempts:${(await getClutch(h.db, market))?.attemptSigs.join(',')}`)
        },
      })
    expect(await depositReserve(deps, job)).toBe('active')
    expect(seen).toEqual(['row:pending', 'attempts:sig1'])
    const row = await getClutch(h.db, market)
    expect(row).toMatchObject({
      state: 'active',
      depositSig: 'sig1',
      shares: RESERVE_SHARES.toString(),
      amount: 1_000n * MUSDC,
      spentUsdc: 1_001n * MUSDC,
      lpWallet: chain.attestor.publicKey.toBase58(),
      period: 4,
      clockSecs: 192,
      lastValidHeight: 1_150n,
    })
    expect(row?.lpSeenSlot).toBe(BigInt(chain.slot))
    expect(row?.depositSlot).toBe(BigInt(chain.slot))
    expect((await listOps(h.db)).filter((o) => o.action === 'clutch-deposit')).toHaveLength(1)
    expect(deps.paged.map(([k]) => k)).toEqual([`clutch:${ID}`])
    expect(deps.pushed).toHaveLength(1)
    expect(deps.pushed[0]?.payload.body).toBe(DEPOSIT_BODY)
    expect(deps.pushed[0]?.teams).toEqual(['MEM', 'CLE'])
  })

  it('sends ATA x3, the guard swap, then the deposit', async () => {
    await depositReserve(deps, job)
    const ixs = chain.sent[0]?.spec.instructions ?? []
    expect(ixs.map((ix) => ix.programId.toBase58())).toEqual([
      ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
      ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
      ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
      PM_AMM_PROGRAM_ID.toBase58(),
      PM_AMM_PROGRAM_ID.toBase58(),
    ])
    expect(lpInstructionName(ixs[3] as never)).toBeNull()
    expect(lpInstructionName(ixs[4] as never)).toBe('deposit_liquidity')
    // The guard buys the side at or under 0.5: YES at 0.45 (direction index 0), 1 mUSDC.
    expect(ixs[3]?.data[8]).toBe(0)
    expect(ixs[3]?.data.readBigUInt64LE(9)).toBe(1n * MUSDC)
  })

  it('measures the depth: the measured pair when the reads are clean', async () => {
    await depositReserve(deps, job)
    const row = await getClutch(h.db, market)
    expect(row?.depthClean).toBe(true)
    expect(row?.impactBeforeBps).toBeGreaterThan(row?.impactAfterBps ?? 0)
    expect(row?.impactAfterSimBps).toBe(row?.impactAfterBps)
    expect(row?.lEffAfter).toBeGreaterThan(row?.lEffBefore ?? 0)
  })

  it('marks the depth not clean when other liquidity moved between the reads', async () => {
    const send = chain.sender.send.bind(chain.sender)
    chain.sender.send = async (spec) => {
      const r = await send(spec)
      chain.totalLp += 1n
      chain.setPool(chain.pool)
      return r
    }
    await depositReserve(deps, job)
    const row = await getClutch(h.db, market)
    expect(row?.depthClean).toBe(false)
    expect(row?.impactAfterSimBps).not.toBeNull()
  })

  it('a second call for the market never sends', async () => {
    await depositReserve(deps, job)
    // The pre-read passes; the row (primary key on the market) stops it before any send.
    expect(await depositReserve(deps, job)).toBe('raced')
    expect(chain.sent).toHaveLength(1)
  })

  const blockedCases: Array<[string, () => void]> = [
    ['the market is not open', () => chain.setGm(STATUS.halted)],
    ['the Authority LpPosition is absent', () => chain.setAuthority(null)],
    [
      'the pool is empty',
      () => {
        chain.totalLp = 0n
        chain.setPool(chain.pool)
      },
    ],
    ['the pool is resolved', () => chain.setPool(chain.pool, { resolved: true })],
    [
      'chain time is inside the end guard',
      () => {
        chain.clock = END - 100
      },
    ],
    [
      'the price is under the band',
      () => chain.setPool(poolAt(0.39, { now: chain.clock, remaining: END - chain.clock })),
    ],
    [
      'the price is over the band',
      () => chain.setPool(poolAt(0.61, { now: chain.clock, remaining: END - chain.clock })),
    ],
  ]
  for (const [name, set] of blockedCases) {
    it(`writes no row and sends nothing when ${name}`, async () => {
      set()
      expect(await depositReserve(deps, job)).toBe('aborted')
      expect(await getClutch(h.db, market)).toBeNull()
      expect(chain.sent).toHaveLength(0)
    })
  }

  it('writes no row when the feed went stale', async () => {
    job.feedSeenAt = () => chain.clock - 31
    expect(await depositReserve(deps, job)).toBe('aborted')
    expect(await getClutch(h.db, market)).toBeNull()
  })

  it('writes no row when the pre-read fails', async () => {
    chain.readsDown = true
    expect(await depositReserve(deps, job)).toBe('aborted')
    expect(await getClutch(h.db, market)).toBeNull()
  })

  it('stops at the precheck before the send when the market halts in between', async () => {
    const send = chain.sender.send.bind(chain.sender)
    chain.sender.send = async (spec) => {
      chain.setGm(STATUS.halted)
      return send(spec)
    }
    expect(await depositReserve(deps, job)).toBe('failed')
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'failed',
      error: 'precondition: market not open',
    })
    expect(chain.sent).toHaveLength(0)
    expect(deps.paged).toEqual([])
    // Its text promises an open market: no push once trading has stopped.
    expect(deps.pushed).toEqual([])
  })

  it('stops at the precheck when the price leaves the band before the send', async () => {
    const send = chain.sender.send.bind(chain.sender)
    chain.sender.send = async (spec) => {
      chain.setPool(poolAt(0.37, { now: chain.clock, remaining: END - chain.clock }))
      return send(spec)
    }
    expect(await depositReserve(deps, job)).toBe('failed')
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'failed',
      error: 'precondition: price outside the band',
    })
    expect(chain.sent).toHaveLength(0)
    expect(deps.paged).toEqual([])
    // Trading goes on: the no-deposit text still goes out.
    expect(deps.pushed[0]?.payload.body).toBe(NO_DEPOSIT_BODY)
  })

  for (const price of [0.402, 0.598]) {
    it(`deposits near the band edge at ${price}`, async () => {
      chain.setPool(poolAt(price, { now: chain.clock, remaining: END - chain.clock }))
      expect(await depositReserve(deps, job)).toBe('active')
    })
  }

  it('still pushes the no-deposit text when only the feed went stale before the send', async () => {
    let reads = 0
    job.feedSeenAt = () => (reads++ === 0 ? chain.clock - 5 : chain.clock - 3_600)
    expect(await depositReserve(deps, job)).toBe('failed')
    expect((await getClutch(h.db, market))?.error).toBe('precondition: feed stale')
    expect(deps.pushed[0]?.payload.body).toBe(NO_DEPOSIT_BODY)
  })

  it('skips with no send when the wallet is short above the treasury top-up need', async () => {
    deps.upcomingSeeds = async () => [1_000n * MUSDC, 1_000n * MUSDC, 1_000n * MUSDC]
    // Target 3,600; treasury 2,000; need 1,600; wallet 2,500: 900 usable < 1,001.
    chain.setUsdc(chain.attestor.publicKey, 2_500n * MUSDC)
    expect(await depositReserve(deps, job)).toBe('skipped')
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'skipped', skipReason: 'balance' })
    expect(chain.sent).toHaveLength(0)
    expect(deps.paged.map(([k]) => k)).toEqual([`clutch-skipped:${ID}`])
    expect(deps.pushed[0]?.payload.body).toBe(NO_DEPOSIT_BODY)
  })

  it('skips on SOL under the keeper minimum', async () => {
    deps.minLamports = 3_000_000_000n
    expect(await depositReserve(deps, job)).toBe('skipped')
    expect((await getClutch(h.db, market))?.skipReason).toBe('sol')
  })

  it('records a dry run and pushes, sending nothing', async () => {
    job.mode = 'dry'
    expect(await depositReserve(deps, job)).toBe('dry-run')
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'skipped', skipReason: 'dry-run' })
    expect(chain.sent).toHaveLength(0)
    expect(deps.pushed).toHaveLength(1)
  })

  it('fails with no page when the guard swap finds trading stopped (6004)', async () => {
    chain.fail = () =>
      new ProgramFailure('clutch-deposit', 'pm-amm', 6004, 'InsufficientLiquidity', [])
    expect(await depositReserve(deps, job)).toBe('failed')
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'failed',
      error: 'guard: trading had stopped',
    })
    expect(deps.paged).toEqual([])
    expect(deps.pushed).toEqual([])
  })

  it('fails and pages on any other program error', async () => {
    chain.fail = () => new ProgramFailure('clutch-deposit', 'pm-amm', 6007, 'Slippage', [])
    expect(await depositReserve(deps, job)).toBe('failed')
    expect(deps.paged.map(([k]) => k)).toEqual([`clutch-failed:${ID}`])
  })

  it('leaves the row pending with its attempt when the send is unresolved', async () => {
    chain.fail = () => new UnresolvedAttempt('may still land')
    expect(await depositReserve(deps, job)).toBe('pending')
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'pending', attemptSigs: ['sig1'] })
    expect(deps.pushed[0]?.payload.body).toBe(NO_DEPOSIT_BODY)
  })

  it('withdraws at once and pages when the deposit landed after a halt', async () => {
    const send = chain.sender.send.bind(chain.sender)
    chain.sender.send = async (spec) => {
      const r = await send(spec)
      if (spec.label.startsWith('clutch-deposit')) {
        chain.setGm(STATUS.halted)
        chain.setAuthority(null)
      }
      return r
    }
    expect(await depositReserve(deps, job)).toBe('late')
    expect(chain.labels).toEqual([`clutch-deposit ${ID}`, `clutch-withdraw ${ID}`])
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawPath: 'late',
    })
    expect(deps.paged.map(([k]) => k)).toEqual([
      `clutch-late-deposit:${ID}`,
      `clutch-withdrawn-late:${ID}`,
    ])
    expect(deps.pushed).toEqual([])
  })
})

describe('withdrawReserve', () => {
  it('does nothing without reserve shares', async () => {
    expect(
      await withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: true,
      }),
    ).toBe('none')
    expect(chain.sent).toHaveLength(0)
  })

  it('marks the row withdrawn only from a confirmed signature', async () => {
    await depositReserve(deps, job)
    chain.alreadyDone = true
    expect(
      await withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'horn',
        halted: false,
      }),
    ).toBe('done')
    expect((await getClutch(h.db, market))?.state).toBe('active')
  })

  it('records a refusal after end_ts, without retrying', async () => {
    await depositReserve(deps, job)
    chain.clock = END + 10
    chain.fail = () => new ProgramFailure('w', 'pm-amm', 6002, 'MarketExpired', [])
    expect(
      await withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: false,
      }),
    ).toBe('refused')
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawRefused: true,
    })
  })

  it('records a refusal with any program error once the chain Clock is past end_ts', async () => {
    await depositReserve(deps, job)
    chain.clock = END + 10
    chain.fail = () => new ProgramFailure('w', 'pm-amm', 6007, 'Slippage', [])
    expect(
      await withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: false,
      }),
    ).toBe('refused')
  })

  it('records a refusal on 6000 MarketAlreadyResolved, the code a withdraw gets after finalize', async () => {
    await depositReserve(deps, job)
    chain.clock = END - 30
    chain.fail = () => new ProgramFailure('w', 'pm-amm', 6000, 'MarketAlreadyResolved', [])
    expect(
      await withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: false,
      }),
    ).toBe('refused')
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawRefused: true,
    })
  })

  it('never takes a 6000 from another program for a refusal before end_ts', async () => {
    await depositReserve(deps, job)
    chain.clock = END - 30
    chain.fail = () => new ProgramFailure('w', 'horagon', 6000, undefined, [])
    await expect(
      withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: true,
      }),
    ).rejects.toThrow(ProgramFailure)
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'active', withdrawRefused: false })
    expect(deps.paged.map(([k]) => k)).toContain(`clutch-stuck:${ID}`)
  })

  it('never takes a compute failure for a refusal, even past end_ts: it pages and retries', async () => {
    await depositReserve(deps, job)
    chain.clock = END + 10
    chain.fail = () => new ProgramFailure('w', 'runtime', null, undefined, [])
    await expect(
      withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: true,
      }),
    ).rejects.toThrow(ProgramFailure)
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'active', withdrawRefused: false })
    expect(deps.paged.map(([k]) => k)).toContain(`clutch-stuck:${ID}`)
  })

  it('sends the deposit and the withdraw at the whole-transaction compute maximum', async () => {
    await depositReserve(deps, job)
    await withdrawReserve(deps, {
      gameId: ID,
      marketId: job.marketId,
      endTs: END,
      path: 'watcher',
      halted: true,
    })
    expect(chain.sent.map((x) => [x.spec.label.split(' ')[0], x.spec.computeUnits])).toEqual([
      ['clutch-deposit', 1_400_000],
      ['clutch-withdraw', 1_400_000],
    ])
  })

  it('retries, never refuses, when only the wall clock is past end_ts', async () => {
    await depositReserve(deps, job)
    chain.clock = END - 30
    const late = clutchDeps(chain, h.db, { now: () => END + 30 })
    chain.fail = () => new ProgramFailure('w', 'pm-amm', 6007, 'Slippage', [])
    await expect(
      withdrawReserve(late, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: true,
      }),
    ).rejects.toThrow(ProgramFailure)
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'active', withdrawRefused: false })
    expect(late.paged.map(([k]) => k)).toContain(`clutch-stuck:${ID}`)
  })

  it('pages clutch-stuck when a withdraw before end_ts fails', async () => {
    await depositReserve(deps, job)
    chain.fail = () => new Error('fetch failed')
    await expect(
      withdrawReserve(deps, {
        gameId: ID,
        marketId: job.marketId,
        endTs: END,
        path: 'watcher',
        halted: true,
      }),
    ).rejects.toThrow()
    expect(deps.paged.map(([k]) => k)).toContain(`clutch-stuck:${ID}`)
  })
})
