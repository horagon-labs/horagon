import { type DbHandle, getClutch, reserveClutch, updateClutch } from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { PM_AMM_PROGRAM_ID, pmAmmInstructionName } from '@horagon/sdk'
import type { TransactionInstruction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectInstructions, collectReserve } from '../src/clutch/collect'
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
  it('orders ATAs, withdraw, claim_lp_residuals, claim_winnings', () => {
    expect(names(collectInstructions(d, 1n, { lpShares: 5n }, true))).toEqual([
      'ata',
      'ata',
      'ata',
      'withdrawLiquidity',
      'claimLpResiduals',
      'claimWinnings',
    ])
  })
  it('drops the withdraw at zero shares and residuals when asked', () => {
    expect(names(collectInstructions(d, 1n, { lpShares: 0n }, false))).toEqual([
      'ata',
      'ata',
      'ata',
      'claimWinnings',
    ])
    expect(names(collectInstructions(d, 1n, { lpShares: null }, true))).toEqual([
      'ata',
      'ata',
      'ata',
      'claimWinnings',
    ])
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

  it('retries without claim_lp_residuals on 6011', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 0n)
    chain.fail = (spec) =>
      spec.instructions.some((ix) => pmAmmInstructionName(ix.data) === 'claimLpResiduals')
        ? new ProgramFailure(spec.label, 'pm-AMM', 6011, 'NoResidualsToClaim', [])
        : undefined
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'withdrawLiquidity', 'claimLpResiduals', 'claimWinnings'],
      ['ata', 'ata', 'ata', 'withdrawLiquidity', 'claimWinnings'],
    ])
    expect((await row()).state).toBe('collected')
  })

  it('rethrows any other failure and leaves the row withdrawn', async () => {
    chain.setPool(chain.pool, { resolved: true })
    holdTokens(10n, 0n)
    chain.fail = (spec) => new ProgramFailure(spec.label, 'pm-AMM', 6001, 'MarketNotResolved', [])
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
