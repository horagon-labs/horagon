import type { NextConfig } from 'next'

/** The table of API error codes: /docs, one row per code, its id the code's fragment. */
export const API_ERRORS_DOC = '/docs'

/** The headers of /sw.js (docs/clutch-window.md 11.2), pinned by test/csp.test.ts. */
export const SW_HEADERS = [
  { key: 'Cache-Control', value: 'no-cache' },
  { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
  { key: 'Content-Security-Policy', value: "default-src 'self'" },
]

const config: NextConfig = {
  // Workspace packages ship TypeScript sources (api, db) or ESM (sdk); Next compiles them.
  transpilePackages: ['@horagon/sdk', '@horagon/api', '@horagon/db'],
  // Server-only dependencies with native or dynamic requires stay outside the bundle.
  serverExternalPackages: ['pino', 'postgres', '@electric-sql/pglite'],
  poweredByHeader: false,
  // The stylesheet rides inside each page's HTML as a <style> tag rather than as a second request:
  // a phone on a weak network once got the page but not /_next/static/…css and drew bare HTML
  // (Dec 2026, a reload fixed it). One response now carries the page and its look, and the first
  // paint waits on no extra round trip. The cost: about 13 KB more per document load.
  experimental: { inlineCss: true },
  // The cluster name (not a secret) reaches the browser, so explorer links match the cluster.
  env: { NEXT_PUBLIC_HORAGON_CLUSTER: process.env.HORAGON_CLUSTER ?? 'devnet' },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        // The ping worker (docs/clutch-window.md 11.2): always revalidated, so a fix or the
        // kill switch reaches every browser, and a policy of its own (it is outside proxy.ts).
        source: '/sw.js',
        headers: SW_HEADERS,
      },
    ]
  },
  // An API error's `type` (packages/api/src/problem.ts) is /docs/errors#<code> on this origin.
  // The path sends a reader to /docs, and the browser keeps the fragment: the code's own row.
  async redirects() {
    return [{ source: '/docs/errors', destination: API_ERRORS_DOC, permanent: false }]
  },
}

export default config
