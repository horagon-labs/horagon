// A result's link preview (/verify/[market]), in the poster frame: "Check it yourself." and, once
// the game is final, its score from the market's own record. A read that was late draws the words
// and the gauge with no needle, kept by nobody (UNREAD_CACHE_CONTROL); a result that can no longer
// change (the house seed returned) is kept a year, anything else a minute. The record's three
// reads in a row get OG_READ_MS, past a page's first frame.
import { ImageResponse } from 'next/og'
import { cardHost } from '../../../components/og/poster'
import { VerifyPoster } from '../../../components/og/posters'
import { CARD_SIZE } from '../../../components/share-card'
import { cardCacheControl, UNREAD_CACHE_CONTROL } from '../../../lib/og-card'
import { verifyTarget } from '../../../lib/server/api'
import { OG_READ_MS } from '../../../lib/server/initial'
import { ogFonts } from '../../../lib/server/og-fonts'
import { marketOf } from './market'

export const alt = 'A Horagon result: the final score, to check against the chain'
export const size = CARD_SIZE
export const contentType = 'image/png'
export const dynamic = 'force-dynamic'

export default async function Image({ params }: { params: Promise<{ market: string }> }) {
  const market = marketOf((await params).market)
  const [target, fonts] = await Promise.all([
    market ? verifyTarget(market, OG_READ_MS) : Promise.resolve(null),
    ogFonts(),
  ])
  const settled = target?.game.status === 'final' && target.resolution.status === 'recycled'
  return new ImageResponse(<VerifyPoster target={target} host={cardHost()} />, {
    ...size,
    fonts,
    headers: {
      'cache-control': target === undefined ? UNREAD_CACHE_CONTROL : cardCacheControl({ settled }),
    },
  })
}
