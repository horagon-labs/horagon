// The hour before a game's market exists (the game page's right column): a countdown that ticks
// with the page's clock, when trading opens in the viewer's own time with the ET clock beside it,
// and where the opening price comes from, each fact with the page that proves it. For 10 min past
// the open it says the market is opening; then it goes, as it does once the game has started.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  BeforeOpen,
  beforeOpenFacts,
  countdownParts,
  countdownWords,
  localOpen,
  OPENING_GRACE_SECS,
  opensAtOf,
} from '../components/chrono/before-open'

// PHI @ ATL, ET 12-04: tip-off 7:00 PM ET (00:00Z), so the market opens 6:00 PM ET (23:00Z).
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
    .replace(/\s+/g, ' ')
    .trim()

describe('before the market opens', () => {
  it('opens 60 min before tip-off', () => {
    expect(opensAtOf(GAME)).toBe(OPENS)
  })

  it('counts down in hours, minutes and seconds, and says it to a screen reader to the minute', () => {
    const at = OPENS - (6 * 3600 + 52 * 60 + 7)
    expect(countdownParts(OPENS, at)).toEqual([
      ['6', 'h'],
      ['52', 'm'],
      ['07', 's'],
    ])
    expect(countdownParts(OPENS, OPENS - 125)).toEqual([
      ['2', 'm'],
      ['05', 's'],
    ])
    expect(countdownWords(OPENS, at)).toBe('6 hours 52 minutes')
    expect(countdownWords(OPENS, OPENS - 61)).toBe('1 minute')
    expect(countdownWords(OPENS, OPENS - 30)).toBe('under a minute')
  })

  it("puts the open in the viewer's own time, and nothing extra for a viewer on ET", () => {
    expect(localOpen(OPENS, 'Asia/Tokyo')).toEqual({ time: '8:00 AM', day: 'Sat, Dec 5' })
    expect(localOpen(OPENS, 'Europe/London')).toEqual({ time: '11:00 PM', day: 'Fri, Dec 4' })
    expect(localOpen(OPENS, 'America/New_York')).toBeNull()
    expect(localOpen(OPENS, 'America/Toronto')).toBeNull()
    expect(localOpen(OPENS, 'Not/AZone')).toBeNull()
  })

  it('draws the ET clock and day on the server, the countdown, and the three facts', () => {
    const html = renderToStaticMarkup(<BeforeOpen game={GAME} now={OPENS - (2 * 3600 + 38 * 60)} />)
    const t = text(html)
    expect(t).toContain('Before the market opens')
    expect(html).toContain('role="timer"')
    expect(t).toContain('Trading opens in 2 hours 38 minutes')
    expect(t).toContain('Opens 6:00 PM ET')
    expect(t).toContain('Fri, Dec 4')
    expect(t).not.toContain('your time')
    expect(t).toContain("It opens at our model's chance at 6:00 PM ET: now ATL 55% to win.")
    expect(t).toContain('Until fans trade, our disclosed bot sets the price from this model.')
    for (const href of ['/study', '/agent', '/limits']) expect(html).toContain(`href="${href}"`)
    expect(t).not.toMatch(/!|\bbet\b|\bodds\b/i)
  })

  it('names no number when the model has none', () => {
    const [first] = beforeOpenFacts({ ...GAME, modelProb: null })
    expect(first).toBe(
      "It opens at our model's chance at 6:00 PM ET. That opening price is written on chain and cannot change after.",
    )
  })

  it('says the market is opening for 10 min past the open, then goes', () => {
    const html = renderToStaticMarkup(<BeforeOpen game={GAME} now={OPENS + 60} />)
    expect(text(html)).toContain('Opening now')
    expect(html).not.toContain('role="timer"')
    expect(renderToStaticMarkup(<BeforeOpen game={GAME} now={OPENS + OPENING_GRACE_SECS} />)).toBe(
      '',
    )
  })

  it('draws nothing once the game started, or before the clock is read', () => {
    expect(
      renderToStaticMarkup(<BeforeOpen game={{ ...GAME, status: 'live' }} now={OPENS - 60} />),
    ).toBe('')
    expect(renderToStaticMarkup(<BeforeOpen game={GAME} now={0} />)).toBe('')
  })
})
