import { type DbHandle, getClutch, reserveClutch, updateClutch } from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { PM_AMM_PROGRAM_ID, pmAmmInstructionName } from '@horagon/sdk'
import type { TransactionInstruction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectInstructions, collectPlan, collectReserve } from '../src/clutch/collect'
import { ProgramFailure } from '../src/executor'
import { ID, seedGame, seedMarket } from './chain-fixtures'
import { ClutchChain, clutchDeps, MUSDC, program } from './clutch-chain'

const names = (ixs: readonly TransactionInstruction[]) =>
  ixs.map((ix) =>
    ix.programId.equals(PM_AMM_PROGRAM_ID) ? (pmAmmInstructionName(ix.data) ?? '?') : 'ata',
  )

let h: DbHandle
let chain: ClutchChain
let marketId: bigint
let market: string

beforeEach(async () => {
  h = await createTestDb()
  await seedGame(h.db)
  marketId = await seedMarket(h.db, 'open')
  chain = new ClutchChain(marketId)
  market = program.addresses(marketId).market.toBase58()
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
  await updateClutch(h.db, market, {
    state: 'withdrawn',
    spentUsdc: 1_001n * MUSDC,
    withdrawnAt: new Date(),
    withdrawPath: 'watcher',
  })
})
afterEach(async () => {
  await h.close()
})

const holdTokens = (yes: bigint, no: bigint) => {
  const me = chain.attestor.publicKey
  chain.setToken(chain.a.yesMint, me, yes)
  chain.setToken(chain.a.noMint, me, no)
}

async function row() {
  const r = await getClutch(h.db, market)
  if (!r) throw new Error('no row')
  return r
}

describe('collectInstructions', () => {
  const d = { program, attestor: { publicKey: program.authority } as never }
  it('never puts claim_lp_residuals in the same transaction as the withdraw', () => {
    expect(names(collectInstructions(d, 1n, { lpShares: 5n }, 'withdraw'))).toEqual([
      'ata',
      'ata',
      'ata',
      'withdrawLiquidity',
      'claimWinnings',
    ])
    expect(names(collectInstructions(d, 1n, { lpShares: 5n }, 'residuals'))).toEqual([
      'ata',
      'ata',
      'ata',
      'claimLpResiduals',
      'claimWinnings',
    ])
  })
  it('claims winnings alone without an LpPosition or on the winnings step', () => {
    expect(names(collectInstructions(d, 1n, { lpShares: null }, 'residuals'))).toEqual([
      'ata',
      'ata',
      'ata',
      'claimWinnings',
    ])
    expect(names(collectInstructions(d, 1n, { lpShares: 5n }, 'winnings'))).toEqual([
      'ata',
      'ata',
      'ata',
      'claimWinnings',
    ])
  })
})

describe('collectPlan', () => {
  it('withdraws first with shares, claims residuals with an LpPosition, else winnings', () => {
    expect(collectPlan({ lpShares: 5n })).toEqual(['withdraw', 'residuals', 'winnings'])
    expect(collectPlan({ lpShares: 0n })).toEqual(['residuals', 'winnings'])
    expect(collectPlan({ lpShares: null })).toEqual(['winnings'])
  })
})

describe('collectReserve', () => {
  it('before resolution redeems matched pairs once, adding the mUSDC the meta shows', async () => {
    holdTokens(900n * MUSDC, 1_200n * MUSDC)
    chain.txMeta.set('sig1', { pre: 3_999n * MUSDC, post: 4_899n * MUSDC })
    const deps = clutchDeps(chain, h.db)
    expect(await collectReserve(deps, await row(), marketId)).toBe('redeemed')
    expect(chain.labels).toEqual([`clutch-redeem ${ID}`])
    expect(await row()).toMatchObject({ redeemSig: 'sig1', collectedUsdc: 900n * MUSDC })
    expect(await collectReserve(deps, await row(), marketId)).toBe('waiting')
    expect(chain.sent).toHaveLength(1)
  })

  it('after resolution claims and settles, collected_usdc from the meta', async () => {
    chain.setPool(chain.pool, { resolved: true })
    holdTokens(0n, 300n * MUSDC)
    chain.txMeta.set('sig1', { pre: 3_999n * MUSDC, post: 4_299n * MUSDC })
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(names(chain.sent[0]?.spec.instructions ?? [])).toEqual([
      'ata',
      'ata',
      'ata',
      'claimWinnings',
    ])
    const r = await row()
    expect(r).toMatchObject({ state: 'collected', collectSig: 'sig1', collectedUsdc: 300n * MUSDC })
    expect(r.settledAt).not.toBeNull()
  })

  it('a withdraw left in the pool goes out alone, with no claim_lp_residuals beside it', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 0n)
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'withdrawLiquidity', 'claimWinnings'],
    ])
  })

  it('claims residuals when the withdraw is refused again, then winnings alone on 6011', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 0n)
    chain.fail = (spec) => {
      const n = spec.instructions.map((ix) => pmAmmInstructionName(ix.data))
      if (n.includes('withdrawLiquidity'))
        return new ProgramFailure(spec.label, 'pm-amm', 6002, 'MarketExpired', [])
      if (n.includes('claimLpResiduals'))
        return new ProgramFailure(spec.label, 'pm-amm', 6011, 'NoResidualsToClaim', [])
      return undefined
    }
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'withdrawLiquidity', 'claimWinnings'],
      ['ata', 'ata', 'ata', 'claimLpResiduals', 'claimWinnings'],
      ['ata', 'ata', 'ata', 'claimWinnings'],
    ])
    expect((await row()).state).toBe('collected')
  })

  it('claims residuals on an LpPosition with no shares left', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(0n)
    holdTokens(0n, 0n)
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'claimLpResiduals', 'claimWinnings'],
    ])
  })

  it('stops at a residuals failure other than 6011', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(0n)
    chain.fail = (spec) => new ProgramFailure(spec.label, 'pm-amm', 6001, 'MarketNotResolved', [])
    await expect(collectReserve(clutchDeps(chain, h.db), await row(), marketId)).rejects.toThrow(
      ProgramFailure,
    )
    expect(chain.sent).toHaveLength(1)
    expect((await row()).state).toBe('withdrawn')
  })

  it('rethrows any other failure and leaves the row withdrawn', async () => {
    chain.setPool(chain.pool, { resolved: true })
    holdTokens(10n, 0n)
    chain.fail = (spec) => new ProgramFailure(spec.label, 'pm-amm', 6001, 'MarketNotResolved', [])
    await expect(collectReserve(clutchDeps(chain, h.db), await row(), marketId)).rejects.toThrow(
      ProgramFailure,
    )
    expect((await row()).state).toBe('withdrawn')
  })

  it('settles with nothing to claim and sends nothing', async () => {
    chain.setPool(chain.pool, { resolved: true })
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('nothing')
    expect(chain.sent).toEqual([])
    expect(await row()).toMatchObject({ state: 'collected', collectedUsdc: 0n })
  })
})
