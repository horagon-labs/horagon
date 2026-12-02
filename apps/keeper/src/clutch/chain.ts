// What the Clutch Window reads from the chain (docs/clutch-window.md 5.2 and 6): per winner
// market, the reserve's LpPosition, the Authority's LpPosition and the pm-AMM Market, plus the
// Clock sysvar, in one batch with its context slot. A null account read here is an absence at
// that slot, never a proof by itself (`absenceConfirmed` decides).
import {
  decodeClockSysvar,
  decodeGameMarket,
  decodeLpPosition,
  decodeMarketAccount,
  type GameMarketAccount,
  type HoragonProgram,
  liveMarket,
  lpInstructionName,
  lpPositionAddress,
  type MarketAccount,
  PM_AMM_PROGRAM_ID,
  pmAmmInstructionName,
} from '@horagon/sdk'
import { getAssociatedTokenAddressSync } from '@solana/spl-token'
import {
  type AccountInfo,
  type Connection,
  type PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  type VersionedTransactionResponse,
} from '@solana/web3.js'
import { type ReserveRead, reserveFromAccount } from './halt-bundle'

/** The chain view of one winner market, read in one batch. */
export interface MarketView {
  marketId: bigint
  /** The pm-AMM market. */
  market: PublicKey
  /** The reserve's (attestor's) LpPosition. */
  reserve: ReserveRead
  /** The Authority LpPosition's shares; null when absent. */
  authorityShares: bigint | null
  pool: MarketAccount | null
  /** The GameMarket, when this batch read it (the clutch read-only batches do). */
  gm?: GameMarketAccount | null
}

export interface ClutchSnapshot {
  /** Unix seconds of the Clock sysvar. */
  chainTime: number
  slot: number
  /** By pm-AMM market pubkey. */
  markets: Map<string, MarketView>
}

type ManyConn = Pick<Connection, 'getMultipleAccountsInfoAndContext'>

const PER_READ = 99

/**
 * One batch: the Clock, then for each market the reserve LpPosition, the Authority LpPosition and
 * the pm-AMM Market (and the GameMarket with `withGameMarket`). Throws on an RPC failure.
 */
export async function readSnapshot(
  conn: ManyConn,
  program: HoragonProgram,
  lp: PublicKey,
  marketIds: readonly bigint[],
  opts: { withGameMarket?: boolean; minContextSlot?: number } = {},
): Promise<ClutchSnapshot> {
  const per = opts.withGameMarket ? 4 : 3
  const chunkSize = Math.floor(PER_READ / per)
  const markets = new Map<string, MarketView>()
  let chainTime: number | null = null
  let slot = Number.POSITIVE_INFINITY
  const ids = [...marketIds]
  for (let i = 0; i === 0 || i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize)
    const keys = [SYSVAR_CLOCK_PUBKEY]
    for (const id of chunk) {
      const a = program.addresses(id)
      keys.push(lpPositionAddress(a.market, lp), a.lpPosition, a.market)
      if (opts.withGameMarket) keys.push(a.gameMarket)
    }
    const res = await conn.getMultipleAccountsInfoAndContext(keys, {
      commitment: 'confirmed',
      ...(opts.minContextSlot !== undefined ? { minContextSlot: opts.minContextSlot } : {}),
    })
    const at = res.context.slot
    slot = Math.min(slot, at)
    const clock = res.value[0]
    if (!clock) throw new Error('the Clock sysvar did not answer')
    chainTime ??= decodeClockSysvar(clock.data).unixTimestamp
    for (const [j, id] of chunk.entries()) {
      const o = 1 + j * per
      const a = program.addresses(id)
      const authority = res.value[o + 1] ?? null
      const pool = res.value[o + 2] ?? null
      const view: MarketView = {
        marketId: id,
        market: a.market,
        reserve: reserveFromAccount(res.value[o] ?? null, at),
        authorityShares: authority ? decodeLpPosition(authority.data).shares : null,
        pool: pool ? decodeMarketAccount(pool) : null,
      }
      if (opts.withGameMarket) {
        const gm = res.value[o + 3] ?? null
        view.gm = gm ? decodeGameMarket(gm, program.programId) : null
      }
      markets.set(a.market.toBase58(), view)
    }
  }
  return { chainTime: chainTime as number, slot: Number.isFinite(slot) ? slot : 0, markets }
}

/** The YES price of a view's pool at `t`, or null. */
export function priceOf(view: Pick<MarketView, 'pool'>, t: number): number | null {
  return view.pool ? liveMarket(view.pool, t).price : null
}

/** The amount of an SPL token account (0 for an absent one). */
export function tokenAmount(info: Pick<AccountInfo<Uint8Array>, 'data'> | null): bigint {
  if (!info || info.data.length < 72) return 0n
  return Buffer.from(info.data.buffer, info.data.byteOffset, info.data.byteLength).readBigUInt64LE(
    64,
  )
}

export const ataOf = (mint: PublicKey, owner: PublicKey) =>
  getAssociatedTokenAddressSync(mint, owner, true)

