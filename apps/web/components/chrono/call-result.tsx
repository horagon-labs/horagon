'use client'
import { parseAmount } from '@horagon/sdk/amount'
import { HORAGON_ERROR_CODES } from '@horagon/sdk/errors'
// What came of a call (first screen v2 §3.5, §10.1), at the end of the crown, under its HoldButton:
// - the receipt card, only for a confirmed or finalized GET /tx/{signature}: its heading takes the
//   focus once (tabIndex -1), with the 64 px face, the summary, the ledger line, the chain's time,
//   the explorer link, the next step and the Raw record (the signature in full, its slot, status);
// - the unsure card, when the chain gave no answer in time: the call may still land;
// - the landed-and-failed box: the chain answered that the call failed.
// The glyphs are inline SVG paths (a 16 grid, 1.5 stroke): no typed ◆ or arrow, which no built
// font holds. Part of the crown's chunk, loaded on intent (spec 11.3).
import { useEffect, useRef } from 'react'
import { failedTitle, nounOf, recordedHeading, unsureTitle } from '../../lib/chrono/call-words'
import { CLUSTER, explorerTx, percent } from '../../lib/format'
import {
  RECEIPT_WHERE,
  type Receipt,
  receiptLedger,
  receiptNext,
  receiptNoun,
  receiptSummary,
  receiptTime,
} from '../../lib/receipt'
import {
  BLOCKHASH_LAND_SECS,
  CALL_WAIT_MS,
  DEFAULT_SLIPPAGE_BPS,
  type Landed,
} from '../../lib/trade-shared'
import { LongId } from '../long-id'
import { ReceiptFace } from './call-marks'

/** ↗ as a path: the explorer opens in a new tab. */
export function ArrowOut() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="inline-block size-4 shrink-0">
      <path
        d="M4.5 11.5l7-7M6 4.5h5.5V10"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** ◆ as a path, in Live blue as the dial draws it. */
function Entry() {
  return (
    <svg
      viewBox="0 0 16 16"
      role="img"
      aria-label="entry mark"
      className="inline-block size-[1em] align-[-0.125em]"
    >
      <path d="M8 2.5 13.5 8 8 13.5 2.5 8Z" className="fill-live" data-entry />
    </svg>
  )
}

