// How much a call sends: the largest amount, within what the caps and the balance allow, whose
// swap keeps the side's own price at or under the call's maxPrice. Found by bisection on the
// SDK's quoteSwap, the same quote the program executes (the reference agent sizes its swaps
// the same way; this is the kit's own code).
import { type PoolState, quoteSwap, type SwapQuote } from '@horagon/sdk'

export type BuyDirection = 'usdcToYes' | 'usdcToNo'

export const directionOf = (side: 'home' | 'away'): BuyDirection =>
  side === 'home' ? 'usdcToYes' : 'usdcToNo'

/** The side's own price from a YES price. */
export const sidePrice = (side: 'home' | 'away', yes: number) => (side === 'home' ? yes : 1 - yes)

export interface SizeInput {
  pool: PoolState
  side: 'home' | 'away'
  /** The most raw mUSDC the call may send (caps and balance applied). */
  maxRaw: bigint
  /** The least raw mUSDC worth sending. */
  minRaw: bigint
  maxPrice?: number
  now: number
  slippageBps: number
}

export type Sized =
  | { ok: true; amountIn: bigint; quote: SwapQuote }
  | { ok: false; reason: 'below-min' | 'max-price' | 'unquotable' }

export function sizeBuy(s: SizeInput): Sized {
  if (s.maxRaw < s.minRaw) return { ok: false, reason: 'below-min' }
  const direction = directionOf(s.side)
  const quote = (amountIn: bigint): SwapQuote | null => {
    try {
      return quoteSwap({
        pool: s.pool,
        direction,
        amountIn,
        now: s.now,
        slippageBps: s.slippageBps,
      })
    } catch {
      // Too large for the pool, or too small to fill: no price there.
      return null
    }
  }
  const fits = (q: SwapQuote | null): q is SwapQuote =>
    q !== null && (s.maxPrice === undefined || sidePrice(s.side, q.priceAfter) <= s.maxPrice)
  const atMax = quote(s.maxRaw)
  if (fits(atMax)) return { ok: true, amountIn: s.maxRaw, quote: atMax }
  if (s.maxPrice === undefined) return { ok: false, reason: 'unquotable' }
  // The price after a buy rises with its size: find the largest amount that still fits.
  let lo = 0n
  let loQuote: SwapQuote | null = null
  let hi = s.maxRaw
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n
    const q = quote(mid)
    if (fits(q)) {
      lo = mid
      loQuote = q
    } else {
      hi = mid
    }
  }
  if (loQuote === null || lo < s.minRaw) return { ok: false, reason: 'max-price' }
  return { ok: true, amountIn: lo, quote: loQuote }
}
