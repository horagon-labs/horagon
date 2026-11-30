// The receipt's words (first screen v2 §3.5), from the chain's confirmed answer and the quote the
// send was built on, never typed by hand. Only a confirmed or finalized GET /tx/{signature} makes
// a Receipt (lib/use-trade.ts), so nothing here can show before the chain said so. The fill price
// says "about" until the portfolio shows what the trade really filled (lib/fill.ts awaitFill).
// Ruling (a deviation from §3.5, which drops every "about" at the exact fill): the price after
// the call keeps "about" — why: it is the quote's priceAfter, and the exact fill gives shares, not
// the pool's price after them — cost if wrong: one hedged word on a number that was in fact exact.
import type { Quote, Side, TradeAction } from '@horagon/sdk'
import { formatAmount, parseAmount } from '@horagon/sdk/amount'
import { type CallNoun, nounOf } from './chrono/call-words'
import { CLUSTER, percent, usdc } from './format'

/** A send the chain answered confirmed or finalized. Prices in `quote` are YES (home) prices. */
export interface Receipt {
  signature: string
  status: 'confirmed' | 'finalized'
  slot: number | null
  /** Unix seconds of the slot's block; null when the chain had none yet (GET /tx/{signature}). */
  blockTime: number | null
  action: TradeAction
  side: Side
  team: string
  /** As sent: mUSDC spent on a buy, shares sold on a sell. */
  amount: string
  /** The quote the transaction was built on; none when the API sent none. */
  quote: Quote | undefined
  /** What the portfolio shows the trade filled (raw units), once seen; null until then. */
  exact: bigint | null
  /** Milliseconds from the release that called to the chain's confirmed answer. */
  afterMs: number
  /** performance.now() when the confirmed answer came: the button rests from then (§3.3). */
  at: number
}

/** The side's price from a YES price. */
const onSide = (r: Pick<Receipt, 'side'>, yes: number) => (r.side === 'home' ? yes : 1 - yes)

export const receiptNoun = (r: Pick<Receipt, 'action'>): CallNoun => nounOf(r.action)

/** "On Solana devnet · play money". */
export const RECEIPT_WHERE = `On Solana ${CLUSTER} · play money`

/**
 * "You called ATL with 10 play mUSDC at about 41%. The price after your call: about 43%." A sell:
 * "You sold 12.5 shares of ATL for about 5.12 play mUSDC. The price after your sale: about 39%."
 */
export function receiptSummary(r: Receipt): string {
  const q = r.quote
  const after = q
    ? ` The price after your ${receiptNoun(r)}: about ${percent(onSide(r, q.priceAfter))}.`
    : ''
  if (r.action === 'buy') {
    const spent = usdc(r.amount)
    if (!q) return `You called ${r.team} with ${spent} play mUSDC.`
    const spentRaw = parseAmount(r.amount.trim())
    const at =
      r.exact !== null && r.exact > 0n
        ? percent(Number(spentRaw) / Number(r.exact))
        : `about ${percent(q.avgPrice)}`
    return `You called ${r.team} with ${spent} play mUSDC at ${at}.${after}`
  }
  const got =
    r.exact !== null ? usdc(formatAmount(r.exact)) : q ? `about ${usdc(q.amountOut)}` : null
  const sold = `You sold ${usdc(r.amount)} shares of ${r.team}`
  return got === null ? `${sold}.${after}` : `${sold} for ${got} play mUSDC.${after}`
}

/** The ledger line of a buy: "Pays 37.1 play mUSDC if ATL wins."; null for a sell. */
export function receiptLedger(r: Receipt): string | null {
  if (r.action !== 'buy') return null
  const shares =
    r.exact !== null
      ? usdc(formatAmount(r.exact))
      : r.quote
        ? `about ${usdc(r.quote.amountOut)}`
        : null
  return shares === null ? null : `Pays ${shares} play mUSDC if ${r.team} wins.`
}

const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
})
const UTC = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** "8:12:09 PM ET · 01:12:09 UTC" for unix second `ts`. */
export const etUtcTime = (ts: number): string =>
  `${ET.format(new Date(ts * 1000))} ET · ${UTC.format(new Date(ts * 1000))} UTC`

/** "2.4 s": tenths of a second, never below 0. */
export const tenths = (ms: number): string =>
  `${(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000).toFixed(1)} s`

/**
 * "Recorded 8:12:09 PM ET · 01:12:09 UTC · 2.4 s after you released"; with no block time yet,
 * "Recorded at slot 412,345,678 · 2.4 s after you released".
 */
export function receiptTime(r: Pick<Receipt, 'blockTime' | 'slot' | 'afterMs'>): string {
  const since = `${tenths(r.afterMs)} after you released`
  if (r.blockTime !== null && Number.isFinite(r.blockTime)) {
    return `Recorded ${etUtcTime(r.blockTime)} · ${since}`
  }
  if (r.slot !== null && Number.isFinite(r.slot)) {
    return `Recorded at slot ${r.slot.toLocaleString('en-US')} · ${since}`
  }
  return `Recorded · ${since}`
}

/**
 * The next step after a buy (§3.5). The ◆ sentence comes only once the fill is seen in the
 * portfolio, which is what puts the ◆ on the dial; before that the dial has no ◆ to point at.
 */
export function receiptNext(r: Pick<Receipt, 'action' | 'exact'>): {
  entry: boolean
  text: string
} | null {
  if (r.action !== 'buy') return null
  return {
    entry: r.exact !== null,
    text: 'You can sell before trading stops, or keep it for the result.',
  }
}

/** The line under the Pusher when the sheet was closed during the send: "Your call on ATL is recorded". */
export const recordedLine = (r: Pick<Receipt, 'action' | 'team'>): string =>
  `Your ${receiptNoun(r)} on ${r.team} is recorded`
