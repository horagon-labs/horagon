// The reserve leaves with the halt (docs/clutch-window.md 5): one transaction withdraws every
// reserve share, then halts. pm-AMM has no pause, so the halt is the Authority's liquidity
// leaving; a reserve left behind would let trading go on. The decision to bundle comes from the
// chain (`readReserve`), so it never depends on the DB.
import type { ClutchRow } from '@horagon/db'
import {
  buildWithdrawLiquidityIx,
  decodeLpPosition,
  type HoragonProgram,
  lpPositionAddress,
} from '@horagon/sdk'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import type { Connection, PublicKey, TransactionInstruction } from '@solana/web3.js'

export interface ReserveShares {
  lp: PublicKey
  /** Raw u128 shares. */
  shares: bigint
}

/** `withdraw_liquidity` of every reserve share, with its YES and NO ATAs created idempotently. */
export function reserveWithdrawInstructions(p: {
  program: HoragonProgram
  marketId: bigint
  reserve: ReserveShares
  payer: PublicKey
  /** Without the ATA creates: the halt bundle (the deposit made them). */
  withAtas?: boolean
}): TransactionInstruction[] {
  const a = p.program.addresses(p.marketId)
  const withdraw = buildWithdrawLiquidityIx({
    signer: p.reserve.lp,
    market: a.market,
    collateralMint: p.program.collateralMint,
    shares: p.reserve.shares,
  })
  if (!p.withAtas) return [withdraw]
  const atas = [a.yesMint, a.noMint].map((mint) =>
    createAssociatedTokenAccountIdempotentInstruction(
      p.payer,
      getAssociatedTokenAddressSync(mint, p.reserve.lp, true),
      p.reserve.lp,
      mint,
    ),
  )
  return [...atas, withdraw]
}

/**
 * `[withdraw_liquidity(all reserve shares), then program.ix.halt(...)]`; with no reserve, exactly
 * `program.ix.halt(...)`. The reserve's YES and NO ATAs exist from its deposit on.
 */
export function haltInstructions(p: {
  program: HoragonProgram
  /** The halt's signer: the attestor or a guardian. */
  signer: PublicKey
  payer: PublicKey
  marketId: bigint
  reserve: ReserveShares | null
}): TransactionInstruction[] {
  const halt = p.program.ix.halt({ signer: p.signer, marketId: p.marketId }, p.payer)
  if (!p.reserve) return halt
  return [
    ...reserveWithdrawInstructions({
      program: p.program,
      marketId: p.marketId,
      reserve: p.reserve,
      payer: p.payer,
    }),
    ...halt,
  ]
}

export type ReserveRead =
  | { kind: 'present'; shares: bigint; slot: number }
  /** Null at this context slot. */
  | { kind: 'absent'; slot: number }

/** Reads ["lp", market, lp] at `confirmed`, with its context slot. Throws on an RPC failure. */
export async function readReserve(
  conn: Pick<Connection, 'getAccountInfoAndContext'>,
  market: PublicKey,
  lp: PublicKey,
  minContextSlot?: number,
): Promise<ReserveRead> {
  const res = await conn.getAccountInfoAndContext(lpPositionAddress(market, lp), {
    commitment: 'confirmed',
    ...(minContextSlot !== undefined ? { minContextSlot } : {}),
  })
  return reserveFromAccount(res.value, res.context.slot)
}

/** One LpPosition account (or null) read at `slot`, as a ReserveRead. */
export function reserveFromAccount(info: { data: Uint8Array } | null, slot: number): ReserveRead {
  if (!info) return { kind: 'absent', slot }
  return { kind: 'present', shares: decodeLpPosition(info.data).shares, slot }
}

/**
 * The reserve is gone and that is proven: an absent read at a slot at or past the last slot a
 * read saw it (`lp_seen_slot`). A row that never saw it (or no row) needs only the absent read.
 */
export function absenceConfirmed(
  read: ReserveRead,
  row: Pick<ClutchRow, 'lpSeenSlot'> | null,
): boolean {
  if (read.kind !== 'absent') return false
  const seen = row?.lpSeenSlot ?? null
  return seen === null || BigInt(read.slot) >= seen
}

export type BundleDecision =
  | { bundle: ReserveShares }
  | { bundle: null; why: 'none' | 'after-end' | 'unread' }

/**
 * What a halt carries (5.2), from the chain first: the shares read, else an `active` row's
 * stored shares while absence is not confirmed, else nothing. `read` is null when the read
 * failed; `row` is 'unknown' when the DB could not be read. At or past end_ts swaps fail
 * anyway, and the watcher withdraws: never a bundle there.
 */
export function bundleDecision(p: {
  lp: PublicKey
  read: ReserveRead | null
  row: ClutchRow | null | 'unknown'
  depositInFlight: boolean
  chainTime: number | null
  endTs: number
}): BundleDecision {
  if (p.chainTime !== null && p.chainTime >= p.endTs) return { bundle: null, why: 'after-end' }
  const row = p.row === 'unknown' ? null : p.row
  const stored =
    row?.state === 'active' && row.shares !== null && BigInt(row.shares) > 0n
      ? BigInt(row.shares)
      : null
  if (p.read?.kind === 'present') {
    return p.read.shares > 0n
      ? { bundle: { lp: p.lp, shares: p.read.shares } }
      : { bundle: null, why: 'none' }
  }
  if (p.read?.kind === 'absent') {
    if (stored !== null && !absenceConfirmed(p.read, row))
      return { bundle: { lp: p.lp, shares: stored } }
    return { bundle: null, why: 'none' }
  }
  if (stored !== null) return { bundle: { lp: p.lp, shares: stored } }
  const maybe = p.row === 'unknown' || p.row !== null || p.depositInFlight
  return { bundle: null, why: maybe ? 'unread' : 'none' }
}
