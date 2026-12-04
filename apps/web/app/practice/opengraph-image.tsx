// The link preview of /practice, in the poster frame: the page's claim and the brand gauge with the replay's speed on its face. No data, so it is
// built once, in the site's own fonts.
import { ImageResponse } from 'next/og'
import { cardHost } from '../../components/og/poster'
import { PracticePoster } from '../../components/og/posters'
import { CARD_SIZE } from '../../components/share-card'
import { ogFonts } from '../../lib/server/og-fonts'

export const alt = 'Horagon Practice: a recorded NBA game replayed on Solana devnet'
export const size = CARD_SIZE
export const contentType = 'image/png'

export default async function Image() {
  return new ImageResponse(<PracticePoster host={cardHost()} />, {
    ...size,
    fonts: await ogFonts(),
  })
}
