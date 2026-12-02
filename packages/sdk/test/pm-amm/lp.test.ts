import { createHash } from 'node:crypto'
import { BN } from '@anchor-lang/core'
import { PmAmmClient } from '@horagon/pm-amm-vendor'
import { Connection, Keypair, PublicKey, type TransactionInstruction } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { DEVNET_MUSDC_MINT, PM_AMM_PROGRAM_ID } from '../../src/pm-amm/constants'
import { buildSwapIx } from '../../src/pm-amm/ix'
import {
  buildClaimLpResidualsIx,
  buildDepositLiquidityIx,
  buildWithdrawLiquidityIx,
  decodeClockSysvar,
  decodeLpPosition,
  LP_POSITION_DISCRIMINATOR,
  LP_POSITION_LEN,
  lpInstructionName,
  lpPositionAddress,
} from '../../src/pm-amm/lp'
import { deriveLpPosition } from '../../src/pm-amm/pda'

const vendor = PmAmmClient.readOnly(
  new Connection('http://127.0.0.1:1'),
  PM_AMM_PROGRAM_ID,
  DEVNET_MUSDC_MINT,
)
const signer = Keypair.generate().publicKey
const market = Keypair.generate().publicKey

function same(ours: TransactionInstruction, theirs: TransactionInstruction): void {
  expect(ours.programId.toBase58()).toBe(theirs.programId.toBase58())
  expect(Buffer.from(ours.data).toString('hex')).toBe(Buffer.from(theirs.data).toString('hex'))
  const keys = (ix: TransactionInstruction) =>
    ix.keys.map(
      (k) => `${k.pubkey.toBase58()}:${k.isSigner ? 's' : '-'}${k.isWritable ? 'w' : '-'}`,
    )
  expect(keys(ours)).toEqual(keys(theirs))
}

describe('pm-AMM LP instructions match the vendored Anchor builder', () => {
  it('deposit_liquidity', async () => {
    same(
      buildDepositLiquidityIx({
        signer,
        market,
        collateralMint: DEVNET_MUSDC_MINT,
        amount: 1_000_000_000n,
      }),
      await vendor.ix.depositLiquidity({
        signer,
        market,
        amount: 1_000_000_000,
        collateralMint: DEVNET_MUSDC_MINT,
      }),
    )
  })

  it.each([
    ['a small share count', 12_345n],
    ['2^64 + 1', 2n ** 64n + 1n],
    ['2^128 - 1', 2n ** 128n - 1n],
  ])('withdraw_liquidity with %s', async (_name, shares) => {
    same(
      buildWithdrawLiquidityIx({ signer, market, collateralMint: DEVNET_MUSDC_MINT, shares }),
      await vendor.ix.withdrawLiquidity({
        signer,
        market,
        sharesToBurn: new BN(shares.toString()),
        collateralMint: DEVNET_MUSDC_MINT,
      }),
    )
  })

  it('claim_lp_residuals, with a signer that is not writable', async () => {
    const ours = buildClaimLpResidualsIx({ signer, market })
    same(ours, await vendor.ix.claimLpResiduals({ signer, market }))
    expect(ours.keys[0]).toMatchObject({ isSigner: true, isWritable: false })
  })
})

describe('LP builder guards', () => {
  it.each([0n, 2n ** 128n])('withdraw refuses %s shares', (shares) => {
    expect(() =>
      buildWithdrawLiquidityIx({ signer, market, collateralMint: DEVNET_MUSDC_MINT, shares }),
    ).toThrow(/shares out of range/)
  })

  it.each([0n, 2n ** 64n])('deposit refuses %s', (amount) => {
    expect(() =>
      buildDepositLiquidityIx({ signer, market, collateralMint: DEVNET_MUSDC_MINT, amount }),
    ).toThrow(/out of range/)
  })
})

