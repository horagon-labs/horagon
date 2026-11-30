// What the server reads on chain itself, through the RPC, instead of taking the API's word: the
// swaps of a market with the wallet that signed each one, and SPL token balances. `Rpc` is the
// slice of web3.js `Connection` the tools use, so a test can hand in a mocked one.
import {
  deriveNoMint,
  deriveYesMint,
  isBotMemoInstruction,
  PM_AMM_PROGRAM_ID,
  pmAmmInstructionName,
  SWAP_DIRECTIONS,
  type SwapDirection,
} from '@horagon/sdk'
import type {
  Connection,
  PublicKey,
  TokenBalance,
  VersionedTransactionResponse,
} from '@solana/web3.js'

export type Rpc = Pick<
  Connection,
  | 'getAccountInfo'
  | 'getMultipleAccountsInfo'
  | 'getSignaturesForAddress'
  | 'getTransaction'
  | 'simulateTransaction'
  | 'getLatestBlockhash'
  | 'sendRawTransaction'
  | 'confirmTransaction'
  | 'getGenesisHash'
>

/** One swap on a market, as the chain recorded it. Raw amounts have 6 decimals. */
export interface ChainSwap {
  signature: string
  slot: number
  blockTime: number
  /** The swap's first account: the wallet that signed it (not the sponsor that paid the fee). */
  wallet: string
  direction: SwapDirection
  amountInRaw: bigint
  /** The wallet's mUSDC, YES and NO change across the transaction. */
  usdcDeltaRaw: bigint
  yesDeltaRaw: bigint
  noDeltaRaw: bigint
  /** The transaction carries the top-level `horagon:bot` memo. */
  botMemo: boolean
}

const MAX_SIGNATURE_PAGES = 20
/**
 * The public devnet RPC limits getTransaction per caller: measured 2026-11-30, 10 calls in a
 * burst, then about one a second (a batch counts each call). So the reads go one at a time, the
 * first BURST at once and the rest PACE_MS apart, and a 429 waits and asks again. Set
 * HORAGON_RPC_URL to a private devnet RPC for faster reads.
 */
const BURST = 8
const PACE_MS = 1_050
const RATE_LIMIT_WAITS_MS = [1_500, 3_000, 6_000, 12_000]

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const isRateLimited = (err: unknown) =>
  err instanceof Error && /(^|\D)429(\D|$)|too many requests/i.test(err.message)

/** Confirmed transactions never change: each one is read once per server process. */
const txCache = new Map<string, VersionedTransactionResponse>()
const TX_CACHE_MAX = 20_000

/** One call, asked again after a rate limit; any other failure is thrown as it is. */
export async function withRateLimitRetry<T>(
  f: () => Promise<T>,
  waits: readonly number[] = RATE_LIMIT_WAITS_MS,
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f()
    } catch (err) {
      const wait = waits[i]
      if (wait === undefined || !isRateLimited(err)) throw err
      await sleep(wait)
    }
  }
}

/** Every successful signature that touched `address`, oldest first. */
export async function signaturesOf(
  rpc: Rpc,
  address: PublicKey,
): Promise<Array<{ signature: string; blockTime: number | null }>> {
  const out: Array<{ signature: string; blockTime: number | null }> = []
  let before: string | undefined
  for (let page = 0; page < MAX_SIGNATURE_PAGES; page++) {
    const batch = await rpc.getSignaturesForAddress(
      address,
      { limit: 1000, ...(before ? { before } : {}) },
      'confirmed',
    )
    for (const s of batch) {
      if (s.err === null) out.push({ signature: s.signature, blockTime: s.blockTime ?? null })
    }
    if (batch.length < 1000) break
    before = batch.at(-1)?.signature
  }
  return out.reverse()
}

function held(list: TokenBalance[] | null | undefined, owner: string, mint: string): bigint {
  return (list ?? [])
    .filter((b) => b.owner === owner && b.mint === mint)
    .reduce((n, b) => n + BigInt(b.uiTokenAmount.amount), 0n)
}

function delta(tx: VersionedTransactionResponse, owner: string, mint: string): bigint {
  return (
    held(tx.meta?.postTokenBalances, owner, mint) - held(tx.meta?.preTokenBalances, owner, mint)
  )
}

