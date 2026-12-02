// What the reserve collects, and when (docs/clutch-window.md 6.2). A withdraw pays YES and NO
// tokens; `redeem_pair` turns matched pairs back into mUSDC at any time; after the market
// resolves, `claim_lp_residuals` (when the LpPosition is still there: a withdraw after `finalize`
// fails 6000, measured) and then `claim_winnings` pay the rest. `collected_usdc` is read from the
// transactions' meta after they confirm: nothing is predicted. Runs on the runner, never inside
// the tick.
import { type ClutchRow, logOps, updateClutch } from '@horagon/db'
import {
  buildClaimLpResidualsIx,
  buildClaimWinningsIx,
  buildRedeemPairIx,
  decodeLpPosition,
  decodeMarketAccount,
  errorSummary,
  HEAVY_IX_COMPUTE_UNITS,
  lpPositionAddress,
} from '@horagon/sdk'
import { createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token'
import type { TransactionInstruction } from '@solana/web3.js'
import { ProgramFailure, type SendResult } from '../executor'
import { ataOf, findClaimSignatures, tokenAmount, tokenDelta } from './chain'
import type { ClutchDeps } from './reserve'

/** pm-AMM NoResidualsToClaim: `claim_lp_residuals` with nothing pending (measured). */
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
 * - `residuals`: `claim_lp_residuals` on an LpPosition that is still there (a withdraw refused
 *   after resolution), as the Horagon program's own `recycle` does. Past end_ts accrual has
 *   released the pool to its LPs as residuals, so this pays everything the shares were worth.
 *   A withdraw never rides here: after `finalize` it always fails 6000 MarketAlreadyResolved.
 * - `winnings`: the winning tokens alone.
 */
export type CollectStep = 'residuals' | 'winnings'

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
  if (step === 'residuals' && h.lpShares !== null)
    out.push(buildClaimLpResidualsIx({ signer: me, market: a.market }))
  out.push(buildClaimWinningsIx({ user: me, market: a.market, collateralMint: mint }))
  return out
}

/** The steps to try, in order: each one runs only when the one before it failed on chain. */
export function collectPlan(h: Pick<Holdings, 'lpShares'>): CollectStep[] {
  return h.lpShares === null ? ['winnings'] : ['residuals', 'winnings']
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
  // Nothing pending and no token held (no LpPosition, or 6011 on its residuals): an earlier
  // collect may have landed without being recorded (a lost confirmation, a crash).
  const nothing = async (): Promise<'nothing'> => {
    const earlier = await unrecorded(d, marketId)
    d.log.warn(
      { gameId: row.gameId, earlier: earlier.sigs },
      'clutch collect: nothing left to claim',
    )
    await settle(d, row, earlier.sigs[0] ?? null, earlier.got)
    return 'nothing'
  }
  if (h.lpShares === null && h.yes === 0n && h.no === 0n) return nothing()
  const res = await sendPlan(d, row, marketId, h)
  if (res === 'nothing') return nothing()
  const got = res.signature ? await tokenDelta(d.sender.connection, res.signature, me, mint) : null
  // Landed but its meta unread: the row stays `withdrawn`, and the next pass finds no token
  // left and counts this transaction through `unrecorded`, instead of settling it at 0.
  if (got === null) throw new Error(`clutch collect: the meta of ${res.signature} is unread`)
  await settle(d, row, res.signature, got)
  return 'collected'
}

/**
 * Sends the plan's steps one after the other until one lands. `residuals` moves on to `winnings`
 * only on NoResidualsToClaim (6011), and with no YES or NO held there is nothing for `winnings`
 * either (`claim_winnings` with no tokens fails 6006): 'nothing'. The last failure throws.
 */
async function sendPlan(
  d: ClutchDeps,
  row: ClutchRow,
  marketId: bigint,
  h: Holdings,
): Promise<SendResult | 'nothing'> {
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
      const none =
        err instanceof ProgramFailure && err.program === 'pm-amm' && err.code === NO_RESIDUALS
      if (step === 'residuals' && none && h.yes === 0n && h.no === 0n) return 'nothing'
      const next = err instanceof ProgramFailure && (step !== 'residuals' || none)
      if (last || !next) throw err
      d.log.info(
        { gameId: row.gameId, step, error: errorSummary(err).message },
        'clutch collect step refused; trying the next one',
      )
    }
  }
  throw new Error('clutch collect: no step to send')
}

/**
 * The mUSDC of collects that landed without being recorded: every landed `claim_winnings` by the
 * wallet on this market (every collect transaction carries one, the residuals step too), counted
 * from its meta, newest signature first. A recorded collect settles its row, so none of these was
 * counted before. Throws when the chain does not answer, or a found transaction's meta is
 * unread: the row stays `withdrawn`, the next pass retries, and `clutch-collect-stuck` pages if
 * it keeps failing. Settling on a failed lookup would lose that mUSDC from the books for good.
 */
async function unrecorded(
  d: ClutchDeps,
  marketId: bigint,
): Promise<{ sigs: string[]; got: bigint }> {
  const a = d.program.addresses(marketId)
  const me = d.attestor.publicKey
  const conn = d.sender.connection
  const sigs = await findClaimSignatures(conn, {
    market: a.market,
    user: me,
    yesAta: ataOf(a.yesMint, me),
  })
  let got = 0n
  for (const sig of sigs) {
    const delta = await tokenDelta(conn, sig, me, d.program.collateralMint)
    if (delta === null) throw new Error(`clutch collect: the meta of ${sig} is unread`)
    got += delta
  }
  return { sigs, got }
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
