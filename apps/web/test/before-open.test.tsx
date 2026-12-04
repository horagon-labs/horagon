// The hour before a game's market exists (the game page's right column): when trading opens, as
// a clock time and a countdown, and where the opening price comes from, each fact with the page
// that proves it. Gone once the open has passed or the game has started.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BeforeOpen, beforeOpenFacts, opensAtOf, untilOpen } from '../components/chrono/before-open'

// PHI @ ATL, ET 12-04: tip-off 7:00 PM ET (00:00Z), so the market opens 6:00 PM ET.
const GAME = {
  home: 'ATL',
  modelProb: 0.5546,
  scheduledTipoff: '2026-12-05T00:00:00.000Z',
  status: 'scheduled' as const,
}
const OPENS = Date.parse('2026-12-04T23:00:00Z') / 1000

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

describe('before the market opens', () => {
  it('opens 60 min before tip-off', () => {
    expect(opensAtOf(GAME)).toBe(OPENS)
  })

  it('says when trading opens, how long until then, and where the opening price comes from', () => {
    const html = renderToStaticMarkup(<BeforeOpen game={GAME} now={OPENS - (2 * 3600 + 38 * 60)} />)
    const t = text(html)
    expect(t).toContain('Trading opens 6:00 PM ET')
    expect(t).toContain('in 2 h 38 min')
    expect(t).toContain("It opens at our model's chance at 6:00 PM ET: now ATL 55% to win.")
    expect(t).toContain('Until fans trade, our disclosed bot sets the price from this model.')
    for (const href of ['/study', '/agent', '/limits']) expect(html).toContain(`href="${href}"`)
    expect(t).not.toMatch(/!|\bbet\b|\bodds\b/i)
  })

  it('counts down to the minute', () => {
    const sp = (x: string) => x.replace(/ /g, ' ')
    expect(sp(untilOpen(OPENS, OPENS - (7 * 3600 + 15 * 60 + 19)))).toBe('7 h 15 min')
    expect(sp(untilOpen(OPENS, OPENS - 42 * 60))).toBe('42 min')
    expect(sp(untilOpen(OPENS, OPENS - 30))).toBe('under 1 min')
  })

  it('names no number when the model has none', () => {
    const [first] = beforeOpenFacts({ ...GAME, modelProb: null })
    expect(first).toBe(
      "It opens at our model's chance at 6:00 PM ET. That opening price is written on chain and cannot change after.",
    )
  })

  it('draws nothing once the open has passed, once the game started, or before the clock is read', () => {
    expect(renderToStaticMarkup(<BeforeOpen game={GAME} now={OPENS} />)).toBe('')
    expect(
      renderToStaticMarkup(<BeforeOpen game={{ ...GAME, status: 'live' }} now={OPENS - 60} />),
    ).toBe('')
    expect(renderToStaticMarkup(<BeforeOpen game={GAME} now={0} />)).toBe('')
  })
})
