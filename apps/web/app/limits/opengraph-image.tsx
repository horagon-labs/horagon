// The link preview of /limits, in the poster frame: the page's claim and the needle stopped at a brass pin. No data, so it is
// built once, in the site's own fonts.
import { ImageResponse } from 'next/og'
import { cardHost } from '../../components/og/poster'
import { LimitsPoster } from '../../components/og/posters'
import { CARD_SIZE } from '../../components/share-card'
import { ogFonts } from '../../lib/server/og-fonts'

export const alt =
  'Horagon limits: what you can check on chain yourself, and where the guarantee stops'
export const size = CARD_SIZE
export const contentType = 'image/png'

export default async function Image() {
  return new ImageResponse(<LimitsPoster host={cardHost()} />, { ...size, fonts: await ogFonts() })
}
