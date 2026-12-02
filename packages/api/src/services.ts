// The work behind each route, free of HTTP: quote, build trade and claim transactions, read
// transaction status and positions. Routes only parse, call one of these and serialize.

import { Buffer } from 'node:buffer'
import {
  getMarket,
  latestPrices,
  type MarketRow,
  marketsByPubkeys,
  walletActivity,
} from '@horagon/db'
import {
  type AtaSpec,
  ataAddress,
  buildClaimTransactions,
  buildTradeTransaction,
  effectiveTime,
  formatAmount,
  fromProgramError,
  type MarketAccount,
  type Position,
  parseAmount,
  type Quote,
  type QuoteRequest,
  quoteSwap,
  type SwapQuote,
  swapDirectionFor,
  type TradeBuildRequest,
  type TxStatus,
  toPoolState,
  tradeAtas,
} from '@horagon/sdk'
import { PublicKey, type VersionedTransaction } from '@solana/web3.js'
import { type ChainReader, rawProgramFailure, rpc, tokenAmount } from './chain'
import type { ApiDeps } from './deps'
import { aggregatePositions } from './positions'
import { ApiError } from './problem'

/** A blockhash from `getLatestBlockhash` stays valid ~60-90 s; report the safe end. */
const BLOCKHASH_LIFETIME_MS = 60_000

export interface Ctx {
  deps: ApiDeps
  chain: ChainReader
}

/** The DB row (proof it is a Horagon market) and the live account, or NOT_FOUND. */
export async function horagonMarket(
  ctx: Ctx,
  pubkey: string,
): Promise<{ row: MarketRow; account: MarketAccount }> {
  const row = await getMarket(ctx.deps.db, pubkey)
  if (!row) throw new ApiError('NOT_FOUND', `${pubkey} is not a Horagon market`)
  return { row, account: await ctx.chain.market(new PublicKey(pubkey)) }
}

/**
 * `authorityShares`: the LP shares of the market's authority (Horagon's Authority PDA). A halt
 * withdraws them all and closes the LpPosition, so a pool left with only other liquidity (the
 * Clutch Window's team reserve, in the seconds before it leaves) is halted, never quoted.
 */
function assertTradable(
  row: MarketRow,
  account: MarketAccount,
  now: number,
  authorityShares: bigint,
): void {
  if (account.resolved || now >= account.endTs) {
    throw new ApiError('MARKET_CLOSED', 'This market no longer accepts trades')
  }
  if (row.status === 'halted' || account.totalLpShares === 0n || authorityShares === 0n) {
    throw new ApiError('MARKET_HALTED', 'Trading on this market is halted')
  }
}

export function toQuoteWire(q: SwapQuote, now: number): Quote {
  return {
    direction: q.direction,
    amountIn: formatAmount(q.amountIn),
    amountOut: formatAmount(q.amountOut),
    minOut: formatAmount(q.minOut),
    feeUsdc: formatAmount(q.fee),
    avgPrice: q.avgPrice,
    priceBefore: q.priceBefore,
    priceAfter: q.priceAfter,
    priceImpactBps: q.priceImpactBps,
    now,
  }
}

export async function quote(ctx: Ctx, req: QuoteRequest) {
  const row = await getMarket(ctx.deps.db, req.market)
  if (!row) throw new ApiError('NOT_FOUND', `${req.market} is not a Horagon market`)
  // The market and the Authority's LpPosition in parallel: a Horagon market's pm-AMM authority
  // is the program's Authority PDA, so the address is known before the market is read.
  const market = new PublicKey(req.market)
  const [account, shares] = await Promise.all([
    ctx.chain.market(market),
    ctx.chain.lpShares(market, ctx.deps.program.authority),
  ])
  // The same effective time quoteSwap uses, so the answer's `now` and its numbers agree.
  const now = effectiveTime(ctx.deps.now(), account.lastAccrualTs)
  assertTradable(row, account, now, shares)
  const q = quoteSwap({
    pool: toPoolState(account),
    direction: swapDirectionFor(req.side, req.action),
    amountIn: parseAmount(req.amount),
    now,
    ...(req.slippageBps === undefined ? {} : { slippageBps: req.slippageBps }),
  })
  return { q, row, account, now }
}

function base64(tx: VersionedTransaction): string {
  return Buffer.from(tx.serialize()).toString('base64')
}

