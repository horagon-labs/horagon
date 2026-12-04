// The link preview of /docs, in the poster frame: the page's claim and what a builder can call. No
// data, so it is built once, in the site's own fonts.
import { ImageResponse } from 'next/og'
import { cardHost } from '../../components/og/poster'
import { DocsPoster } from '../../components/og/posters'
import { CARD_SIZE } from '../../components/share-card'
import { ogFonts } from '../../lib/server/og-fonts'

export const alt = 'Horagon docs: the open API, an MCP server and an agent kit'
export const size = CARD_SIZE
export const contentType = 'image/png'

export default async function Image() {
  return new ImageResponse(<DocsPoster host={cardHost()} />, { ...size, fonts: await ogFonts() })
}