/** The top-level pm-AMM swaps on `market` in one confirmed transaction. */
export function decodeSwaps(
  signature: string,
  tx: VersionedTransactionResponse,
  market: PublicKey,
  collateralMint: string,
): ChainSwap[] {
  if (!tx.meta || tx.meta.err || tx.blockTime === null || tx.blockTime === undefined) return []
  const msg = tx.transaction.message
  const keys = msg.getAccountKeys(
    tx.meta.loadedAddresses ? { accountKeysFromLookups: tx.meta.loadedAddresses } : undefined,
  )
  const botMemo = msg.compiledInstructions.some((ix) => {
    const program = keys.get(ix.programIdIndex)
    return (
      program !== undefined && isBotMemoInstruction(program, ix.accountKeyIndexes.length, ix.data)
    )
  })
  const yesMint = deriveYesMint(market).toBase58()
  const noMint = deriveNoMint(market).toBase58()
  const out: ChainSwap[] = []
  for (const ix of msg.compiledInstructions) {
    const program = keys.get(ix.programIdIndex)
    if (!program?.equals(PM_AMM_PROGRAM_ID)) continue
    if (pmAmmInstructionName(ix.data) !== 'swap' || ix.data.length < 25) continue
    const user = keys.get(ix.accountKeyIndexes[0] ?? -1)
    const swapMarket = keys.get(ix.accountKeyIndexes[1] ?? -1)
    if (!user || !swapMarket?.equals(market)) continue
    const direction = SWAP_DIRECTIONS[ix.data[8] as number]
    if (!direction) continue
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength)
    const wallet = user.toBase58()
    out.push({
      signature,
      slot: tx.slot,
      blockTime: tx.blockTime,
      wallet,
      direction,
      amountInRaw: view.getBigUint64(9, true),
      usdcDeltaRaw: delta(tx, wallet, collateralMint),
      yesDeltaRaw: delta(tx, wallet, yesMint),
      noDeltaRaw: delta(tx, wallet, noMint),
      botMemo,
    })
  }
  return out
}

export interface SwapReadOptions {
  /** Only transactions with a block time in [from, to] (unix seconds) are read. */
  from?: number
  to?: number
  /** Called after each transaction read: (done, total). */
  onProgress?: (done: number, total: number) => void
  /** Between paced reads (tests pass 0). */
  paceMs?: number
  waitsMs?: readonly number[]
}

/** Every swap on `market`, oldest first, read from the chain transaction by transaction. */
export async function marketSwaps(
  rpc: Rpc,
  market: PublicKey,
  collateralMint: string,
  opts: SwapReadOptions = {},
): Promise<{ swaps: ChainSwap[]; transactions: number; read: number; unreadable: string[] }> {
  const all = await signaturesOf(rpc, market)
  const lo = opts.from ?? Number.NEGATIVE_INFINITY
  const hi = opts.to ?? Number.POSITIVE_INFINITY
  const sigs = all.filter((s) => s.blockTime === null || (s.blockTime >= lo && s.blockTime <= hi))
  const pace = opts.paceMs ?? PACE_MS
  const unreadable: string[] = []
  const swaps: ChainSwap[] = []
  let fetched = 0
  for (const [i, s] of sigs.entries()) {
    let tx = txCache.get(s.signature) ?? null
    if (!tx) {
      if (fetched >= BURST && pace > 0) await sleep(pace)
      fetched++
      tx = await withRateLimitRetry(
        () =>
          rpc.getTransaction(s.signature, {
            commitment: 'confirmed',
            maxSupportedTransactionVersion: 0,
          }),
        opts.waitsMs,
      )
      if (tx) {
        if (txCache.size >= TX_CACHE_MAX) txCache.clear()
        txCache.set(s.signature, tx)
      }
    }
    if (tx) swaps.push(...decodeSwaps(s.signature, tx, market, collateralMint))
    else unreadable.push(s.signature)
    opts.onProgress?.(i + 1, sigs.length)
  }
  swaps.sort((a, b) => a.blockTime - b.blockTime || a.slot - b.slot)
  return { swaps, transactions: all.length, read: sigs.length, unreadable }
}

/** Forget every cached transaction (tests). */
export function clearTxCache(): void {
  txCache.clear()
}

/** The amount of an SPL token account's data (offset 64, u64 LE); null for no account. */
export function tokenAmount(data: Uint8Array | null | undefined): bigint | null {
  if (!data || data.length < 72) return null
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true)
}
