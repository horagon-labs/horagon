// The site's own origin, for the printed result's QR code (first screen v2 §6 "Print"): what the
// layout's metadataBase uses (siteUrl, from HORAGON_PUBLIC_URL), else the host this request came
// to, so a production build without the variable still prints its own address, never localhost.
import { headers } from 'next/headers'
import { siteUrl } from '../meta'

/** A host header we accept: a DNS name or an IP, with an optional port. Nothing else. */
const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i

export async function siteOrigin(): Promise<string | null> {
  const configured = siteUrl(process.env.HORAGON_PUBLIC_URL)
  if (configured) return configured.origin
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host')
  if (!host || !HOST.test(host)) return null
  const proto = h.get('x-forwarded-proto') === 'http' ? 'http' : 'https'
  return `${proto}://${host}`
}