export async function buildTrade(ctx: Ctx, req: TradeBuildRequest) {
  const { q, account, now } = await quote(ctx, req)
  const user = new PublicKey(req.wallet)
  const sponsored = req.sponsored ?? true
  const sponsor = ctx.deps.sponsor?.keypair.publicKey
  if (sponsored && !sponsor) {
    throw new ApiError('SPONSOR_REJECTED', 'Sponsored trades are off; send with sponsored: false')
  }
  const feePayer = sponsored && sponsor ? sponsor : user
  const market = new PublicKey(req.market)
  const atas = tradeAtas({
    user,
    market,
    collateralMint: account.collateralMint,
    authority: account.authority,
  })
  const infos = await ctx.chain.accounts(atas.map(ataAddress))
  // The user's own balance decides early whether the swap can succeed (better than a
  // simulation failure): mUSDC for a buy, the side's shares for a sell.
  const spendIndex = req.action === 'buy' ? 0 : req.side === 'home' ? 1 : 2
  const balance = tokenAmount(infos[spendIndex] ?? null)
  if (balance < q.amountIn) {
    throw new ApiError(
      'INSUFFICIENT_FUNDS',
      req.action === 'buy'
        ? `Wallet holds ${formatAmount(balance)} mUSDC, the trade needs ${formatAmount(q.amountIn)}`
        : `Wallet holds ${formatAmount(balance)} shares, the order sells ${formatAmount(q.amountIn)}`,
      req.action === 'buy' ? { hint: 'Get 1,000 mUSDC from the faucet, then retry.' } : {},
    )
  }
  const { blockhash } = await ctx.chain.blockhash()
  const tx = buildTradeTransaction({
    feePayer,
    recentBlockhash: blockhash,
    swap: {
      user,
      market,
      collateralMint: account.collateralMint,
      authority: account.authority,
      direction: q.direction,
      amountIn: q.amountIn,
      minOut: q.minOut,
    },
    createAtas: atas.filter((_, i) => !infos[i]),
    botMemo: req.client === 'bot',
  })
  return {
    tx: base64(tx),
    feePayer: feePayer.toBase58(),
    quote: toQuoteWire(q, now),
    expiresAt: Date.now() + BLOCKHASH_LIFETIME_MS,
  }
}

/** Every resolved market where the wallet holds winning tokens, as claim transactions. */
export async function buildClaims(ctx: Ctx, req: { wallet: string; sponsored?: boolean }) {
  const user = new PublicKey(req.wallet)
  const { trades, claims } = await walletActivity(ctx.deps.db, req.wallet)
  const keys = [...new Set([...trades, ...claims].map((r) => r.market))]
  const rows = (await marketsByPubkeys(ctx.deps.db, keys)).filter(
    (m) => m.status === 'finalized' || m.status === 'recycled',
  )
  if (rows.length === 0) return { txs: [], markets: [] }
  const accounts = await Promise.all(rows.map((m) => ctx.chain.market(new PublicKey(m.pubkey))))
  const candidates = rows
    .map((row, i) => ({ row, account: accounts[i] as MarketAccount }))
    .filter(({ account }) => account.resolved)
  // [YES ATA, NO ATA] per candidate; claim_winnings needs both to exist.
  const outcomeAtas = candidates.flatMap(({ account }) => [
    { owner: user, mint: account.yesMint },
    { owner: user, mint: account.noMint },
  ])
  const collateralMint = ctx.deps.collateralMint
  const [collateralInfo, ...outcomeInfos] = await ctx.chain.accounts([
    ataAddress({ owner: user, mint: collateralMint }),
    ...outcomeAtas.map(ataAddress),
  ])
  const claimable = candidates.flatMap(({ row, account }, i) => {
    const yes = outcomeInfos[2 * i] ?? null
    const no = outcomeInfos[2 * i + 1] ?? null
    const winning = account.winningSide === 1 ? yes : no
    if (tokenAmount(winning) === 0n) return []
    const missing = [yes, no].flatMap((info, j) =>
      info ? [] : [outcomeAtas[2 * i + j] as AtaSpec],
    )
    return [{ row, account, missing }]
  })
  if (claimable.length === 0) return { txs: [], markets: [] }
  const sponsored = req.sponsored ?? true
  const sponsor = ctx.deps.sponsor?.keypair.publicKey
  if (sponsored && !sponsor) {
    throw new ApiError('SPONSOR_REJECTED', 'Sponsored claims are off; send with sponsored: false')
  }
  const feePayer = sponsored && sponsor ? sponsor : user
  const { blockhash } = await ctx.chain.blockhash()
  // claim_winnings closes the YES and NO accounts itself and pays their rent to the user, the
  // sponsored ones included: that rent was counted as sponsor spend when the account was made
  // (sponsor/submit.ts), so nothing is owed back and no close follows the claim.
  const txs = buildClaimTransactions({
    user,
    feePayer,
    recentBlockhash: blockhash,
    markets: claimable.map(({ row, account, missing }) => ({
      market: new PublicKey(row.pubkey),
      collateralMint: account.collateralMint,
      createAtas: missing,
    })),
    ...(collateralInfo ? {} : { createCollateralAta: { owner: user, mint: collateralMint } }),
  })
  const expiresAt = Date.now() + BLOCKHASH_LIFETIME_MS
  return {
    txs: txs.map((tx) => ({ tx: base64(tx), feePayer: feePayer.toBase58(), expiresAt })),
    markets: claimable.map(({ row }) => row.pubkey),
  }
}

