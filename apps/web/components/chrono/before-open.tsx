// The hour before a game's market exists (the game page's right column, where the crown and the
// trade card stand once it opens): when trading opens, in the viewer's own time with the ET clock
// beside it, a countdown that ticks with the page's one clock, and the three facts a visitor needs
// before then: where the opening price comes from (our model, written on chain at the open), who
// sets the price until fans trade (our disclosed bot), and how long it stays open. Each fact links
// to the page that proves it. The viewer's time zone is known only in the browser, so the server
// and the first frame say the ET clock and day, and the local time takes their place after
// hydration on the same two lines (CLS 0). For 10 min past the open, while the keeper creates the market, the card
// says it is opening rather than vanish; once the market exists GameView draws the trade card here.
import type { Game } from '@horagon/sdk'
import Link from 'next/link'
import { useSyncExternalStore } from 'react'
import { started } from '../../lib/chrono/copy'
import { etClock, etDayLabel } from '../../lib/chrono/time'
import { PRE_OPEN_SECS } from '../../lib/chrono/tracks'
import { percent } from '../../lib/format'

// Ink in muted words is under 3:1 against them, so the link is underlined too (review §3.3).
const LINK = 'text-ink underline underline-offset-4'

/** How long past the open the card says "opening now" while the market is being created. */
export const OPENING_GRACE_SECS = 600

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

/** The countdown's parts: [value, unit] pairs, hours only when there are any. */
export function countdownParts(at: number, now: number): [string, string][] {
  const left = Math.max(0, Math.floor(at - now))
  const h = Math.floor(left / 3600)
  const m = Math.floor((left % 3600) / 60)
  const s = left % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0
    ? [
        [String(h), 'h'],
        [two(m), 'm'],
        [two(s), 's'],
      ]
    : [
        [String(m), 'm'],
        [two(s), 's'],
      ]
}

/** "6 hours 52 minutes", for a screen reader, to the minute. */
export function countdownWords(at: number, now: number): string {
  const mins = Math.max(0, Math.floor((at - now) / 60))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  if (mins < 1) return 'under a minute'
  return h > 0 ? `${unit(h, 'hour')} ${unit(m, 'minute')}` : unit(m, 'minute')
}

/**
 * The open in the viewer's time zone: "6:00 AM" and "Sat, Dec 5", or null when that zone shows
 * the same clock and day as ET (the ET line alone says it).
 */
export function localOpen(ts: number, timeZone: string): { time: string; day: string } | null {
  const date = new Date(ts * 1000)
  const fmt = (tz: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).format(date)
  const time = { hour: 'numeric', minute: '2-digit' } as const
  const day = { weekday: 'short', month: 'short', day: 'numeric' } as const
  try {
    const local = { time: fmt(timeZone, time), day: fmt(timeZone, day) }
    const et = { time: fmt('America/New_York', time), day: fmt('America/New_York', day) }
    return local.time === et.time && local.day === et.day ? null : local
  } catch {
    // A zone this browser's Intl does not know: the ET line stands alone.
    return null
  }
}

const noop = () => () => {}
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
/** The viewer's time zone; null on the server and in the first frame. */
function useTimeZone(): string | null {
  return useSyncExternalStore(noop, browserZone, () => null)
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
  const zone = useTimeZone()
  const opensAt = opensAtOf(game)
  if (started(game) || now <= 0 || now >= opensAt + OPENING_GRACE_SECS) return null
  const opening = now >= opensAt
  const local = zone ? localOpen(opensAt, zone) : null
  const facts = beforeOpenFacts(game)
  return (
    <section className="space-y-4 rounded-card border border-rule-faint p-4" data-before-open>
      <div className="space-y-2">
        <h2 className="text-12 uppercase tracking-[0.3em] text-ink">
          {opening ? 'The market is opening' : 'Before the market opens'}
        </h2>
        {opening ? (
          <p className="text-24 font-semibold text-ink">Opening now</p>
        ) : (
          <p className="flex items-baseline gap-2 font-mono tabular-nums text-ink" role="timer">
            <span className="sr-only">Trading opens in {countdownWords(opensAt, now)}</span>
            <span aria-hidden="true" className="flex items-baseline gap-2">
              {countdownParts(opensAt, now).map(([v, u]) => (
                <span key={u} className="flex items-baseline">
                  <span className="text-40 font-medium leading-none">{v}</span>
                  <span className="ml-0.5 text-15 text-ash-400">{u}</span>
                </span>
              ))}
            </span>
          </p>
        )}
        {/* Two lines, always: the server and the first frame say the ET clock and the ET day;
            the browser puts the viewer's own clock first and the ET clock second. Same lines,
            same height, so nothing moves when the local time arrives (CLS 0). */}
        <p className="text-15 text-ink" data-open-at>
          Opens <span className="font-semibold">{local ? local.time : etClock(opensAt)}</span>
          {local ? ' your time' : ''}
        </p>
        <p className="font-mono text-12 tabular-nums text-ash-400">
          {local ? `${local.day} · ${etClock(opensAt)}` : etDayLabel(opensAt)}
        </p>
      </div>
      <ol className="space-y-3 border-t border-rule-faint pt-4">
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
