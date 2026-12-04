// A night's share image (UI v2 M6): /nights/2026-11-27/opengraph-image draws the night's story
// game (the one the hero tells, `pickStory`) as the kept face at its Final frame, with the
// night's own counts: how many results are final on chain, and in how many games our bot reached
// its per-game cap. From GET /nights/{date} only; otherwise the brand card with no needle, never a
// guessed result. A brand card standing in for a read that failed or was late is kept by nobody
// (UNREAD_CACHE_CONTROL): the page names this URL, so an unfurler's first request must not pin it
// there. One that answers for the night (no final game yet, or no such date) is kept a minute.
// The reads share one OG_READ_MS budget, past a cold read's 2-5 s.
import { ImageResponse } from 'next/og'
import { KeptCardImage } from '../../../components/og/kept-card'
import { cardHost } from '../../../components/og/poster'
import { UnreadPoster } from '../../../components/og/posters'
import { CARD_SIZE } from '../../../components/share-card'
import { cardCacheControl, nightCard, UNREAD_CACHE_CONTROL } from '../../../lib/og-card'
import { nightStory } from '../../../lib/server/api'
import { OG_READ_MS } from '../../../lib/server/initial'
import { ogFonts } from '../../../lib/server/og-fonts'

export const alt =
  "A Horagon night: its story game's kept face at the final, and the night's counts"
export const size = CARD_SIZE
export const contentType = 'image/png'
export const dynamic = 'force-dynamic'

/** An ET game date, as GET /nights/{date} takes it. */
const DATE = /^\d{4}-\d{2}-\d{2}$/

export default async function Image({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params
  const [read, fonts] = await Promise.all([
    DATE.test(date) ? nightStory(date, OG_READ_MS) : Promise.resolve({ kind: 'none' as const }),
    ogFonts(),
  ])
  const now = Math.floor(Date.now() / 1000)
  const card = read.kind === 'found' ? nightCard(read.story.night, read.story.game, now) : null
  if (!card) {
    const cacheControl =
      read.kind === 'unknown' ? UNREAD_CACHE_CONTROL : cardCacheControl({ settled: false })
    return new ImageResponse(<UnreadPoster host={cardHost()} />, {
      ...size,
      fonts,
      headers: { 'cache-control': cacheControl },
    })
  }
  return new ImageResponse(<KeptCardImage card={card} host={cardHost()} />, {
    ...size,
    fonts,
    headers: { 'cache-control': cardCacheControl(card) },
  })
}
