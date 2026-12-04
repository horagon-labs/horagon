// A game's link preview (UI v2 M6): the kept face. A final NBA game is drawn at its Final frame
// from its night's record (the winner's side: the result, where the price stood at the close,
// the stood-still marks when our bot had reached its cap, the winner's low, who moved the
// price); any other game gets its pre-game or live face from the same first-frame data as the
// page, never a result. Drawn per request, in the site's own fonts. Both reads share one
// OG_READ_MS budget, past a cold read's 2-5 s; a card drawn without data it should have had is
// kept by nobody (UNREAD_CACHE_CONTROL), so an unfurler's first request never pins it to the URL
// the page names.
import { etToday } from '@horagon/sdk'
import { ImageResponse } from 'next/og'
import { KeptCardImage } from '../../../components/og/kept-card'
import { cardHost } from '../../../components/og/poster'
import { UnreadPoster } from '../../../components/og/posters'
import { CARD_SIZE } from '../../../components/share-card'
import { cardCacheControl, gameCardOf, UNREAD_CACHE_CONTROL } from '../../../lib/og-card'
import { initialGame, initialStory } from '../../../lib/server/api'
import { OG_READ_MS } from '../../../lib/server/initial'
import { ogFonts } from '../../../lib/server/og-fonts'
import { decodedId } from './id'

export const alt = 'A Horagon game: the kept face, the matchup and the result or the live price'
export const size = CARD_SIZE
export const contentType = 'image/png'
export const dynamic = 'force-dynamic'

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // One budget for both reads: the night waits only what the game's read left.
  const deadline = Date.now() + OG_READ_MS
  const [{ game, now }, fonts] = await Promise.all([
    initialGame(decodedId(id), OG_READ_MS),
    ogFonts(),
  ])
  if (!game) {
    // The API did not answer in time, or there is no such game: the brand card, no needle.
    return new ImageResponse(<UnreadPoster host={cardHost()} />, {
      ...size,
      fonts,
      headers: { 'cache-control': UNREAD_CACHE_CONTROL },
    })
  }
  // Only a final game reads its night: the night lists final games alone.
  const tip = Math.floor(Date.parse(game.scheduledTipoff) / 1000)
  const final = game.status === 'final'
  const story = final ? await initialStory(etToday(tip), Math.max(0, deadline - Date.now())) : null
  const card = gameCardOf(game, story?.night ?? null, now)
  // A final game drawn without its night (the read failed, was late, or the night does not list
  // it yet: a found night is kept 10 min per instance) lacks its Final frame: nobody keeps it.
  const unread = final && !story?.night.games.some((x) => x.id === game.id)
  return new ImageResponse(<KeptCardImage card={card} host={cardHost()} />, {
    ...size,
    fonts,
    headers: { 'cache-control': unread ? UNREAD_CACHE_CONTROL : cardCacheControl(card) },
  })
}
