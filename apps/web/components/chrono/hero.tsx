// The first lines on `/` (R5, first-screen spec C1, C2b, C3, C4): what Horagon is and that it is
// play money, then from sm up the three steps of a first trade folded under "How it works" (below
// sm that fold sits under the board's list), small enough that the first game row stays above the
// fold at 375x812. The line makes no claim that the price moves with the play: our disclosed
// agent has per-game caps, so a price can stand still while the game goes on (R4).
import { MECHANISM_LINE } from '../proof-rail'

export const HERO_LINE =
  'Call the winner while the NBA game is on. Open until our first read of the final.'
/** HERO_LINE's two sentences, each a line of its own from sm up. */
export const HERO_SENTENCES = HERO_LINE.split(/(?<=\.) /)
export const HERO_SUB = 'Play money on Solana devnet. Free, no sign-up.'
export const HERO_STEPS = [
  'Pick a game.',
  'Back a team: each share pays 1 mUSDC if it wins.',
  'Watch the price beside the score; claim after the result.',
] as const

/**
 * "How it works" (C4): the three steps folded, then at 375 the mechanism line (from sm up the proof
 * rail shows it). In the hero from sm up; below sm it sits under the board's list (§3 S2), so the
 * first game row stays above the fold at 375x812.
 */
export function HowItWorks({ className = '' }: { className?: string }) {
  return (
    <details className={`group open:basis-full ${className}`} data-how>
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 text-13 text-ink-muted hover:text-ink [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="group-open:rotate-90">
          ▸
        </span>
        How it works
      </summary>
      <ol className="grid gap-1 pb-1 text-13 text-ink-muted sm:grid-cols-3 sm:gap-4">
        {HERO_STEPS.map((step, i) => (
          <li key={step} className="flex gap-2">
            <span className="font-mono text-brass-500">{i + 1}.</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="pb-1 text-13 text-ink-muted sm:hidden" data-how-mechanism>
        {MECHANISM_LINE}
      </p>
    </details>
  )
}

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="mb-2 space-y-2" data-hero>
      <h1
        id="hero-title"
        className="text-24 leading-[1.875rem] font-medium text-balance text-ivory-100 lg:text-[2rem] lg:leading-10"
      >
        {/* From sm up a sentence a line: one balanced block broke "game is / on." (S1 review). */}
        {HERO_SENTENCES.map((s, i) => (
          <span key={s} className="sm:block">
            {i > 0 && ' '}
            {s}
          </span>
        ))}
      </h1>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="flex items-center gap-2 text-14 font-medium text-ivory-100">
          <span aria-hidden="true" className="h-px w-3.5 flex-none bg-brass-700" />
          {HERO_SUB}
        </p>
        <HowItWorks className="max-sm:hidden" />
      </div>
    </section>
  )
}
