// "The needle tells who moved it" (M4): the words right after the price say who moved it, and
// the Tape carries one tick per swap by who sent it (v2 §2.3 row 6), counted from the API's moves
// and never inferred. The dial draws no who-moved mark (§2.1 drops them; §2.2 one pattern per
// meaning). The closing pulse is drawn only in a market's last minutes.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WhoMoved } from '../components/chrono/agent-line'
import { Dial, type DialProps } from '../components/chrono/dial'
import { GameScreen } from '../components/chrono/game-screen'
import { stillSlots, Tape } from '../components/chrono/tape'
import { lastMoveLead, whoMoved } from '../lib/agent'
import { chartSeries } from '../lib/chart'
import { activity, detail, game, history, market, NOW } from '../lib/chrono/fixtures'
import { gameDial, ringStart } from '../lib/chrono/game'
import { lastMover, tapeMoves } from '../lib/chrono/moves'

const BASE: DialProps = {
  price: 0.62,
  modelProb: 0.64,
  timeLeft: 0.4,
  state: 'live',
  label: 'BOS to win, 62%',
  caption: 'BOS to win',
}
const dial = (over: Partial<DialProps> = {}) => renderToStaticMarkup(<Dial {...BASE} {...over} />)

// The history fixture's times: t + 0, 60, 100, 120, 180, 240, 300, 400.
const t = NOW - 900
const MKT = market().pubkey
const SLOTS = (() => {
  const s = chartSeries(history(), MKT)
  return stillSlots(s.market, s.model)
})()
const MOVES = [
  { ts: t - 50, by: 'agent' as const },
  { ts: t + 100, by: 'fan' as const },
  { ts: t + 230, by: 'other' as const },
  { ts: t + 9_000, by: 'agent' as const },
]

const count = (html: string, by: string) => html.split(`data-tape-move="${by}"`).length - 1

describe('tapeMoves: each move on the last Tape time at or before it landed', () => {
  it("snaps to the Tape's own times, so the chart can always place a tick", () => {
    expect(SLOTS).toEqual([0, 60, 100, 120, 180, 240, 300, 400].map((d) => t + d))
    expect(tapeMoves(MOVES, SLOTS)).toEqual([
      // Before the first time: the first; on a time: that time; between: the one before.
      { time: t, by: 'agent' },
      { time: t + 100, by: 'fan' },
      { time: t + 180, by: 'other' },
      // After the last time: the last.
      { time: t + 400, by: 'agent' },
    ])
  })

  it('draws nothing it was not given, and names the newest mover', () => {
    expect(tapeMoves(undefined, SLOTS)).toEqual([])
    expect(tapeMoves([], SLOTS)).toEqual([])
    expect(tapeMoves(MOVES, [])).toEqual([])
    expect(lastMover(MOVES)).toBe('agent')
    expect(lastMover([{ ts: 1, by: 'fan' }])).toBe('fan')
    expect(lastMover(undefined)).toBeNull()
  })

  it('keeps the time ring of gameDial: the market start, else tip-off - 60 min', () => {
    const g = game()
    const tip = Math.floor(Date.parse(g.scheduledTipoff) / 1000)
    expect(ringStart(g, null)).toBe(tip - 3_600)
    expect(ringStart(g, t)).toBe(t)
  })
})

