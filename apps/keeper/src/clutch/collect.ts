// What the reserve collects, and when (docs/clutch-window.md 6.2). A withdraw pays YES and NO
// tokens; `redeem_pair` turns matched pairs back into mUSDC at any time; after the market
// resolves, `claim_lp_residuals` (when the LpPosition is still there) and `claim_winnings` pay the
// rest. `collected_usdc` is read from the transactions' meta after they confirm: nothing is
// predicted. Runs on the runner, never inside the tick.
import { type ClutchRow, logOps, updateClutch } from '@horagon/db'
import {
  buildClaimLpResidualsIx,
  buildClaimWinningsIx,
  buildRedeemPairIx,
  buildWithdrawLiquidityIx,
  decodeLpPosition,
  decodeMarketAccount,
  HEAVY_IX_COMPUTE_UNITS,
  lpPositionAddress,
} from '@horagon/sdk'
import { createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token'
import type { TransactionInstruction } from '@solana/web3.js'
import { ProgramFailure } from '../executor'
import { ataOf, tokenAmount, tokenDelta } from './chain'
import type { ClutchDeps } from './reserve'

const NO_RESIDUALS = 6011

export type CollectOutcome = 'redeemed' | 'waiting' | 'collected' | 'nothing'

interface Holdings {
  resolved: boolean
  lpShares: bigint | null
  yes: bigint
  no: bigint
}

async function holdings(d: ClutchDeps, marketId: bigint): Promise<Holdings> {
  const a = d.program.addresses(marketId)
  const me = d.attestor.publicKey
  const [pool, lp, yes, no] = await d.sender.connection.getMultipleAccountsInfo(
    [a.market, lpPositionAddress(a.market, me), ataOf(a.yesMint, me), ataOf(a.noMint, me)],
    'confirmed',
  )
  if (!pool) throw new Error('pm-AMM market unread')
  return {
    resolved: decodeMarketAccount(pool).resolved,
    lpShares: lp ? decodeLpPosition(lp.data).shares : null,
    yes: tokenAmount(yes ?? null),
    no: tokenAmount(no ?? null),
  }
}

/** The collect transaction after resolution: ATAs, withdraw?, claim_lp_residuals?, claim_winnings. */
export function collectInstructions(
  d: Pick<ClutchDeps, 'program' | 'attestor'>,
  marketId: bigint,
  h: Pick<Holdings, 'lpShares'>,
  residuals: boolean,
): TransactionInstruction[] {
  const a = d.program.addresses(marketId)
  const me = d.attestor.publicKey
  const mint = d.program.collateralMint
  const out: TransactionInstruction[] = [mint, a.yesMint, a.noMint].map((m) =>
    createAssociatedTokenAccountIdempotentInstruction(me, ataOf(m, me), me, m),
  )
  if (h.lpShares !== null && h.lpShares > 0n)
    out.push(
      buildWithdrawLiquidityIx({
        signer: me,
        market: a.market,
        collateralMint: mint,
        shares: h.lpShares,
      }),
    )
  if (h.lpShares !== null && residuals)
    out.push(buildClaimLpResidualsIx({ signer: me, market: a.market }))
  out.push(buildClaimWinningsIx({ user: me, market: a.market, collateralMint: mint }))
  return out
}

/** One collect step for a withdrawn row: redeem pairs before resolution, claim after it. */
export async function collectReserve(
  d: ClutchDeps,
  row: ClutchRow,
  marketId: bigint,
): Promise<CollectOutcome> {
  const a = d.program.addresses(marketId)
  const me = d.attestor.publicKey
  const mint = d.program.collateralMint
  const h = await holdings(d, marketId)
  if (!h.resolved) {
    let pairs = h.yes
    if (h.no < pairs) pairs = h.no
    if (row.redeemSig || pairs <= 0n) return 'waiting'
    const res = await d.sender.send({
      label: `clutch-redeem ${row.gameId}`,
      instructions: [
        createAssociatedTokenAccountIdempotentInstruction(me, ataOf(mint, me), me, mint),
        buildRedeemPairIx({ user: me, market: a.market, collateralMint: mint, amount: pairs }),
      ],
      computeUnits: 200_000,
      priorityMicroLamports: d.priority.normal,
    })
    const got = res.signature
      ? await tokenDelta(d.sender.connection, res.signature, me, mint)
      : null
    await updateClutch(d.db, row.market, {
      redeemSig: res.signature,
      collectedUsdc: (row.collectedUsdc ?? 0n) + (got ?? 0n),
    })
    return 'redeemed'
  }
  if (h.lpShares === null && h.yes === 0n && h.no === 0n) {
    await settle(d, row, null, 0n)
    return 'nothing'
  }
  const send = (residuals: boolean) =>
    d.sender.send({
      label: `clutch-collect ${row.gameId}`,
      instructions: collectInstructions(d, marketId, h, residuals),
      computeUnits: HEAVY_IX_COMPUTE_UNITS,
      priorityMicroLamports: d.priority.normal,
    })
  let res: Awaited<ReturnType<typeof send>>
  try {
    res = await send(true)
  } catch (err) {
    if (!(err instanceof ProgramFailure && err.code === NO_RESIDUALS && h.lpShares !== null))
      throw err
    res = await send(false)
  }
  const got = res.signature ? await tokenDelta(d.sender.connection, res.signature, me, mint) : null
  await settle(d, row, res.signature, got ?? 0n)
  return 'collected'
}

async function settle(
  d: ClutchDeps,
  row: ClutchRow,
  sig: string | null,
  got: bigint,
): Promise<void> {
  const total = (row.collectedUsdc ?? 0n) + got
  await updateClutch(d.db, row.market, {
    state: 'collected',
    collectSig: sig,
    collectedUsdc: total,
    collectedAt: new Date(),
    settledAt: new Date(),
  })
  await logOps(d.db, {
    actor: 'keeper',
    action: 'clutch-collect',
    gameId: row.gameId,
    market: row.market,
    sig,
    detail: { collected: total.toString(), spent: row.spentUsdc?.toString() ?? null },
  })
}
