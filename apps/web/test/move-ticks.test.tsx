// "The needle tells who moved it" (M4): a tick per move on the dial's time ring, coloured and
// shaped by who sent it, counted from the API's moves and never inferred; the words right after
// the price name the shapes and who moved it last; the closing pulse is drawn only in a market's
// last minutes; a needle's first frame stays the plain markup every other test reads.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WhoMoved } from '../components/chrono/agent-line'
import { Dial, type DialProps } from '../components/chrono/dial'
import { GameScreen } from '../components/chrono/game-screen'
import { lastMoveLead, whoMoved } from '../lib/agent'
import { activity, detail, game, market, NOW } from '../lib/chrono/fixtures'
import { dialTicks, gameDial, ringStart } from '../lib/chrono/game'
import { timeLeftFraction } from '../lib/chrono/geometry'
import { lastMover, moveTicks } from '../lib/chrono/moves'

const BASE: DialProps = {
  price: 0.62,
  modelProb: 0.64,
  timeLeft: 0.4,
  state: 'live',
  label: 'BOS to win, 62%',
  caption: 'BOS to win',
}
const dial = (over: Partial<DialProps> = {}) => renderToStaticMarkup(<Dial {...BASE} {...over} />)

const START = NOW - 6_000
const END = NOW + 4_000
const MOVES = [
  { ts: START + 600, by: 'agent' as const },
  { ts: START + 1_800, by: 'fan' as const },
  { ts: START + 3_000, by: 'other' as const },
  { ts: NOW - 30, by: 'agent' as const },
]

const count = (html: string, by: string) => html.split(`data-move="${by}"`).length - 1

describe('moveTicks: each move where the ring ended when it landed', () => {
  it('places a move at 360 × the share of the ring left at its block time', () => {
    const ticks = moveTicks(MOVES, START, END)
    expect(ticks.map((t) => t.by)).toEqual(['agent', 'fan', 'other', 'agent'])
    MOVES.forEach((m, i) => {
      expect(ticks[i]?.angle).toBeCloseTo(360 * timeLeftFraction(START, END, m.ts), 1)
    })
    // Every move is on spent time: never inside the arc still to trade.
    const left = 360 * timeLeftFraction(START, END, NOW)
    for (const t of ticks) expect(t.angle).toBeGreaterThanOrEqual(left)
  })

  it('draws nothing it was not given, and names the newest mover', () => {
    expect(moveTicks(undefined, START, END)).toEqual([])
    expect(moveTicks([], START, END)).toEqual([])
    expect(lastMover(MOVES)).toBe('agent')
    expect(lastMover([{ ts: 1, by: 'fan' }])).toBe('fan')
    expect(lastMover(undefined)).toBeNull()
  })

  it('uses the time ring of gameDial: the market start, else tip-off - 60 min', () => {
    const g = game()
    const m = market()
    const tip = Math.floor(Date.parse(g.scheduledTipoff) / 1000)
    expect(ringStart(g, null)).toBe(tip - 3_600)
    expect(ringStart(g, START)).toBe(START)
    const ticks = dialTicks({ ...g, activity: activity({ moves: MOVES }) }, m, START)
    expect(ticks).toEqual(moveTicks(MOVES, START, m.endTs))
    // The ring and the ticks agree: the live arc ends where a move landing now would sit.
    const d = gameDial(g, m, START, null, NOW)
    const now = moveTicks([{ ts: NOW, by: 'fan' }], START, m.endTs)[0]?.angle ?? 0
    expect(now).toBeCloseTo(360 * d.timeLeft, 0)
    expect(dialTicks({ ...g, activity: activity({ moves: MOVES }) }, undefined, START)).toEqual([])
  })
})

describe('the ticks on the Dial: coloured and shaped by who moved the price', () => {
  const ticks = moveTicks(MOVES, START, END)

  it('draws one mark per move: a brass bar, an ink dot, a hollow muted square', () => {
    const html = dial({ moves: ticks })
    expect(html).toContain('data-moves="4"')
    expect([count(html, 'agent'), count(html, 'fan'), count(html, 'other')]).toEqual([2, 1, 1])
    expect(html).toMatch(/<line [^>]*class="stroke-brass" data-move="agent"/)
    expect(html).toMatch(/<circle [^>]*r="2" class="fill-ink" data-move="fan"/)
    expect(html).toMatch(
      /<rect [^>]*class="fill-surface-raised stroke-ink-muted" data-move="other"/,
    )
  })

  it('draws no tick on a loading face, nor without moves', () => {
    expect(dial({ moves: ticks, loading: true })).not.toContain('data-move')
    expect(dial({ moves: [] })).not.toContain('data-moves')
    expect(dial()).not.toContain('data-moves')
  })

  it('keeps every tick in reduced motion: nothing about them moves', () => {
    expect(count(dial({ moves: ticks, reduced: true }), 'agent')).toBe(2)
  })
})

