// "How it works" (R5, first-screen spec C4): the three steps of a first trade, folded, under the
// board's list below sm and in the story card's foot. HERO_LINE is the share image's line (R4):
// it makes no claim that the price moves with the play, since our disclosed agent has per-game
// caps. The first screen itself is components/first-screen.tsx (first-screen v2 §7).
import { MECHANISM_LINE } from '../proof-rail'

export const HERO_LINE =
  'Call the winner while the NBA game is on. Open until our first read of the final.'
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