/** "View on explorer ↗", built from the signature only (explorerTx), never from data. */
export function ExplorerLink({ signature }: { signature: string }) {
  return (
    <a
      href={explorerTx(signature)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-11 items-center gap-1 text-13 text-ink underline underline-offset-4"
    >
      View on explorer
      <ArrowOut />
    </a>
  )
}

export function ReceiptCard({
  receipt: r,
  takeFocus,
}: {
  receipt: Receipt
  /** True once per receipt: then the heading takes the focus (§3.5). */
  takeFocus: (signature: string) => boolean
}) {
  const card = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // Focus never hidden (§10): the heading takes the focus without the browser's own scroll, which
  // counts an element under the fixed legal line as in view. Then, at once (no smooth scroll in any
  // motion setting) and clear of the bars (scroll-padding):
  // - in the page (the crown's column, 1024 px and up), the whole card comes into view: at the
  //   crown's end it is often below the fold. One frame later, so the card's arrival and the scroll
  //   are two frames, and nothing in view is seen to move;
  // - in the sheet, only the heading: the sheet stays where the thumb left it, and its amount chips
  //   do not slide under its sticky Close bar.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per receipt, by its signature.
  useEffect(() => {
    if (!takeFocus(r.signature)) return
    const h = heading.current
    const c = card.current
    if (!h || !c) return
    h.focus({ preventScroll: true })
    const target = c.closest('dialog') ? h : c
    const id = requestAnimationFrame(() =>
      target.scrollIntoView({ block: 'nearest', behavior: 'instant' }),
    )
    return () => cancelAnimationFrame(id)
  }, [r.signature])
  const q = r.quote
  const onSide = (yes: number) => (r.side === 'home' ? yes : 1 - yes)
  const ledger = receiptLedger(r)
  const next = receiptNext(r)
  // The fill's average on the side bought: spent over the shares, once the portfolio shows them.
  const entry =
    r.action === 'buy' && q
      ? r.exact !== null && r.exact > 0n
        ? Number(parseAmount(r.amount)) / Number(r.exact)
        : q.avgPrice
      : null
  return (
    <section
      ref={card}
      aria-labelledby={`receipt-${r.signature}`}
      className="xfade space-y-3 rounded-card border border-rule bg-surface-raised p-4 text-left"
      data-receipt={r.status}
    >
      <div className="flex items-start gap-3">
        {q && (
          <ReceiptFace
            before={onSide(q.priceBefore)}
            after={onSide(q.priceAfter)}
            entry={
              entry !== null && Number.isFinite(entry) ? Math.min(1, Math.max(0, entry)) : null
            }
          />
        )}
        <div className="min-w-0 space-y-0.5">
          <h3
            ref={heading}
            id={`receipt-${r.signature}`}
            tabIndex={-1}
            className="text-19 font-medium text-ink"
          >
            {recordedHeading(receiptNoun(r))}
          </h3>
          <p className="text-13 text-ink-muted">{RECEIPT_WHERE}</p>
        </div>
      </div>
      <p className="text-pretty text-15 text-ink" data-receipt-summary>
        {receiptSummary(r)}
      </p>
      {ledger && <p className="font-mono text-13 tabular-nums text-ink">{ledger}</p>}
      <p className="font-mono text-12 tabular-nums text-ink-muted" data-receipt-time>
        {receiptTime(r)}
      </p>
      <ExplorerLink signature={r.signature} />
      {next && (
        <p className="text-pretty text-13 text-ink" data-receipt-next>
          {next.entry && (
            <>
              Your <Entry /> is on the dial.{' '}
            </>
          )}
          {next.text}
        </p>
      )}
      <details className="text-13" data-raw-record>
        <summary className="min-h-11 cursor-pointer content-center text-ink-muted">
          Raw record
        </summary>
        {/*
          One list, so each value is tied to its name. The list gives the signature its name, so
          the LongId takes no label of its own and its groups fill the value's column.
        */}
        <dl className="grid grid-cols-[minmax(0,auto)_1fr] gap-x-4 gap-y-1 pt-1 text-13 tabular-nums sm:grid-cols-[9rem_minmax(0,1fr)]">
          <dt className="col-span-2 text-ink-muted sm:col-span-1">Signature</dt>
          <dd className="col-span-2 min-w-0 sm:col-span-1 [&>[data-long-id]]:grid-cols-[minmax(0,1fr)]">
            <LongId value={r.signature} />
          </dd>
          <dt className="text-ink-muted">Slot</dt>
          <dd className="font-mono text-ink">
            {r.slot === null ? 'not given' : r.slot.toLocaleString('en-US')}
          </dd>
          <dt className="text-ink-muted">Status</dt>
          <dd className="font-mono text-ink">{r.status}</dd>
        </dl>
      </details>
    </section>
  )
}

/** "Your call may still land" (§10.1): polite, the crown's region says it, never an alert. */
export function UnsureCard({ signature, action }: { signature: string; action: 'buy' | 'sell' }) {
  const noun = nounOf(action)
  return (
    <section
      aria-label={unsureTitle(noun)}
      className="xfade space-y-1 rounded-card border border-dashed border-rule p-4 text-left"
      data-unsure
    >
      <h3 className="text-15 font-medium text-ink">{unsureTitle(noun)}</h3>
      <p className="text-pretty text-13 text-ink">
        Solana {CLUSTER} has not answered in {Math.round(CALL_WAIT_MS / 1000)} s. Do not {noun}{' '}
        again for about {BLOCKHASH_LAND_SECS} s, until it expires; check it on the explorer.
      </p>
      <ExplorerLink signature={signature} />
    </section>
  )
}

/**
 * The chain answered: the call landed and failed (§10.1). The title; what happened ("Nothing left
 * your wallet" only when the sponsor, not the play wallet, paid the fee: lib/trade.ts reads the
 * built transaction's fee payer); the API's hint, what to do now; then the code and the reason in
 * the machine voice, apart from the words. The docs link by code waits on /limits listing the send
 * codes.
 */
export function LandedFailedBox({
  landed,
  action,
  code,
  reason,
  hint,
}: {
  landed: Landed
  action: 'buy' | 'sell'
  code: string
  reason: string
  /** The API's "what to do now" (HoragonError.hint); none when it sent none. */
  hint?: string | undefined
}) {
  const noun = nounOf(action)
  const slippage = code === 'SLIPPAGE_EXCEEDED'
  return (
    <div
      role="alert"
      className="space-y-1 rounded-card border border-error p-4 text-left text-13"
      data-landed-failed
    >
      <p className="text-15 font-medium text-error">{failedTitle(noun)}</p>
      <p className="text-ink">
        {slippage
          ? `The price moved more than ${percent(DEFAULT_SLIPPAGE_BPS / 10_000)} before it landed.`
          : `It reached Solana ${CLUSTER} and failed there.`}
        {landed.walletPaidFee ? '' : ' Nothing left your wallet.'}
      </p>
      {hint && (
        <p className="text-pretty text-ink" data-landed-hint>
          {hint}
        </p>
      )}
      <p className="font-mono text-12 text-ink-muted [overflow-wrap:anywhere]">
        {code} · {reason}
      </p>
      <p className="flex flex-wrap gap-x-4">
        {/* The code's entry on /limits (§10.1): what it means and what to do. */}
        {limitsAnchor(code) && (
          <a
            href={`/limits#${limitsAnchor(code)}`}
            className="inline-flex min-h-11 items-center text-13 text-ink underline underline-offset-4"
            data-landed-limits
          >
            What this error means
          </a>
        )}
        <ExplorerLink signature={landed.signature} />
      </p>
    </div>
  )
}

/**
 * The /limits anchor of a send's error code (`error-<code>`, app/limits/page.tsx), or null for a
 * code /limits does not list: every API error code is listed there, so the link never dangles.
 */
export function limitsAnchor(code: string): string | null {
  return (HORAGON_ERROR_CODES as readonly string[]).includes(code) ? `error-${code}` : null
}
