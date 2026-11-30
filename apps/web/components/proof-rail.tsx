// Under the hero on / from sm up (first-screen spec C5): how a share pays and why a late call moves
// the price, then how the model is checked. The counts moved to the proof line at the top of every
// page, and the program ids, in full, to /limits (first screen v2 S10), so this rail holds no
// count, no shortened id and no separator that could hang at a line's end. Below sm the mechanism
// line sits in "How it works" (hero.tsx). A server component: no hooks and no client module.

/** C5: matches /study ("decays on wall-clock time to a fixed end_ts"). */
export const MECHANISM_LINE =
  'Each share pays 1 mUSDC if its team wins. One pm-AMM pool per game; its liquidity thins toward a fixed end time, so a late call moves the price more.'

// Ink among muted words is under 3:1 against them, so links are underlined too (review §3.3).
const LINK = 'inline-flex min-h-11 items-center text-ink underline underline-offset-4'

export function ProofRail() {
  return (
    <section aria-label="How a call pays" className="mb-5 hidden sm:block" data-proof-rail>
      <p className="text-14 text-ink-muted" data-mechanism>
        {MECHANISM_LINE}
      </p>
      {/* A plain <a>: next/link from a server component adds its own client chunk to / (3.2 KiB).
          The first "model" from sm up, so it says whose (fresh-eyes note 2). */}
      <p className="text-13">
        <a href="/study" className={LINK}>
          How the Horagon model is checked
        </a>
      </p>
    </section>
  )
}
