// A night (UI v2 M6): the page a night's share image belongs to, so /nights/2026-11-27 unfurls as
// that night's kept face (opengraph-image.tsx in this folder). Rendered per request from GET
// /nights/{date} alone, with no client module: the story game's face at its Final frame (the
// hero's pick), the same words the share image carries, the night's own counts, and every final
// game of the night, each linking to its game page. A night whose read answered with no final
// game says so; a read that failed or was late says only that the record did not load (§10).
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { cache } from 'react'
import { KeptFace } from '../../../components/chrono/kept-face'
import { feedText, TEAM_MAX } from '../../../components/feed-text'
import { fullTitle, SITE_NAME } from '../../../lib/meta'
import { CARD_SURFACE, nightCard, nightLabel } from '../../../lib/og-card'
import { nightStory } from '../../../lib/server/api'

type Props = { params: Promise<{ date: string }> }

/** An ET game date, as GET /nights/{date} takes it. */
const DATE = /^\d{4}-\d{2}-\d{2}$/

// Ink among muted words is under 3:1 against them, so a link is underlined too (review §3.3).
const LINK = 'text-ink underline underline-offset-4'

/** GET /nights/{date} answered, with no final game to tell. */
const NONE_LINE = 'No final game on the record for this night yet.'
/** The read failed or was late: nothing is said about the night's games. */
const UNKNOWN_LINE = "This night's record did not load. Reload the page in a moment."

/** The face's size on the page, in px: the marks are sized for it (max-w-72). */
const FACE_PX = 288

/** The night and its card, read once per request for the metadata and the page. */
const load = cache(async (date: string) => {
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) notFound()
  await connection()
  const read = await nightStory(date)
  const story = read.kind === 'found' ? read.story : null
  const now = Math.floor(Date.now() / 1000)
  const card = story ? nightCard(story.night, story.game, now) : null
  return { read: read.kind, story, card }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params
  const { read, story, card } = await load(date)
  const title = `Night of ${nightLabel(date)}`
  const description =
    story && card
      ? `${story.game.away} @ ${story.game.home}: ${card.lines[0] ?? ''} ${card.night.join(' · ')}`
      : read === 'none'
        ? NONE_LINE
        : `${title}, as the record keeps it.`
  const shared = { title: fullTitle(title), description }
  return {
    title,
    description,
    openGraph: { ...shared, type: 'website', siteName: SITE_NAME },
    twitter: { ...shared, card: 'summary_large_image' },
  }
}

export default async function NightPage({ params }: Props) {
  const { date } = await params
  const { read, story, card } = await load(date)
  const heading = `Night of ${nightLabel(date)}`
  if (!story || !card) {
    return (
      <section className="mx-auto max-w-2xl space-y-3 py-4 text-15 text-ink-muted" data-night>
        <h1 className="text-24 font-semibold text-balance text-ink">{heading}</h1>
        {/* Absence only from an answer that said so; a failed or late read says just that. */}
        <p data-night-read={read}>{read === 'none' ? NONE_LINE : UNKNOWN_LINE}</p>
        <Link href="/" className={`inline-flex min-h-11 items-center ${LINK}`}>
          Tonight's games
        </Link>
      </section>
    )
  }
  const g = story.game
  const games = [...story.night.games].sort(
    (a, b) => Date.parse(a.scheduledTipoff) - Date.parse(b.scheduledTipoff),
  )
  return (
    <article className="mx-auto max-w-2xl space-y-8 py-4" data-night={date}>
      <h1 className="text-24 font-semibold text-balance text-ink">{heading}</h1>

      <section aria-labelledby="night-story" className="space-y-4" data-night-story={g.id}>
        <h2 id="night-story" className="text-center text-19 font-semibold text-ink">
          <Link href={`/game/${encodeURIComponent(g.id)}`} className={LINK}>
            {card.title}
          </Link>
        </h2>
        <KeptFace
          input={card.input}
          surface={CARD_SURFACE}
          size={FACE_PX}
          caption={card.caption ?? undefined}
          words={false}
          className="mx-auto w-full max-w-72"
        />
        <div className="space-y-1 text-center text-15 text-pretty text-ink-muted">
          {card.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {card.tally && <p className="font-mono text-12 tabular-nums">{card.tally}</p>}
        </div>
      </section>

      <section aria-labelledby="night-games" className="space-y-2">
        <h2 id="night-games" className="text-13 font-medium uppercase tracking-[0.2em] text-ink">
          The night's {games.length} final {games.length === 1 ? 'game' : 'games'}
        </h2>
        <ul className="space-y-1 font-mono text-13 text-ink-muted tabular-nums">
          {card.night.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <ul className="divide-y divide-rule-faint border-t border-rule">
          {games.map((x) => (
            <li key={x.id}>
              <Link
                href={`/game/${encodeURIComponent(x.id)}`}
                className="flex min-h-11 items-center justify-between gap-4 font-mono text-13 text-ink tabular-nums hover:underline"
              >
                <span>
                  {feedText(x.away, TEAM_MAX)} {feedText(x.awayScore, TEAM_MAX)}–
                  {feedText(x.homeScore, TEAM_MAX)} {feedText(x.home, TEAM_MAX)}
                </span>
                <span className="text-ink-muted">{feedText(x.winner, TEAM_MAX)} won</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </article>
  )
}
