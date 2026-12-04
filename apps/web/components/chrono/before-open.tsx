// The hour before a game's market exists (the game page's right column, where the crown and the
// trade card stand once it opens): when trading opens, as a clock time and a countdown, and the
// three facts a visitor needs before then: where the opening price comes from (our model, written
// on chain at the open), who sets the price until fans trade (our disclosed bot), and how long it
// stays open. Each fact links to the page that proves it. Shown only while the open is ahead and
// the game has not started: after that the dial says what happened. No hooks: GameView passes the
// clock it already keeps, so the countdown moves with the rest of the page.
import type { Game } from '@horagon/sdk'
import Link from 'next/link'
import { started } from '../../lib/chrono/copy'
import { etClock } from '../../lib/chrono/time'
import { PRE_OPEN_SECS } from '../../lib/chrono/tracks'
import { percent } from '../../lib/format'
import { NBSP } from '../../lib/glue'

// Ink in muted words is under 3:1 against them, so the link is underlined too (review §3.3).
const LINK = 'text-ink underline underline-offset-4'

/** When this game's market opens: tip-off − 60 min. */
export const opensAtOf = (g: Pick<Game, 'scheduledTipoff'>): number =>
  Math.floor(Date.parse(g.scheduledTipoff) / 1000) - PRE_OPEN_SECS

/** The three facts, in words, for a game whose market is still ahead. */
export function beforeOpenFacts(g: Pick<Game, 'home' | 'modelProb' | 'scheduledTipoff'>): string[] {
  const at = etClock(opensAtOf(g))
  const model =
    g.modelProb === null
      ? `It opens at our model's chance at ${at}.`
      : `It opens at our model's chance at ${at}: now ${g.home} ${percent(g.modelProb)} to win.`
  return [
    `${model} That opening price is written on chain and cannot change after.`,
    'Until fans trade, our disclosed bot sets the price from this model.',
    'Then anyone can trade while the game is on, until our first read of the final.',
  ]
}

/** "7 h 15 min", "42 min", "under 1 min": how long until `at`, to the minute. */
export function untilOpen(at: number, now: number): string {
  const mins = Math.floor((at - now) / 60)
  if (mins < 1) return `under 1${NBSP}min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}${NBSP}h ${m}${NBSP}min` : `${m}${NBSP}min`
}

const LINKS = [
  { href: '/study', text: 'How the model is checked' },
  { href: '/agent', text: 'How the bot works' },
  { href: '/limits', text: 'When it closes' },
] as const

export function BeforeOpen({
  game,
  now,
}: {
  game: Pick<Game, 'home' | 'modelProb' | 'scheduledTipoff' | 'status'>
  now: number
}) {
  const opensAt = opensAtOf(game)
  if (started(game) || now <= 0 || now >= opensAt) return null
  const facts = beforeOpenFacts(game)
  return (
    <section className="space-y-4 rounded-card border border-rule-faint p-4" data-before-open>
      <div className="space-y-1">
        <h2 className="text-12 uppercase tracking-[0.3em] text-ink">Before the market opens</h2>
        <p className="text-24 font-semibold text-ink">Trading opens {etClock(opensAt)}</p>
        <p className="font-mono text-13 tabular-nums text-ash-400">in {untilOpen(opensAt, now)}</p>
      </div>
      <ol className="space-y-3">
        {facts.map((fact, i) => (
          <li key={fact} className="flex gap-3 text-13">
            <span className="font-mono text-ash-400 tabular-nums">{i + 1}</span>
            <span className="space-y-1">
              <span className="block text-ink">{fact}</span>
              <Link href={LINKS[i]?.href ?? '/'} className={`${LINK} text-12`}>
                {LINKS[i]?.text}
              </Link>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
