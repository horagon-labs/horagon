// A night's share image (UI v2 M6): /nights/2026-11-27/opengraph-image draws the night's story
// game (the one the hero tells, `pickStory`) as the kept face at its Final frame, with the
// night's own counts: how many results are final on chain, and in how many games our bot reached
// its per-game cap. From GET /nights/{date} only; a night with no final game, or an API that did
// not answer, gets the brand card with no needle, never a guessed result.
import { ImageResponse } from 'next/og'
import { HERO_LINE } from '../../../components/chrono/hero'
import { KeptCardImage } from '../../../components/og/kept-card'
import { CARD_SIZE, ShareCard } from '../../../components/share-card'
import { cardCacheControl, nightCard } from '../../../lib/og-card'
import { initialStory } from '../../../lib/server/api'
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
  const [story, fonts] = await Promise.all([
    DATE.test(date) ? initialStory(date) : Promise.resolve(null),
    ogFonts(),
  ])
  const now = Math.floor(Date.now() / 1000)
  const card = story ? nightCard(story.night, story.game, now) : null
  if (!card) {
    return new ImageResponse(
      <ShareCard title="Game-day NBA markets" line={HERO_LINE} price={null} />,
      { ...size, fonts, headers: { 'cache-control': cardCacheControl({ settled: false }) } },
    )
  }
  return new ImageResponse(<KeptCardImage card={card} />, {
    ...size,
    fonts,
    headers: { 'cache-control': cardCacheControl(card) },
  })
}
