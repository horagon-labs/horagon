// R33 (first-screen v2 S1): every link out of /verify, and the header wordmark on every page, is a
// plain <a>, never next/link. A page's CSP is fixed when its document loads, and /verify's
// connect-src carries https:; a soft navigation out of it would keep that wider policy on pages
// where the play key lives. A plain <a> loads the next page as a new document, with its own.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HomeMark } from '../components/chrono/wordmark'
import { ResultMissing, resultSlots } from '../components/result-read'
import { VerifyRun } from '../components/verify-run'
import { WalletProvider } from '../components/wallet'
import { seedOf } from '../lib/result-read'
import { DATA, MARKET as RESULT_MARKET } from './result-fixtures'

const WEB = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(WEB, f), 'utf8')

/** The /verify route and the views it renders; the result read (S11) once it exists. */
const VERIFY_FILES = [
  'app/verify/[market]/page.tsx',
  'app/verify/[market]/not-found.tsx',
  'components/verify-run.tsx',
  ...readdirSync(join(WEB, 'components'), { recursive: true, encoding: 'utf8' })
    .map((f) => `components/${f.replaceAll('\\', '/')}`)
    .filter((f) => /result-read[^/]*\.tsx?$/.test(f)),
]
const HEADER_FILES = ['app/layout.tsx', 'components/chrono/wordmark.tsx']

/** next/link, or the router it navigates with. */
const ROUTER =
  /from ['"]next\/link['"]|from ['"]next\/navigation['"]|\buseRouter\b|\brouter\.(push|replace|prefetch)\(/

/**
 * notFound() alone may come from next/navigation: it answers the request with a 404 on the server
 * and navigates nowhere. Any other import from there still fails the test.
 */
const NOT_FOUND_ONLY = /^import \{ notFound \} from 'next\/navigation'$/m

/** Every opening <a …> tag, and every element that names an href. */
const anchors = (html: string) => html.match(/<a\s[^>]*>/g) ?? []
const hrefs = (html: string) => html.match(/<\w+\s[^>]*\bhref="[^"]*"[^>]*>/g) ?? []

describe('plain links out of /verify and from the wordmark (R33)', () => {
  it('reads every /verify view and the header', () => {
    for (const f of [...VERIFY_FILES, ...HEADER_FILES])
      expect(existsSync(join(WEB, f)), f).toBe(true)
  })

  it('never imports next/link or the router there', () => {
    for (const f of [...VERIFY_FILES, ...HEADER_FILES]) {
      expect(read(f).replace(NOT_FOUND_ONLY, ''), f).not.toMatch(ROUTER)
    }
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
    const none = renderToStaticMarkup(<ResultMissing kind="not-found" />)
    expect(none).toMatch(/<a href="\/" class="[^"]*">See tonight&#x27;s games<\/a>/)
    const now = 1_796_035_872
    const view = renderToStaticMarkup(
      <WalletProvider>
        <VerifyRun
          market={RESULT_MARKET}
          seed={seedOf(DATA)}
          slots={resultSlots(DATA, now)}
          now={now}
        />
      </WalletProvider>,
    )
    expect(view).toMatch(/<a href="\/" class="[^"]*">See tonight&#x27;s games<\/a>/)
    expect(view).toMatch(/<a href="\/limits" class="[^"]*">What we keep/)
    // The movement's explorer links are plain <a> too, built from signatures.
    expect(view).toMatch(
      /<a href="https:\/\/explorer\.solana\.com\/tx\/[1-9A-HJ-NP-Za-km-z]+\?cluster=devnet"/,
    )
    // Every element with an href is an <a>: no other element navigates. A glyph's <use> names
    // its symbol in the same-origin sprite (components/glyph.tsx); it draws, it never navigates.
    for (const html of [none, view]) {
      const navigating = hrefs(html).filter((t) => !/^<use href="\/glyphs\.svg#[\w-]+"/.test(t))
      expect(
        navigating.every((t) => t.startsWith('<a ')),
        navigating.join(' '),
      ).toBe(true)
      expect(anchors(html).length).toBeGreaterThan(0)
    }
  })
})
