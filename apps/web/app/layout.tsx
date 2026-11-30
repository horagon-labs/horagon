import type { Metadata, Viewport } from 'next'
import { JetBrains_Mono, Space_Grotesk } from 'next/font/google'
import { headers } from 'next/headers'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { ChronoMotion } from '../components/chrono/motion'
import { HomeMark } from '../components/chrono/wordmark'
import { PlayMoneyBanner } from '../components/play-money-banner'
import { WalletProvider } from '../components/wallet'
import { WalletButton } from '../components/wallet-button'
import { DIAL_FLIGHT_SCRIPT, nonceOf } from '../lib/chrono/dial-flight'
import { COLORS } from '../lib/chrono/tokens'
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, siteUrl } from '../lib/meta'
import './globals.css'

// Self-hosted at build time, so no layout shift (spec 2.2).
const grotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-grotesk', display: 'swap' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' })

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
      <body className="min-h-dvh pb-14">
        <ChronoMotion>
          <WalletProvider>
            <header className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border-b border-rule-faint bg-enamel-900 px-4 py-1.5">
              <HomeMark />
              <WalletButton />
            </header>
            <main className="mx-auto max-w-6xl px-4 py-4">{children}</main>
            <PlayMoneyBanner />
          </WalletProvider>
        </ChronoMotion>
      </body>
    </html>
  )
}