describe('the ticks on the Tape: shaped by who moved the price', () => {
  const tape = (moves?: typeof MOVES) =>
    renderToStaticMarkup(
      <Tape history={history()} market={MKT} home="CLE" away="MEM" moves={moves} />,
    )

  it("draws one tick per move at its time's place: hollow bar, filled bar, thin rule", () => {
    const html = tape(MOVES)
    expect(html).toContain('data-tape-moves="4"')
    expect([count(html, 'agent'), count(html, 'fan'), count(html, 'other')]).toEqual([2, 1, 1])
    expect(html).toMatch(
      /class="[^"]*border border-ink bg-surface-raised" [^>]*data-tape-move="agent"/,
    )
    expect(html).toMatch(/class="[^"]*w-1 bg-ink" [^>]*data-tape-move="fan"/)
    expect(html).toMatch(/class="[^"]*w-px bg-ink-muted" [^>]*data-tape-move="other"/)
    // Slot middles of 8 slots: the first at 6.25%, t + 100 at 31.25%, the last at 93.75%.
    expect(html).toMatch(/left:6\.25%" data-tape-move="agent"/)
    expect(html).toMatch(/left:31\.25%" data-tape-move="fan"/)
    expect(html).toMatch(/left:93\.75%" data-tape-move="agent"/)
  })

  it('names the three shapes in its legend, only when it draws ticks', () => {
    const html = tape(MOVES)
    for (const by of ['agent', 'fan', 'other']) expect(html).toContain(`data-move-glyph="${by}"`)
    expect(html).toMatch(/data-move-glyph="agent"><\/span>Our bot/)
    expect(html).toMatch(/data-move-glyph="fan"><\/span>Fans/)
    expect(html).toMatch(/data-move-glyph="other"><\/span>Others/)
    // Only the shapes drawn: with our bot alone, one entry.
    const bot = tape(MOVES.filter((m) => m.by === 'agent'))
    expect(bot.match(/data-move-glyph=/g)).toHaveLength(1)
    expect(bot).toMatch(
      /<span data-tape-legend="true">(<span[^>]*>){2}<\/span>Our bot<\/span><\/span>/,
    )
    for (const none of [tape(), tape([])]) {
      expect(none).not.toContain('data-tape-move')
      expect(none).not.toContain('data-move-glyph')
    }
  })

  it("draws Horagon's fleet agents' moves as ours, apart from others, and names them", () => {
    const fleet = [
      { ts: t + 100, by: 'other' as const, fleet: true as const },
      { ts: t + 230, by: 'other' as const },
    ]
    expect(tapeMoves(fleet, SLOTS).map((m) => m.by)).toEqual(['fleet', 'other'])
    expect(lastMover([fleet[0] as (typeof fleet)[0]])).toBe('fleet')
    const html = renderToStaticMarkup(
      <Tape history={history()} market={MKT} home="CLE" away="MEM" moves={fleet} />,
    )
    expect([count(html, 'fleet'), count(html, 'other')]).toEqual([1, 1])
    expect(html).toMatch(
      /class="[^"]*border border-ink-muted bg-surface-raised" [^>]*data-tape-move="fleet"/,
    )
    expect(html).toMatch(/data-move-glyph="fleet"><\/span>Our fleet/)
    expect(html).toMatch(/data-move-glyph="other"><\/span>Others/)
  })
})

describe('the dial draws no who-moved mark (v2 §2.1, §2.2)', () => {
  it('keeps no tick of a move on any face', () => {
    for (const state of ['live', 'closing', 'closed', 'resolved'] as const) {
      expect(dial({ state, secsLeft: 30 })).not.toMatch(/data-move|data-tape-move/)
    }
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

  it('keeps the counts as plain words under the dial', () => {
    const html = renderToStaticMarkup(<WhoMoved activity={fans} trading />)
    expect(html).toContain(whoMoved(fans, true).tally)
    expect(html).not.toContain('data-move-glyph')
  })

  it("draws the Tape's ticks on the game page only beside those words", () => {
    const g = detail({
      activity: activity({
        agent: { swaps: 2, wallets: 1, volumeUsdc: '20', wallet: 'Agent' },
        moves: MOVES.filter((m) => m.by === 'agent'),
      }),
    })
    const m = g.markets[0]
    const html = renderToStaticMarkup(
      <GameScreen
        game={g}
        history={history()}
        dial={gameDial(g, m, t, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    expect(count(html, 'agent')).toBe(2)
    expect(html).toContain('data-move-glyph="agent"')
    expect(html).toContain('our bot 2')
    // Nothing on the dial: the ticks are the Tape's alone.
    expect(html.slice(0, html.indexOf('data-tape='))).not.toContain('data-tape-move')
  })
})
