// The chain tape on / (docs/fleet-and-proof.md 4.6): the newest transactions across every NBA
// winner market, each row a plain link to the transaction on Solana Explorer, with who sent it
// named by class: a fan, horagon:bot, a fleet agent by name (a Horagon agent), an outside agent by
// its self-chosen name, or Horagon itself for results. Mono 12 in the machine voice, hairline
// rules, no ticker motion. One line from md up; at phone width the action takes its own second
// line, so the actor is never cut. A run of the same actor's same move is one row with its count
// (lib/proof.ts tapeRows), and the newest final result always keeps a row. A server component with
// no client module, from the same GET /proof read as the strip; nothing renders while it is cold.
import type { Proof } from '@horagon/sdk'
import { explorerTx } from '../lib/format'
import { TAPE_AGENTS_LINK, TAPE_EMPTY, TAPE_ROWS, TAPE_TITLE, tapeRows } from '../lib/proof'
import { Glyph } from './glyph'

export function ChainTape({
  proof,
  rows: max = TAPE_ROWS,
  now = Math.floor(Date.now() / 1000),
}: {
  proof: Proof | null
  /** How many rows (TAPE_ROWS; TAPE_ROWS_OPEN while a market is open). */
  rows?: number
  /** The reader's time (unix seconds): a row off today's UTC date carries its date. */
  now?: number
}) {
  if (!proof) return null
  const rows = tapeRows(proof.tape, now, max)
  return (
    <section aria-labelledby="tape-title" className="mb-8" data-chain-tape>
      <div className="flex items-center justify-between gap-4">
        <h2 id="tape-title" className="text-15 font-semibold text-ink">
          {TAPE_TITLE}
        </h2>
        <a
          href="/agent"
          className="inline-flex min-h-11 items-center gap-1 text-13 text-ink underline underline-offset-4"
        >
          {TAPE_AGENTS_LINK}
          <Glyph name="arrow" />
        </a>
      </div>
      {rows.length === 0 ? (
        <p className="border-y border-rule-faint py-3 text-13 text-ink-muted">{TAPE_EMPTY}</p>
      ) : (
        <ol className="ledger divide-y divide-rule-faint border-y border-rule-faint text-12">
          {rows.map((r) => (
            <li key={r.sig}>
              <a
                href={explorerTx(r.sig)}
                target="_blank"
                rel="noreferrer"
                className="group grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 py-2 hover:bg-surface-raised md:grid-cols-[8.5rem_8rem_minmax(0,1fr)_auto] md:px-1"
                aria-label={`${r.text}, on Solana Explorer`}
                data-tape-row
                data-tape-count={r.count}
              >
                <span className="text-ink-muted">{r.time}</span>
                <span className="truncate text-ink-muted">{r.game}</span>
                <span className="order-last col-span-3 text-ink group-hover:underline group-hover:underline-offset-2 md:order-none md:col-span-1 md:truncate">
                  {r.what}
                </span>
                <span className="text-right text-ink">{r.amount ?? ''}</span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
