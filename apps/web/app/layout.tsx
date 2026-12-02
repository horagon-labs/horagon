import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import { headers } from 'next/headers'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { entryMark } from '../components/board-glyphs'
import { ChronoMotion } from '../components/chrono/motion'
import { HomeMark } from '../components/chrono/wordmark'
import { PlayMoneyBanner } from '../components/play-money-banner'
import { ProofLine } from '../components/proof-line'
import { SiteFooter } from '../components/site-footer'
import { WalletProvider } from '../components/wallet'
import { WalletButton } from '../components/wallet-button'
import { DIAL_FLIGHT_SCRIPT, nonceOf } from '../lib/chrono/dial-flight'
import { COLORS } from '../lib/chrono/tokens'
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, siteUrl } from '../lib/meta'
import { peekRecord } from '../lib/server/api'
import './globals.css'

// Self-hosted (first screen v2 §8.2, S10): the committed OFL latin subsets in app/fonts, served
// from /_next/static/media, so no font host is reached at build or at runtime. Both are variable
// fonts: one file per family, preloaded. For Space Grotesk, adjustFontFallback (Arial) computes the
// metric-adjusted fallback from the file itself. JetBrains Mono falls back to a monospace face
// instead ('Horagon Mono Fallback' in globals.css, every glyph 0.6 em like the font's): an Arial
// stand-in is proportional, so each mono line changed width at the swap (CLS up to 0.015).
// Both pinned by test/fonts.test.ts, so the swap moves nothing.
const grotesk = localFont({
  src: './fonts/space-grotesk-latin.woff2',
  weight: '300 700',
  variable: '--font-grotesk',
  display: 'swap',
  adjustFontFallback: 'Arial',
})
const mono = localFont({
  src: './fonts/jetbrains-mono-latin.woff2',
  weight: '100 800',
  variable: '--font-jetbrains',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ["'Horagon Mono Fallback'"],
})

export const metadata: Metadata = {
  // Absolute share links (og:image, og:url) on the public site; localhost in a local build, and
  // Next's own default in a production build without HORAGON_PUBLIC_URL.
  metadataBase: siteUrl(process.env.HORAGON_PUBLIC_URL),
  title: { default: SITE_TITLE, template: `%s · ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    siteName: SITE_NAME,
    type: 'website',
  },
  twitter: { card: 'summary_large_image', title: SITE_TITLE, description: SITE_DESCRIPTION },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Light only (light branding review §4.9); the browser bar runs into the white header.
  colorScheme: 'only light',
  themeColor: COLORS['enamel-900'],
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request: its scripts carry that request's CSP nonce (proxy.ts). A
  // page prerendered at build time would hold scripts without one, and the browser would refuse
  // them.
  await connection()
  const nonce = nonceOf((await headers()).get('content-security-policy'))
  return (
    <html lang="en" className={`${grotesk.variable} ${mono.variable}`}>
      <head>
        {/* The dial flight by transform alone (M3, lib/chrono/dial-flight.ts). It must listen
            before the first frame (`pagereveal`), so it is inline in the head, with the nonce. */}
        {nonce ? (
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a constant of our own source, no input in it
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: DIAL_FLIGHT_SCRIPT }} />
        ) : null}
      </head>
      <body className="min-h-dvh pb-14 print:min-h-0 print:pb-0">
        <ChronoMotion>
          <WalletProvider>
            {/* Before the sticky header, so it scrolls away (§5.1); peeked, never awaited. */}
            <ProofLine record={peekRecord()} />
            <header className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border-b border-rule-faint bg-enamel-900 px-4 py-1.5 print:hidden">
              <HomeMark />
              {/* The chip's ◆ is drawn here, on the server: no glyph code in the layout chunk. */}
              <WalletButton entry={entryMark()} />
            </header>
            <main className="mx-auto max-w-6xl px-4 py-4 print:max-w-none print:p-0">
              {/* A screen tall at least: the footer starts below the first view, so a page that
                  streams in under it (the first screen's slots) never moves it in view (CLS 0).
                  svh, not dvh: the small viewport stays put while a phone's toolbar folds away,
                  so a scroll never moves the footer either. */}
              <div className="min-h-svh print:min-h-0">{children}</div>
              <SiteFooter />
            </main>
            <PlayMoneyBanner />
          </WalletProvider>
        </ChronoMotion>
      </body>
    </html>
  )
}
