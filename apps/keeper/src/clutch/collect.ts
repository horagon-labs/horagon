// What the reserve collects, and when (docs/clutch-window.md 6.2). A withdraw pays YES and NO
// tokens; `redeem_pair` turns matched pairs back into mUSDC at any time; after the market
// resolves, a full withdraw (which auto-claims residuals) or else `claim_lp_residuals` (when the
// LpPosition is still there), never both in one transaction, then `claim_winnings` pay the rest.
// `collected_usdc` is read from the transactions' meta after they confirm: nothing is predicted.
// Runs on the runner, never inside the tick.
import { type ClutchRow, logOps, updateClutch } from '@horagon/db'
import {
  buildClaimLpResidualsIx,
  buildClaimWinningsIx,
  buildRedeemPairIx,
  buildWithdrawLiquidityIx,
  decodeLpPosition,
  decodeMarketAccount,
  errorSummary,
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

/**
 * What one collect transaction after resolution claims, besides `claim_winnings`:
 * - `withdraw`: every reserve share; a full withdraw closes the LpPosition and auto-claims its
 *   residuals (docs/spikes.md S1), so `claim_lp_residuals` never rides with it (3012 otherwise).
 * - `residuals`: `claim_lp_residuals` on an LpPosition that is still there (a withdraw refused
 *   after end_ts, or no shares left), as the Horagon program's own `recycle` does.
 * - `winnings`: the winning tokens alone.
 */
export type CollectStep = 'withdraw' | 'residuals' | 'winnings'

/** The collect transaction after resolution: ATAs, then the step's claim, then claim_winnings. */
export function collectInstructions(
  d: Pick<ClutchDeps, 'program' | 'attestor'>,
  marketId: bigint,
  h: Pick<Holdings, 'lpShares'>,
  step: CollectStep,
): TransactionInstruction[] {
  const a = d.program.addresses(marketId)
  const me = d.attestor.publicKey
  const mint = d.program.collateralMint
  const out: TransactionInstruction[] = [mint, a.yesMint, a.noMint].map((m) =>
    createAssociatedTokenAccountIdempotentInstruction(me, ataOf(m, me), me, m),
  )
  if (step === 'withdraw' && h.lpShares !== null && h.lpShares > 0n)
    out.push(
      buildWithdrawLiquidityIx({
        signer: me,
        market: a.market,
        collateralMint: mint,
        shares: h.lpShares,
      }),
    )
  if (step === 'residuals' && h.lpShares !== null)
    out.push(buildClaimLpResidualsIx({ signer: me, market: a.market }))
  out.push(buildClaimWinningsIx({ user: me, market: a.market, collateralMint: mint }))
  return out
}

/** The steps to try, in order: each one runs only when the one before it failed on chain. */
export function collectPlan(h: Pick<Holdings, 'lpShares'>): CollectStep[] {
  if (h.lpShares === null) return ['winnings']
  if (h.lpShares > 0n) return ['withdraw', 'residuals', 'winnings']
  return ['residuals', 'winnings']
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
  const res = await sendPlan(d, row, marketId, h)
  const got = res.signature ? await tokenDelta(d.sender.connection, res.signature, me, mint) : null
  await settle(d, row, res.signature, got ?? 0n)
  return 'collected'
}

/**
 * Sends the plan's steps one after the other until one lands. A step that fails on chain moves to
 * the next one; `residuals` moves on only on NoResidualsToClaim (6011). The last failure throws.
 */
async function sendPlan(d: ClutchDeps, row: ClutchRow, marketId: bigint, h: Holdings) {
  const steps = collectPlan(h)
  for (const [i, step] of steps.entries()) {
    try {
      return await d.sender.send({
        label: `clutch-collect ${row.gameId}`,
        instructions: collectInstructions(d, marketId, h, step),
        computeUnits: HEAVY_IX_COMPUTE_UNITS,
        priorityMicroLamports: d.priority.normal,
      })
    } catch (err) {
      const last = i === steps.length - 1
      const next =
        err instanceof ProgramFailure && (step !== 'residuals' || err.code === NO_RESIDUALS)
      if (last || !next) throw err
      d.log.info(
        { gameId: row.gameId, step, error: errorSummary(err).message },
        'clutch collect step refused; trying the next one',
      )
    }
  }
  throw new Error('clutch collect: no step to send')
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
