// The link preview of / (R5), in the poster frame: what Horagon is, in three short lines, and the
// brand gauge. No data, so it is built once, in the site's own fonts.
import { ImageResponse } from 'next/og'
import { cardHost } from '../components/og/poster'
import { HomePoster } from '../components/og/posters'
import { CARD_SIZE } from '../components/share-card'
import { ogFonts } from '../lib/server/og-fonts'

export const alt = 'Horagon: game-day NBA markets, play money on Solana devnet'
export const size = CARD_SIZE
export const contentType = 'image/png'

export default async function Image() {
  return new ImageResponse(<HomePoster host={cardHost()} />, { ...size, fonts: await ogFonts() })
}
