// /practice (R8; first-screen v2 §7.3, §10, S9): a run on the court (or about to tip off, or just
// finished) redirects to its game page. Between runs it is "Get ready": the next tip-off, the play
// money to get now (the 18+ box, then one tap on the faucet), the run in your calendar, and what
// Practice is. Rendered on the server per request from GET /practice. Only the feature being off
// (FLAG_PRACTICE, the API's NOT_FOUND) is the 404 page: a failed or slow read renders a state to
// retry, never a 404 (a cold request once answered 404 before the warm ones redirected).
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { connection } from 'next/server'
import { PracticePlate } from '../../components/chrono/practice-plate'
import { PracticeReady } from '../../components/practice-ready'
import {
  NO_PRACTICE_NEXT,
  PRACTICE_DOWN,
  PRACTICE_IS,
  PRACTICE_LINE,
  PRACTICE_MINUTES,
  PRACTICE_NEVER_COUNTS,
  practicePage,
} from '../../lib/chrono/practice'
import { fullTitle, SITE_NAME } from '../../lib/meta'
import { practiceRead } from '../../lib/server/api'

const DESCRIPTION = `${PRACTICE_LINE}. A recorded NBA game replayed on Solana devnet, one after another, held back around NBA games.`
const SHARED = { title: fullTitle('Practice'), description: DESCRIPTION }

// The share image is this folder's own (opengraph-image.tsx, twitter-image.tsx).
export const metadata: Metadata = {
  title: 'Practice',
  description: DESCRIPTION,
  openGraph: { ...SHARED, type: 'website', siteName: SITE_NAME },
  twitter: { ...SHARED, card: 'summary_large_image' },
}

const LINK =
  'inline-flex min-h-11 items-center gap-1.5 text-14 text-ink underline underline-offset-4'

export default async function PracticePage() {
  await connection()
  const read = await practiceRead()
  if (read.kind === 'off') notFound()
  const now = Math.floor(Date.now() / 1000)
  const view = read.kind === 'ok' ? practicePage(read.practice, now) : null
  if (view && 'redirect' in view) redirect(view.redirect)
  const line = view && 'line' in view ? view.line : null
  // Only a known next tip-off has a calendar file.
  const next = read.kind === 'ok' && line !== null && line !== NO_PRACTICE_NEXT
  return (
    <section
      aria-labelledby="practice-title"
      className="mx-auto max-w-[34rem] space-y-6 py-8"
      data-practice-page={read.kind === 'down' ? 'down' : 'ready'}
    >
      <div className="space-y-2">
        <PracticePlate />
        <h1 id="practice-title" className="text-24 font-medium text-balance text-ink">
          Get ready
        </h1>
        {line ? (
          <p className="font-mono text-15 text-ink tabular-nums" data-next>
            {line}
          </p>
        ) : (
          <div className="space-y-1" role="status" data-practice-down>
            <p className="text-15 text-ink">{PRACTICE_DOWN}</p>
            {/* A plain <a>: the page asks GET /practice again. */}
            <a href="/practice" className={LINK}>
              Try again
            </a>
          </div>
        )}
      </div>
      <div className="space-y-3 rounded-card border border-rule-faint bg-surface-raised p-5">
        <h2 className="text-15 font-medium text-ink">
          Get your play mUSDC now, so you are ready at tip-off
        </h2>
        <PracticeReady />
      </div>
      {next && (
        // A plain <a>: the .ics downloads from its own route.
        <a href="/practice/calendar" className={LINK} data-practice-calendar>
          Add it to your calendar
        </a>
      )}
      <p className="text-14 text-ink-muted" data-practice-is>
        {`What practice is: ${PRACTICE_IS.charAt(0).toLowerCase()}${PRACTICE_IS.slice(1)}, about ${PRACTICE_MINUTES} min. ${PRACTICE_NEVER_COUNTS}`}
      </p>
      <a href="/" className={LINK}>
        Back to tonight&apos;s games
      </a>
    </section>
  )
}
