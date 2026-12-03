// /verify/[market]: the result read (first screen v2 §6, S11a). The server reads our record once
// (the title, and every server part: the scoreline, the face, the movement, the stop box and the
// glossary, which ship no JS); the one client island, VerifyRun, places them and checks the result
// against the chain in the viewer's browser. It reads only public data and adds no API route, so
// it is not behind FLAG_VERIFY. Nothing on / imports it. The URL stays: posts and the on-chain
// record point at it. The printed sheet's QR code to this URL (S11b) is drawn here, on the
// server, and handed to the island as markup, so its encoder never reaches the browser. An
// address that names no market answers 404 (not-found.tsx).
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { ResultQr } from '../../../components/result-qr'
import { resultSlots } from '../../../components/result-read'
import { VerifyRun } from '../../../components/verify-run'
import { fullTitle, verifyMeta } from '../../../lib/meta'
import { verifyHref } from '../../../lib/print-sheet'
import { seedOf } from '../../../lib/result-read'
import { verifyTarget } from '../../../lib/server/api'
import { siteOrigin } from '../../../lib/server/site-origin'

type Props = { params: Promise<{ market: string }> }

/** A base58 Solana address, or null: anything else never reaches the API. */
function marketOf(raw: string): string | null {
  const m = decodeURIComponent(raw)
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m) ? m : null
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const market = marketOf((await params).market)
  await connection()
  const target = market ? await verifyTarget(market) : null
  const m = verifyMeta(target ?? undefined)
  const shared = { title: fullTitle(m.title), description: m.description }
  return {
    title: m.title,
    description: m.description,
    openGraph: { ...shared, type: 'website', siteName: 'Horagon' },
    twitter: { ...shared, card: 'summary_large_image' },
  }
}

export default async function VerifyPage({ params }: Props) {
  const market = marketOf((await params).market)
  await connection()
  if (!market) notFound()
  // The same cached lookup as the metadata above: one API read for both.
  const target = await verifyTarget(market)
  // Our record says no market has this address: a real 404. A late read (undefined) is not.
  if (target === null) notFound()
  const now = Math.floor(Date.now() / 1000)
  // The printed sheet's code to this page: it needs only the address, never our record, so the
  // island gets it even when it has to read the record itself.
  const origin = await siteOrigin()
  const qr = origin ? <ResultQr href={verifyHref(origin, market)} /> : null
  // Our record did not answer in time: the island asks again from the browser.
  if (target === undefined) return <VerifyRun market={market} seed={undefined} now={now} qr={qr} />
  const data = { market, game: target.game, resolution: target.resolution, night: target.night }
  return (
    <VerifyRun
      market={market}
      seed={seedOf(data)}
      slots={resultSlots(data, now)}
      now={now}
      qr={qr}
    />
  )
}