describe('the closing pulse: only in the last minutes', () => {
  it('is drawn at the ring end while closing, faster in the last minute', () => {
    const near = dial({ state: 'closing', timeLeft: 0.02, secsLeft: 180 })
    expect(near).toMatch(/class="deadline-pulse stroke-live" data-deadline="near"/)
    const last = dial({ state: 'closing', timeLeft: 0.005, secsLeft: 45 })
    expect(last).toContain('data-deadline="last"')
  })

  it.each(['live', 'pre', 'closed', 'halted', 'proposed', 'resolved'] as const)(
    'is not drawn while %s',
    (state) => {
      expect(dial({ state, secsLeft: 30 })).not.toContain('deadline-pulse')
    },
  )

  it('is not drawn on a loading face, nor on a face not told the seconds left (the crown)', () => {
    expect(dial({ state: 'closing', loading: true, secsLeft: 30 })).not.toContain('deadline-pulse')
    expect(dial({ state: 'closing' })).not.toContain('deadline-pulse')
  })
})

describe('the words right after the price name who moved it (M4)', () => {
  const fans = activity({
    agent: { swaps: 2, wallets: 1, volumeUsdc: '20', wallet: 'Agent' },
    fans: { swaps: 1, wallets: 1, volumeUsdc: '5' },
    others: { swaps: 1, wallets: 1, volumeUsdc: '1' },
    moves: MOVES,
  })

  it('names the newest mover once fans trade', () => {
    expect(whoMoved(fans, true).lead).toBe(
      'Our disclosed bot moved this price last. Fans trade it too.',
    )
    const fanLast = { ...fans, moves: [...MOVES, { ts: NOW, by: 'fan' as const }] }
    expect(whoMoved(fanLast, true).lead).toBe(
      'A fan moved this price last. Our disclosed bot trades it too.',
    )
    expect(whoMoved(fanLast, false).lead).toBe(
      'A fan made the last move here. Our disclosed bot traded too.',
    )
    // With no list (an older API) or another wallet last, the plain line stays.
    expect(whoMoved({ ...fans, moves: undefined }, true).lead).toBe(
      'Fans and our disclosed bot move this price. Your call moves it too.',
    )
    expect(lastMoveLead('other', false)).toBe('Fans and our disclosed bot moved this price.')
  })

  it('is never longer than the plain line, so a new mover moves nothing below it', () => {
    const plain = lastMoveLead(null, true).length
    for (const by of ['agent', 'fan', 'other'] as const) {
      for (const trading of [true, false]) {
        expect(lastMoveLead(by, trading).length).toBeLessThanOrEqual(plain)
      }
    }
  })

  it('draws each count beside its tick shape when the dial has ticks', () => {
    const html = renderToStaticMarkup(<WhoMoved activity={fans} trading marks />)
    expect(html).toContain('Moves: <svg')
    for (const by of ['agent', 'fan', 'other']) expect(html).toContain(`data-move-glyph="${by}"`)
    expect(html).toMatch(/data-move-glyph="agent">.*<\/svg>our bot 2/)
    expect(html).toMatch(/data-move-glyph="fan">.*<\/svg>fans 1/)
    expect(html).toMatch(/data-move-glyph="other">.*<\/svg>others 1/)
    // The words are the same words: a reader of the text alone loses nothing.
    expect(html.replace(/<svg[\s\S]*?<\/svg>/g, '')).toContain(whoMoved(fans, true).tally)
    expect(renderToStaticMarkup(<WhoMoved activity={fans} trading />)).not.toContain('<svg')
  })

  it('draws the ticks on the game page only beside those words', () => {
    const g = detail({
      activity: activity({
        agent: { swaps: 2, wallets: 1, volumeUsdc: '20', wallet: 'Agent' },
        moves: MOVES.filter((m) => m.by === 'agent'),
      }),
    })
    const m = g.markets[0]
    const screen = (moves = dialTicks(g, m, START)) =>
      renderToStaticMarkup(
        <GameScreen
          game={g}
          history={undefined}
          dial={gameDial(g, m, START, null, NOW)}
          moves={moves}
          now={NOW}
          stale={false}
          crown={null}
          positionCard={null}
        />,
      )
    const html = screen()
    expect(count(html, 'agent')).toBe(2)
    expect(html).toContain('data-move-glyph="agent"')
    expect(html).toContain('our bot 2')
    const none = screen([])
    expect(none).not.toContain('data-move')
    expect(none).not.toContain('data-move-glyph')
  })
})