/** The most block times kept per connection: a slot's time never changes, so none goes stale. */
const BLOCK_TIMES_KEPT = 512
const blockTimes = new WeakMap<object, Map<number, number>>()

/**
 * Unix seconds of `slot`'s block (getBlockTime), or null when the chain has none for it yet or
 * the read fails: a status is never failed for want of its time. Times found are kept per
 * connection, so a client polling a landed signature costs one getBlockTime per slot.
 */
export async function blockTimeOf(ctx: Ctx, slot: number): Promise<number | null> {
  const conn = ctx.deps.connection
  let kept = blockTimes.get(conn)
  if (!kept) {
    kept = new Map()
    blockTimes.set(conn, kept)
  }
  const known = kept.get(slot)
  if (known !== undefined) return known
  const time = await conn.getBlockTime(slot).catch(() => null)
  if (typeof time !== 'number' || !Number.isInteger(time)) return null
  if (kept.size >= BLOCK_TIMES_KEPT) {
    const oldest = kept.keys().next().value
    if (oldest !== undefined) kept.delete(oldest)
  }
  kept.set(slot, time)
  return time
}

export async function txStatus(ctx: Ctx, signature: string): Promise<TxStatus> {
  const res = await rpc('getSignatureStatuses', () =>
    ctx.deps.connection.getSignatureStatuses([signature], { searchTransactionHistory: true }),
  )
  const s = res.value[0]
  if (!s) return { signature, status: 'unknown', slot: null, blockTime: null, error: null }
  if (s.err) {
    const e = fromProgramError(s.err)
    ctx.deps.log.warn({ raw: rawProgramFailure(s.err), code: e.code, sig: signature }, 'tx failed')
    return {
      signature,
      status: 'failed',
      slot: s.slot,
      blockTime: await blockTimeOf(ctx, s.slot),
      error: {
        code: e.code,
        message: e.message,
        hint: e.hint,
        ...(e.programCode === undefined ? {} : { programCode: e.programCode }),
      },
    }
  }
  const status =
    s.confirmationStatus === 'finalized'
      ? 'finalized'
      : s.confirmationStatus === 'confirmed'
        ? 'confirmed'
        : 'pending'
  // A processed slot can still be skipped: its time is given only once the slot is confirmed.
  const blockTime = status === 'pending' ? null : await blockTimeOf(ctx, s.slot)
  return { signature, status, slot: s.slot, blockTime, error: null }
}

/** The wallet's mUSDC, or null when the RPC is down (positions still come from the DB). */
export async function usdcBalanceOf(ctx: Ctx, wallet: string): Promise<string | null> {
  const ata = ataAddress({ owner: new PublicKey(wallet), mint: ctx.deps.collateralMint })
  try {
    const [info] = await ctx.chain.accounts([ata])
    return formatAmount(tokenAmount(info ?? null))
  } catch (err) {
    if (err instanceof ApiError && err.code === 'NETWORK') return null
    throw err
  }
}

export async function positionsFor(ctx: Ctx, wallet: string): Promise<Position[]> {
  const { trades, claims } = await walletActivity(ctx.deps.db, wallet)
  const keys = [...new Set([...trades, ...claims].map((r) => r.market))]
  const [markets, latest] = await Promise.all([
    marketsByPubkeys(ctx.deps.db, keys),
    latestPrices(ctx.deps.db, keys),
  ])
  const prices = new Map([...latest].map(([k, v]) => [k, v.price]))
  return aggregatePositions({ trades, claims, markets, prices })
}