type TxConn = Pick<Connection, 'getTransaction'>

/**
 * `owner`'s balance change of `mint` in a confirmed transaction (post − pre), from its meta;
 * null when the transaction or its meta cannot be read.
 */
export async function tokenDelta(
  conn: TxConn,
  sig: string,
  owner: PublicKey,
  mint: PublicKey,
): Promise<bigint | null> {
  const tx = await conn.getTransaction(sig, {
    commitment: 'confirmed',
    maxSupportedTransactionVersion: 0,
  })
  if (!tx?.meta) return null
  return deltaOf(tx, owner.toBase58(), mint.toBase58())
}

export function deltaOf(tx: VersionedTransactionResponse, owner: string, mint: string): bigint {
  type Balance = { owner?: string; mint: string; uiTokenAmount: { amount: string } }
  const pick = (list: readonly Balance[] | null | undefined) =>
    (list ?? [])
      .filter((b) => b.owner === owner && b.mint === mint)
      .reduce((n, b) => n + BigInt(b.uiTokenAmount.amount), 0n)
  return pick(tx.meta?.postTokenBalances) - pick(tx.meta?.preTokenBalances)
}

type SigConn = Pick<
  Connection,
  'getSignatureStatuses' | 'getSignaturesForAddress' | 'getTransaction'
>

/**
 * The signature of a confirmed LP instruction by `lp` on its LpPosition: first among `tried`
 * (statuses, `err === null`), then among the PDA's newest 50 signatures, decoded. Null when none.
 */
export async function findLpSignature(
  conn: SigConn,
  p: {
    lpPosition: PublicKey
    lp: PublicKey
    name: 'deposit_liquidity' | 'withdraw_liquidity' | 'claim_lp_residuals'
    tried?: readonly string[]
  },
): Promise<{ signature: string; slot: number } | null> {
  const tried = p.tried ?? []
  if (tried.length > 0) {
    const res = await conn.getSignatureStatuses([...tried], { searchTransactionHistory: true })
    for (const [i, s] of res.value.entries()) {
      const sig = tried[i]
      if (sig && s && s.err === null && s.confirmationStatus !== 'processed')
        return { signature: sig, slot: s.slot }
    }
  }
  const list = await conn.getSignaturesForAddress(p.lpPosition, { limit: 50 }, 'confirmed')
  for (const s of list) {
    if (s.err !== null) continue
    const tx = await conn.getTransaction(s.signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    })
    if (tx && hasLpInstruction(tx, p.lp.toBase58(), p.name))
      return { signature: s.signature, slot: s.slot }
  }
  return null
}

/**
 * Every landed transaction among the newest 50 on `yesAta` (the user's YES ATA of `market`, which
 * every `claim_winnings` writes) with a top-level pm-AMM `claim_winnings` signed by `user` on
 * `market`, newest first. Throws on an RPC failure, and when a listed transaction cannot be read:
 * an unanswered lookup is never taken for "none".
 */
export async function findClaimSignatures(
  conn: Pick<Connection, 'getSignaturesForAddress' | 'getTransaction'>,
  p: { market: PublicKey; user: PublicKey; yesAta: PublicKey },
): Promise<string[]> {
  const list = await conn.getSignaturesForAddress(p.yesAta, { limit: 50 }, 'confirmed')
  const out: string[] = []
  for (const s of list) {
    if (s.err !== null) continue
    const tx = await conn.getTransaction(s.signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    })
    if (!tx) throw new Error(`transaction ${s.signature} is listed but unread`)
    if (hasClaimWinnings(tx, p.user.toBase58(), p.market.toBase58())) out.push(s.signature)
  }
  return out
}

function hasClaimWinnings(tx: VersionedTransactionResponse, user: string, market: string) {
  if (tx.meta?.err) return false
  const msg = tx.transaction.message
  const keys = msg.staticAccountKeys
  return msg.compiledInstructions.some((ix) => {
    const programId = keys[ix.programIdIndex]
    if (!programId?.equals(PM_AMM_PROGRAM_ID)) return false
    if (pmAmmInstructionName(ix.data) !== 'claimWinnings') return false
    // payoutKeys: [user (signer), market, ...].
    const signer = keys[ix.accountKeyIndexes[0] ?? -1]
    const on = keys[ix.accountKeyIndexes[1] ?? -1]
    return signer?.toBase58() === user && on?.toBase58() === market
  })
}

function hasLpInstruction(tx: VersionedTransactionResponse, lp: string, name: string): boolean {
  if (tx.meta?.err) return false
  const msg = tx.transaction.message
  const keys = msg.staticAccountKeys
  return msg.compiledInstructions.some((ix) => {
    const programId = keys[ix.programIdIndex]
    const signer = keys[ix.accountKeyIndexes[0] ?? -1]
    if (!programId || !signer || signer.toBase58() !== lp) return false
    return lpInstructionName({ programId, data: ix.data }) === name
  })
}
