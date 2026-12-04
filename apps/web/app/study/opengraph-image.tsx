// The link preview of /study, in the poster frame: the page's claim and one count from GET /proof,
// the opening prices written on chain. The proof read gets OG_READ_MS, past a cold read; a card drawn without it keeps its
// words, draws the gauge with no needle and is kept by nobody (UNREAD_CACHE_CONTROL), so an
// unfurler's first request never pins it to the page.
import { ImageResponse } from 'next/og'
import { cardHost } from '../../components/og/poster'
import { StudyPoster } from '../../components/og/posters'
import { CARD_SIZE } from '../../components/share-card'
import { cardCacheControl, UNREAD_CACHE_CONTROL } from '../../lib/og-card'
import { proofWithin } from '../../lib/server/api'
import { OG_READ_MS } from '../../lib/server/initial'
import { ogFonts } from '../../lib/server/og-fonts'

export const alt = "How Horagon's model is checked: the opening prices written on chain"
export const size = CARD_SIZE
export const contentType = 'image/png'
export const dynamic = 'force-dynamic'

export default async function Image() {
  const [proof, fonts] = await Promise.all([proofWithin(OG_READ_MS), ogFonts()])
  return new ImageResponse(<StudyPoster proof={proof} host={cardHost()} />, {
    ...size,
    fonts,
    headers: {
      'cache-control': proof ? cardCacheControl({ settled: false }) : UNREAD_CACHE_CONTROL,
    },
  })
}
