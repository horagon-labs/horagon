import { type DbHandle, getClutch, reserveClutch, updateClutch } from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { PM_AMM_PROGRAM_ID, pmAmmInstructionName } from '@horagon/sdk'
import { PublicKey, type TransactionInstruction, TransactionMessage } from '@solana/web3.js'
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
  it('claims residuals then winnings, never a withdraw (6000 after finalize)', () => {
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
  it('claims residuals with an LpPosition, shares or not, else winnings alone', () => {
    expect(collectPlan({ lpShares: 5n })).toEqual(['residuals', 'winnings'])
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

  it('shares left after resolution go out through claim_lp_residuals, never a withdraw', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 0n)
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'claimLpResiduals', 'claimWinnings'],
    ])
    expect(chain.sent[0]?.spec.computeUnits).toBe(1_400_000)
  })

  it('claims winnings alone on 6011 while YES or NO is held', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 40n * MUSDC)
    chain.txMeta.set('sig2', { pre: 3_999n * MUSDC, post: 4_039n * MUSDC })
    chain.fail = (spec) =>
      spec.instructions.some((ix) => pmAmmInstructionName(ix.data) === 'claimLpResiduals')
        ? new ProgramFailure(spec.label, 'pm-amm', 6011, 'NoResidualsToClaim', [])
        : undefined
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('collected')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'claimLpResiduals', 'claimWinnings'],
      ['ata', 'ata', 'ata', 'claimWinnings'],
    ])
    expect(await row()).toMatchObject({
      state: 'collected',
      collectSig: 'sig2',
      collectedUsdc: 40n * MUSDC,
    })
  })

  // An earlier collect landed but was never recorded: claim_lp_residuals then gives 6011 and
  // claim_winnings would give 6006 on every pass (measured), so the row settles instead.
  it('settles with nothing pending and no token held after 6011, without claim_winnings', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 0n)
    chain.fail = () => new ProgramFailure('c', 'pm-amm', 6011, 'NoResidualsToClaim', [])
    expect(await collectReserve(clutchDeps(chain, h.db), await row(), marketId)).toBe('nothing')
    expect(chain.sent.map((s) => names(s.spec.instructions))).toEqual([
      ['ata', 'ata', 'ata', 'claimLpResiduals', 'claimWinnings'],
    ])
    expect(await row()).toMatchObject({ state: 'collected', collectSig: null, collectedUsdc: 0n })
  })

  it('counts the unrecorded earlier collect from its meta when the chain has it', async () => {
    chain.setPool(chain.pool, { resolved: true })
    chain.setReserve(5n)
    holdTokens(0n, 0n)
    chain.fail = () => new ProgramFailure('c', 'pm-amm', 6011, 'NoResidualsToClaim', [])
    const deps = clutchDeps(chain, h.db)
    const me = chain.attestor.publicKey
    const message = new TransactionMessage({
      payerKey: me,
      recentBlockhash: PublicKey.default.toBase58(),
      instructions: collectInstructions(deps, marketId, { lpShares: 5n }, 'residuals'),
    }).compileToV0Message()
    const owner = me.toBase58()
    const mint = program.collateralMint.toBase58()
    const bal = (n: bigint) => [{ owner, mint, uiTokenAmount: { amount: n.toString() } }]
    const conn = chain.connection as unknown as Record<string, unknown>
    conn.getSignaturesForAddress = async () => [{ signature: 'earlier', err: null, slot: 90 }]
    conn.getTransaction = async (sig: string) =>
      sig === 'earlier'
        ? {
            transaction: { message },
            meta: {
              err: null,
              preTokenBalances: bal(3_999n * MUSDC),
              postTokenBalances: bal(4_949n * MUSDC),
            },
          }
        : null
    expect(await collectReserve(deps, await row(), marketId)).toBe('nothing')
    expect(await row()).toMatchObject({
      state: 'collected',
      collectSig: 'earlier',
      collectedUsdc: 950n * MUSDC,
    })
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
