// A game's link preview (UI v2 M6): the kept face. A final NBA game is drawn at its Final frame
// from its night's record (the winner's side: the result, where the price stood at the close,
// the stood-still marks when our bot had reached its cap, the winner's low, who moved the
// price); any other game gets its pre-game or live face from the same first-frame data as the
// page, never a result. Drawn per request, in the site's own fonts.
import { etToday } from '@horagon/sdk'
import { ImageResponse } from 'next/og'
import { HERO_LINE } from '../../../components/chrono/hero'
import { KeptCardImage } from '../../../components/og/kept-card'
import { CARD_SIZE, ShareCard } from '../../../components/share-card'
import { cardCacheControl, gameCardOf } from '../../../lib/og-card'
import { initialGame, initialStory } from '../../../lib/server/api'
import { ogFonts } from '../../../lib/server/og-fonts'
import { decodedId } from './id'

export const alt = 'A Horagon game: the kept face, the matchup and the result or the live price'
export const size = CARD_SIZE
export const contentType = 'image/png'
export const dynamic = 'force-dynamic'

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [{ game, now }, fonts] = await Promise.all([initialGame(decodedId(id)), ogFonts()])
  if (!game) {
    // The API did not answer in time, or there is no such game: the brand card, no needle.
    return new ImageResponse(
      <ShareCard title="Game-day NBA markets" line={HERO_LINE} price={null} />,
      { ...size, fonts, headers: { 'cache-control': cardCacheControl({ settled: false }) } },
    )
  }
  // Only a final game reads its night: the night lists final games alone.
  const tip = Math.floor(Date.parse(game.scheduledTipoff) / 1000)
  const story = game.status === 'final' ? await initialStory(etToday(tip)) : null
  const card = gameCardOf(game, story?.night ?? null, now)
  return new ImageResponse(<KeptCardImage card={card} />, {
    ...size,
    fonts,
    headers: { 'cache-control': cardCacheControl(card) },
  })
}
