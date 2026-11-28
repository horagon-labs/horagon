// R33 (first-screen v2 S1): every link out of /verify, and the header wordmark on every page, is a
// plain <a>, never next/link. A page's CSP is fixed when its document loads, and /verify's
// connect-src carries https:; a soft navigation out of it would keep that wider policy on pages
// where the play key lives. A plain <a> loads the next page as a new document, with its own.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Resolution } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HomeMark } from '../components/chrono/wordmark'
import { VerifyView } from '../components/verify-view'

const WEB = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(WEB, f), 'utf8')

/** The /verify route and the views it renders; the result read (S11) once it exists. */
const VERIFY_FILES = [
  'app/verify/[market]/page.tsx',
  'components/verify-view.tsx',
  ...readdirSync(join(WEB, 'components'), { recursive: true, encoding: 'utf8' })
    .map((f) => `components/${f.replaceAll('\\', '/')}`)
    .filter((f) => /result-read[^/]*\.tsx?$/.test(f)),
]
const HEADER_FILES = ['app/layout.tsx', 'components/chrono/wordmark.tsx']

/** next/link, or the router it navigates with. */
const ROUTER =
  /from ['"]next\/link['"]|from ['"]next\/navigation['"]|\buseRouter\b|\brouter\.(push|replace|prefetch)\(/

const MARKET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const RESOLUTION: Resolution = {
  market: MARKET,
  kind: 'winner',
  status: 'finalized',
  outcome: 'yes',
  evidenceHash: null,
  evidenceUrl: null,
  createSig: null,
  haltSig: null,
  proposeSig: null,
  finalizeSig: null,
  recycleSig: null,
  externalLp: false,
  gameMarket: 'GameMarket11111111111111111111111111111111',
  proposedAt: null,
  challengeEndsAt: null,
}

/** Every opening <a …> tag, and every element that names an href. */
const anchors = (html: string) => html.match(/<a\s[^>]*>/g) ?? []
const hrefs = (html: string) => html.match(/<\w+\s[^>]*\bhref="[^"]*"[^>]*>/g) ?? []

describe('plain links out of /verify and from the wordmark (R33)', () => {
  it('reads every /verify view and the header', () => {
    for (const f of [...VERIFY_FILES, ...HEADER_FILES])
      expect(existsSync(join(WEB, f)), f).toBe(true)
  })

  it('never imports next/link or the router there', () => {
    for (const f of [...VERIFY_FILES, ...HEADER_FILES]) expect(read(f), f).not.toMatch(ROUTER)
  })

  it('puts the wordmark in the header through HomeMark, a plain <a> home', () => {
    expect(read('app/layout.tsx')).toMatch(/<header [^>]*>\s*<HomeMark \/>/)
    const html = renderToStaticMarkup(<HomeMark />)
    expect(html).toMatch(
      /^<a href="\/" aria-label="Horagon, tonight&#x27;s games" class="flex min-h-11 items-center">/,
    )
    expect(html.endsWith('</a>')).toBe(true)
    expect(anchors(html)).toHaveLength(1)
  })

  it('renders the way back from /verify as plain <a> links', () => {
    const none = renderToStaticMarkup(<VerifyView market={null} initial={null} />)
    expect(none).toMatch(/<a href="\/" class="[^"]*">Back to tonight&#x27;s games<\/a>/)
    const view = renderToStaticMarkup(
      <VerifyView
        market={MARKET}
        initial={{ gameId: 'nba-401909330', away: 'ATL', home: 'BOS', resolution: RESOLUTION }}
      />,
    )
    expect(view).toMatch(/<a href="\/game\/nba-401909330" class="[^"]*">Back to the game<\/a>/)
    // Every element with an href is an <a>: no other element navigates.
    for (const html of [none, view]) {
      expect(hrefs(html).every((t) => t.startsWith('<a '))).toBe(true)
      expect(anchors(html).length).toBeGreaterThan(0)
    }
  })
})
