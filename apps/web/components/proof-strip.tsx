// The first-glance proof on / (docs/fleet-and-proof.md 4.6): right under the first screen, six
// counts of what Horagon has put on chain, each a plain link to where it can be checked, in the
// machine voice (mono, tabular figures) on hairline rules. A server component with no client
// module: the page reads the counts within a short cap beside its other loaders
// (lib/server/api.ts proofWithin); a read that misses it shows the last counts held, dated by the
// read line, and only a page with no count ever read shows the cold line, in a box of the strip's
// size. No motion.
import { HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID, type Proof } from '@horagon/sdk'
import { explorerAddress } from '../lib/format'
import {
  COLD_LEAD,
  COLD_LINK,
  METRICS_DOC,
  PROGRAMS_AMM,
  PROGRAMS_HORAGON,
  PROGRAMS_LEAD,
  PROGRAMS_MID,
  PROOF_EYEBROW,
  PROOF_NOTE_COMMAND,
  PROOF_NOTE_LEAD,
  proofCells,
  readLine,
} from '../lib/proof'

// Ink among muted words is under 3:1 against them, so links are underlined too (review §3.3).
const LINK = 'text-ink underline underline-offset-2'

/** Horagon's program on Solana Explorer: the creates, halts and results go through it. */
const HORAGON_PROGRAM = HORAGON_PROGRAM_ID.toBase58()
/** The pm-AMM program: every swap goes straight to it. */
const PM_AMM_PROGRAM = PM_AMM_PROGRAM_ID.toBase58()

function Head({ asOf, now }: { asOf: number | null; now: number }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-4">
      <h2 id="proof-title" className="ledger text-12 tracking-[0.08em] text-ink-muted uppercase">
        {PROOF_EYEBROW}
      </h2>
      {asOf !== null && (
        <p className="ledger text-12 text-ink-muted" data-proof-read>
          {readLine(asOf, now)}
        </p>
      )}
    </div>
  )
}

export function ProofStrip({
  proof,
  program = HORAGON_PROGRAM,
  now = Math.floor(Date.now() / 1000),
}: {
  proof: Proof | null
  program?: string
  /** The reader's time (unix seconds): the read line gets a date when it is not today's (UTC). */
  now?: number
}) {
  if (!proof) {
    return (
      <section aria-labelledby="proof-title" className="mb-6" data-proof-strip="cold">
        <Head asOf={null} now={now} />
        {/* Sized to its line: the strip is rendered once on the server, never swapped in, so a
            reserved height would only leave an empty panel. */}
        <p className="rounded-card border border-dashed border-rule-faint px-4 py-3 text-13 text-ink-muted">
          <span>
            {COLD_LEAD}
            <a href="/verify" className={LINK}>
              {COLD_LINK}
            </a>
            .
          </span>
        </p>
      </section>
    )
  }
  const cells = proofCells(proof)
  return (
    <section aria-labelledby="proof-title" className="mb-6" data-proof-strip="count">
      <Head asOf={proof.asOf} now={now} />
      <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-rule-faint bg-rule-faint md:grid-cols-3 lg:grid-cols-6">
        {cells.map((c) => (
          <li key={c.label} className="bg-surface-raised" data-proof-cell>
            {/* Plain <a>: /verify and /nights load as new documents with their own CSP (R33).
                The ring sits inside the cell, so the strip's rounded clip never cuts it. */}
            <a
              href={c.href}
              title={c.note}
              {...(c.external ? { target: '_blank', rel: 'noreferrer' } : {})}
              className="group flex h-full flex-col px-3 py-3 focus-visible:outline-offset-[-4px] sm:px-4"
            >
              <span className="ledger text-24 text-ink" data-proof-value>
                {c.value}
                {c.unit && (
                  <>
                    {' '}
                    <span className="text-12 text-ink-muted">{c.unit}</span>
                  </>
                )}
              </span>
              <span className="sr-only"> </span>
              <span className="mt-1 text-13 font-medium text-ink group-hover:underline group-hover:underline-offset-2">
                {c.label}
              </span>
              <span className="sr-only">, </span>
              <span className="mt-0.5 text-12 text-ink-muted">
                {c.sub}
                {c.note && <span className="sr-only">, {c.note}</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-12 text-ink-muted" data-proof-note>
        {PROOF_NOTE_LEAD}
        <a href={METRICS_DOC} className={`${LINK} ledger`}>
          {PROOF_NOTE_COMMAND}
        </a>
        . {PROGRAMS_LEAD}
        <a href={explorerAddress(PM_AMM_PROGRAM)} target="_blank" rel="noreferrer" className={LINK}>
          {PROGRAMS_AMM}
        </a>
        {PROGRAMS_MID}
        <a href={explorerAddress(program)} target="_blank" rel="noreferrer" className={LINK}>
          {PROGRAMS_HORAGON}
        </a>
        .
      </p>
    </section>
  )
}
