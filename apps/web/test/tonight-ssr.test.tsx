import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { boardGlyphs } from '../components/board-glyphs'
import { HERO_LINE, HERO_STEPS, HERO_SUB, Hero } from '../components/chrono/hero'
import { TonightBoard } from '../components/tonight-board'
import { WalletProvider } from '../components/wallet'
import { evening, NOW } from '../lib/chrono/fixtures'
import type { InitialBoard } from '../lib/server/initial'

// The board asks the router for a new frame (lib/use-refresh.ts); no app router here, and a
// server render runs no effect.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const page = (initial: InitialBoard) =>
  renderToStaticMarkup(
    <WalletProvider>
      <Hero />
      <TonightBoard glyphs={boardGlyphs()} initial={initial} />
    </WalletProvider>,
  )

describe('the first frame of / (R5)', () => {
  it('says what Horagon is and the three steps, word for word (first-screen C1, C3, C4)', () => {
    expect(HERO_LINE).toBe(
      'Call the winner while the NBA game is on. Open until our first read of the final.',
    )
    expect(HERO_SUB).toBe('Play money on Solana devnet. Free, no sign-up.')
    expect(HERO_STEPS).toEqual([
      'Pick a game.',
      'Back a team: each share pays 1 mUSDC if it wins.',
      'Watch the price beside the score; claim after the result.',
    ])
    const html = renderToStaticMarkup(<Hero />)
    expect(html).toContain('<h1 id="hero-title"')
    // S1 review: balanced, so the 1280 heading never leaves "final." alone on its second line.
    expect(html).toMatch(/<h1 id="hero-title" class="[^"]*text-balance/)
    // From sm up a sentence a line, so the balanced heading never breaks "game is / on.".
    expect(html).toContain(
      '<span class="sm:block">Call the winner while the NBA game is on.</span>',
    )
    expect(html).toContain('<span class="sm:block"> Open until our first read of the final.</span>')
    expect(html.match(/<li /g)).toHaveLength(3)
  })

  it('renders the rows from the server data, never "Setting the dial…"', () => {
    const html = page({ games: evening(), upcoming: null, now: NOW })
    expect(html).toContain('data-hero')
    expect(html.match(/href="\/game\//g)).toHaveLength(5)
    expect(html).toContain('MIL to win')
    expect(html).not.toContain('Setting the dial…')
    // The hero comes before the first row in the HTML.
    expect(html.indexOf('data-hero')).toBeLessThan(html.indexOf('href="/game/'))
  })

  it('puts the rows before the Night dial in the DOM, and folds the follow chips', () => {
    const html = page({ games: evening(), upcoming: null, now: NOW })
    // Focus and screen readers meet the rows first, as a phone shows them (WCAG 2.4.3); only the
    // desktop grid moves the dial column first.
    const rows = html.indexOf('href="/game/')
    const dial = html.indexOf('role="listbox"')
    expect(rows).toBeGreaterThan(0)
    expect(dial).toBeGreaterThan(rows)
    expect(html.indexOf('data-board-list')).toBeLessThan(dial)
    expect(html).toMatch(/<div class="[^"]*lg:order-first[^"]*"><div role="listbox"/)
    expect(html).not.toMatch(/\border-[12]\b/)
    expect(html).toMatch(
      /<details[^>]*data-follow[^>]*><summary[^>]*><svg [^>]*><use href="\/glyphs.svg#star-open"><\/use><\/svg>Follow teams/,
    )
    expect(html).toContain('>Tonight · Tue Nov 24 · 5 games</h2>')
  })

  it('says when the next games are on a night without any', () => {
    const tip = Date.parse('2026-11-28T00:00:00.000Z') / 1000
    const html = page({ games: [], upcoming: { tip, count: 4 }, now: NOW })
    expect(html).toContain('Next games: Fri, Nov 27 · 4 games from 7:00 PM ET')
    expect(html).toContain('No NBA games in the next 24 hours.')
  })

  it('falls back to the browser poll when the server had no data', () => {
    const html = page({ games: undefined, upcoming: null, now: NOW })
    expect(html).toContain('Setting the dial…')
  })
})
