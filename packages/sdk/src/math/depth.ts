// The Clutch Window's depth measure (docs/clutch-window.md 8.3): how far a fixed buy moves the
// price, from on-chain pool state, and the same pool after a deposit at the same price. Before
// and after are taken at one `now`, so the pool's time decay is never mistaken for the deposit.
import { isHoragonError } from '../errors'
import {
  lEffective,
  PRICE_MAX,
  PRICE_MIN,
  priceFromReserves,
  reservesFromPrice,
  xyFromU,
} from './curve'
import { cdfInv } from './normal'
import { quoteSwap } from './quote'
import { effectiveTime, type PoolState, rescaleReserves } from './rescale'

/** 10 mUSDC, the default probe. */
export const DEPTH_PROBE_RAW = 10_000_000n

export interface Depth {
  /** L_eff at `now`: L_0 * sqrt(T - now). */
  lEff: number
  /** Price impact, in basis points of probability, of buying the probe of YES, then of NO. */
  impactYesBps: number
  impactNoBps: number
  /** The larger of the two: what a fan pays at worst, fee included. */
  impactBps: number
}

/** Price impact of buying `probeRaw` of each side at `now`; null when the pool cannot quote. */
export function depthOf(pool: PoolState, now: number, probeRaw = DEPTH_PROBE_RAW): Depth | null {
  try {
    const t = effectiveTime(now, pool.lastAccrualTs)
    const yes = quoteSwap({ pool, direction: 'usdcToYes', amountIn: probeRaw, now: t })
    const no = quoteSwap({ pool, direction: 'usdcToNo', amountIn: probeRaw, now: t })
    return {
      lEff: lEffective(pool.lZero, pool.endTs - t),
      impactYesBps: yes.priceImpactBps,
      impactNoBps: no.priceImpactBps,
      impactBps: Math.max(yes.priceImpactBps, no.priceImpactBps),
    }
  } catch (e) {
    if (isHoragonError(e)) return null
    throw e
  }
}

/**
 * The pool after a deposit of `amount` raw collateral at `now`, the way deposit_liquidity adds
 * it: `L_eff += amount / max(cX, cY)` at the current price, which does not move. Null for an
 * empty, resolved or expired pool: a deposit there is a first deposit (a bootstrap at the initial
 * price), which this never models.
 */
export function withDeposit(pool: PoolState, amount: bigint, now: number): PoolState | null {
  if (amount <= 0n || pool.resolved || !pool.hasLiquidity || pool.lZero <= 0) return null
  const t = effectiveTime(now, pool.lastAccrualTs)
  const remaining = pool.endTs - t
  if (remaining <= 0) return null
  const lEff = lEffective(pool.lZero, remaining)
  const reserves = rescaleReserves(pool, t)
  const raw = priceFromReserves(reserves.x, reserves.y, lEff)
  const price = Math.min(PRICE_MAX, Math.max(PRICE_MIN, raw))
  const unit = xyFromU(cdfInv(price), 1)
  const cMax = Math.max(unit.x, unit.y)
  if (!(cMax > 0)) return null
  const lEffAfter = lEff + Number(amount) / cMax
  const after = reservesFromPrice(price, lEffAfter)
  return {
    ...pool,
    lZero: lEffAfter / Math.sqrt(remaining),
    reserveYes: after.x,
    reserveNo: after.y,
    lastAccrualTs: t,
  }
}
