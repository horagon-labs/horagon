// pm-AMM liquidity, for the Clutch Window's reserve (docs/clutch-window.md 8.2): the LpPosition
// account, deposit_liquidity, withdraw_liquidity and claim_lp_residuals, encoded by hand like
// ix.ts so no Anchor client is needed. test/pm-amm/lp.test.ts checks every builder against the
// vendored Anchor builder, byte for byte. The web never imports this file.
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { HoragonError } from '../errors'
import { PM_AMM_PROGRAM_ID } from './constants'
import { PM_AMM_IX_DISCRIMINATORS } from './instructions'
import { deriveLpPosition, deriveNoMint, deriveVault, deriveYesMint } from './pda'

/** Anchor account discriminator of `LpPosition`: sha256("account:LpPosition")[0..8]. */
export const LP_POSITION_DISCRIMINATOR = [105, 241, 37, 200, 224, 2, 252, 90] as const
/** discriminator 8, owner 32, market 32, shares 16, collateral 8, checkpoints 32, bump 1, excess 16. */
export const LP_POSITION_LEN = 145

const U64_MAX = 2n ** 64n - 1n
const U128_LIMIT = 2n ** 128n

export interface LpPosition {
  owner: PublicKey
  market: PublicKey
  shares: bigint
  collateralDeposited: bigint
  /** Entry-side surplus owed to this LP (the smaller side of its deposit). */
  excessYes: bigint
  excessNo: bigint
}

function readU128(buf: Buffer, offset: number): bigint {
  return buf.readBigUInt64LE(offset) + (buf.readBigUInt64LE(offset + 8) << 64n)
}

/** Decodes an LpPosition account; refuses a short account or another account type. */
export function decodeLpPosition(data: Uint8Array): LpPosition {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (buf.length < LP_POSITION_LEN) {
    throw new HoragonError('INVALID_INPUT', `LpPosition is ${buf.length} bytes, expected 145`)
  }
  if (!LP_POSITION_DISCRIMINATOR.every((b, i) => buf[i] === b)) {
    throw new HoragonError('INVALID_INPUT', 'Not a pm-AMM LpPosition account')
  }
  return {
    owner: new PublicKey(buf.subarray(8, 40)),
    market: new PublicKey(buf.subarray(40, 72)),
    shares: readU128(buf, 72),
    collateralDeposited: buf.readBigUInt64LE(88),
    excessYes: buf.readBigUInt64LE(129),
    excessNo: buf.readBigUInt64LE(137),
  }
}

/** The LpPosition PDA of `owner` in `market`: ["lp", market, owner]. */
export function lpPositionAddress(market: PublicKey, owner: PublicKey): PublicKey {
  return deriveLpPosition(market, owner)
}

/** The Clock sysvar: `slot` (u64 at 0) and `unixTimestamp` (i64 at 32). */
export function decodeClockSysvar(data: Uint8Array): { slot: bigint; unixTimestamp: number } {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (buf.length < 40) throw new HoragonError('INVALID_INPUT', 'Clock sysvar is too short')
  return { slot: buf.readBigUInt64LE(0), unixTimestamp: Number(buf.readBigInt64LE(32)) }
}

const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true })
const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false })
const ata = (mint: PublicKey, owner: PublicKey) =>
  getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID)

function withDiscriminator(discriminator: readonly number[], size: number): Buffer {
  const out = Buffer.alloc(8 + size)
  out.set(discriminator, 0)
  return out
}

export interface DepositLiquidityIxInput {
  signer: PublicKey
  market: PublicKey
  collateralMint: PublicKey
  /** Raw collateral (6 decimals). */
  amount: bigint
}

/** deposit_liquidity: no slippage or status argument; the signer pays the LpPosition rent. */
export function buildDepositLiquidityIx(p: DepositLiquidityIxInput): TransactionInstruction {
  if (p.amount < 1n || p.amount > U64_MAX) {
    throw new HoragonError('INVALID_INPUT', `deposit amount out of range: ${p.amount}`)
  }
  const data = withDiscriminator(PM_AMM_IX_DISCRIMINATORS.depositLiquidity, 8)
  data.writeBigUInt64LE(p.amount, 8)
  return new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: true },
      w(p.market),
      r(p.collateralMint),
      w(deriveVault(p.market)),
      w(ata(p.collateralMint, p.signer)),
      w(deriveLpPosition(p.market, p.signer)),
      r(SystemProgram.programId),
      r(TOKEN_PROGRAM_ID),
    ],
    data,
  })
}

export interface WithdrawLiquidityIxInput {
  signer: PublicKey
  market: PublicKey
  collateralMint: PublicKey
  /** LP shares to burn, u128. All of them closes the LpPosition. */
  shares: bigint
}

/** withdraw_liquidity: pays YES and NO tokens to the signer's ATAs, never collateral. */
export function buildWithdrawLiquidityIx(p: WithdrawLiquidityIxInput): TransactionInstruction {
  if (p.shares < 1n || p.shares >= U128_LIMIT) {
    throw new HoragonError('INVALID_INPUT', `shares out of range: ${p.shares}`)
  }
  const data = withDiscriminator(PM_AMM_IX_DISCRIMINATORS.withdrawLiquidity, 16)
  data.writeBigUInt64LE(p.shares & U64_MAX, 8)
  data.writeBigUInt64LE(p.shares >> 64n, 16)
  const yesMint = deriveYesMint(p.market)
  const noMint = deriveNoMint(p.market)
  return new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: true },
      w(p.market),
      r(p.collateralMint),
      w(yesMint),
      w(noMint),
      w(deriveLpPosition(p.market, p.signer)),
      w(ata(yesMint, p.signer)),
      w(ata(noMint, p.signer)),
      r(TOKEN_PROGRAM_ID),
    ],
    data,
  })
}

/** claim_lp_residuals: pays pending residuals as YES/NO. The signer is not writable (IDL). */
export function buildClaimLpResidualsIx(p: {
  signer: PublicKey
  market: PublicKey
}): TransactionInstruction {
  const yesMint = deriveYesMint(p.market)
  const noMint = deriveNoMint(p.market)
  return new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: false },
      w(p.market),
      w(yesMint),
      w(noMint),
      w(deriveLpPosition(p.market, p.signer)),
      w(ata(yesMint, p.signer)),
      w(ata(noMint, p.signer)),
      r(TOKEN_PROGRAM_ID),
    ],
    data: withDiscriminator(PM_AMM_IX_DISCRIMINATORS.claimLpResiduals, 0),
  })
}

export type LpInstructionName = 'deposit_liquidity' | 'withdraw_liquidity' | 'claim_lp_residuals'

const LP_NAMES: ReadonlyArray<[LpInstructionName, readonly number[]]> = [
  ['deposit_liquidity', PM_AMM_IX_DISCRIMINATORS.depositLiquidity],
  ['withdraw_liquidity', PM_AMM_IX_DISCRIMINATORS.withdrawLiquidity],
  ['claim_lp_residuals', PM_AMM_IX_DISCRIMINATORS.claimLpResiduals],
]

/** Which LP instruction a pm-AMM instruction is, by discriminator; null for any other. */
export function lpInstructionName(ix: {
  programId: PublicKey
  data: Uint8Array
}): LpInstructionName | null {
  if (!ix.programId.equals(PM_AMM_PROGRAM_ID) || ix.data.length < 8) return null
  for (const [name, disc] of LP_NAMES) {
    if (disc.every((b, i) => ix.data[i] === b)) return name
  }
  return null
}