function lpAccount(p: {
  owner: PublicKey
  market: PublicKey
  shares: bigint
  deposited: bigint
  excessYes: bigint
  excessNo: bigint
}): Buffer {
  const b = Buffer.alloc(LP_POSITION_LEN)
  b.set(LP_POSITION_DISCRIMINATOR, 0)
  b.set(p.owner.toBytes(), 8)
  b.set(p.market.toBytes(), 40)
  b.writeBigUInt64LE(p.shares & (2n ** 64n - 1n), 72)
  b.writeBigUInt64LE(p.shares >> 64n, 80)
  b.writeBigUInt64LE(p.deposited, 88)
  b.writeBigUInt64LE(7n, 96)
  b.writeBigUInt64LE(9n, 112)
  b[128] = 254
  b.writeBigUInt64LE(p.excessYes, 129)
  b.writeBigUInt64LE(p.excessNo, 137)
  return b
}

describe('decodeLpPosition', () => {
  it('uses the discriminator the IDL names: sha256("account:LpPosition")[0..8]', () => {
    const digest = createHash('sha256').update('account:LpPosition').digest()
    expect([...digest.subarray(0, 8)]).toEqual([...LP_POSITION_DISCRIMINATOR])
  })

  it('reads a built buffer', () => {
    const shares = 2n ** 64n + 123n
    const got = decodeLpPosition(
      lpAccount({
        owner: signer,
        market,
        shares,
        deposited: 1_000_000_000n,
        excessYes: 11n,
        excessNo: 22n,
      }),
    )
    expect(got.owner.equals(signer)).toBe(true)
    expect(got.market.equals(market)).toBe(true)
    expect(got.shares).toBe(shares)
    expect(got.collateralDeposited).toBe(1_000_000_000n)
    expect(got.excessYes).toBe(11n)
    expect(got.excessNo).toBe(22n)
  })

  it('refuses a short account and a wrong discriminator', () => {
    const good = lpAccount({
      owner: signer,
      market,
      shares: 1n,
      deposited: 1n,
      excessYes: 0n,
      excessNo: 0n,
    })
    expect(() => decodeLpPosition(good.subarray(0, 144))).toThrow(/144 bytes/)
    const bad = Buffer.from(good)
    bad[0] = 0
    expect(() => decodeLpPosition(bad)).toThrow(/Not a pm-AMM LpPosition/)
  })

  it('lpPositionAddress is the ["lp", market, owner] PDA', () => {
    expect(lpPositionAddress(market, signer).equals(deriveLpPosition(market, signer))).toBe(true)
  })
})

describe('decodeClockSysvar', () => {
  it('reads the slot at 0 and the unix timestamp at 32', () => {
    const b = Buffer.alloc(40)
    b.writeBigUInt64LE(345_678_901n, 0)
    b.writeBigInt64LE(1_796_000_000n, 32)
    expect(decodeClockSysvar(b)).toEqual({ slot: 345_678_901n, unixTimestamp: 1_796_000_000 })
    expect(() => decodeClockSysvar(b.subarray(0, 39))).toThrow(/too short/)
  })
})

describe('lpInstructionName', () => {
  it('names each LP instruction and nothing else', () => {
    const c = DEVNET_MUSDC_MINT
    expect(
      lpInstructionName(buildDepositLiquidityIx({ signer, market, collateralMint: c, amount: 1n })),
    ).toBe('deposit_liquidity')
    expect(
      lpInstructionName(
        buildWithdrawLiquidityIx({ signer, market, collateralMint: c, shares: 1n }),
      ),
    ).toBe('withdraw_liquidity')
    expect(lpInstructionName(buildClaimLpResidualsIx({ signer, market }))).toBe(
      'claim_lp_residuals',
    )
    const swap = buildSwapIx({
      user: signer,
      market,
      collateralMint: c,
      authority: Keypair.generate().publicKey,
      direction: 'usdcToYes',
      amountIn: 1n,
      minOut: 0n,
    })
    expect(lpInstructionName(swap)).toBeNull()
    const deposit = buildDepositLiquidityIx({ signer, market, collateralMint: c, amount: 1n })
    expect(lpInstructionName({ programId: PublicKey.default, data: deposit.data })).toBeNull()
    expect(lpInstructionName({ programId: PM_AMM_PROGRAM_ID, data: new Uint8Array(4) })).toBeNull()
  })
})
