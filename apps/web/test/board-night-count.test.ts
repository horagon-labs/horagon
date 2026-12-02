// The board's game counts against GET /games (r-polish item 2). On the evening of ET 11-30 the
// home page headed the next night "Tue Dec 1 · 7 games" while GET /games listed that night's 8:
// the 24 h window cut the night's last tip-off (MIN @ POR, 04:00Z) off the list, and the 4 h
// window drops a night's first games the same way late in the night. Tip-offs and statuses are
// production's GET /api/v1/games?date=2026-11-30, ?date=2026-12-01 and the default list read on
// 2026-12-02 (14:22Z); only the ids, teams and tip-offs are used.
import type { Game } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import { boardModel } from '../lib/chrono/board'
import { isTonight, tonightGames } from '../lib/format'
import { ctaOf } from '../lib/server/hero'

const game = (id: string, tip: string, status: Game['status'] = 'scheduled'): Game => ({
  id,
  league: 'NBA',
  home: 'HOM',
  away: 'AWY',
  scheduledTipoff: tip,
  status,
  homeScore: 0,
  awayScore: 0,
  period: status === 'scheduled' ? 0 : 4,
  clockSecs: null,
  featured: false,
  modelProb: null,
  markets: [],
  updatedAt: tip,
})

/** ET 11-30: seven games, tip-offs 00:00Z to 03:00Z on 12-01. */
const NOV30 = [
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:30:00.000Z',
  '2026-12-01T00:30:00.000Z',
  '2026-12-01T01:00:00.000Z',
  '2026-12-01T01:00:00.000Z',
  '2026-12-01T03:00:00.000Z',
]
/** ET 12-01: eight games, the last (MIN @ POR) at 04:00Z on 12-02. */
const DEC1 = [
  '2026-12-02T00:00:00.000Z',
  '2026-12-02T00:00:00.000Z',
  '2026-12-02T00:30:00.000Z',
  '2026-12-02T01:00:00.000Z',
  '2026-12-02T01:30:00.000Z',
  '2026-12-02T02:00:00.000Z',
  '2026-12-02T03:00:00.000Z',
  '2026-12-02T04:00:00.000Z',
]
/** ET 12-02: eleven games, 00:00Z to 03:30Z on 12-03. */
const DEC2 = [
  '2026-12-03T00:00:00.000Z',
  '2026-12-03T00:00:00.000Z',
  '2026-12-03T00:30:00.000Z',
  '2026-12-03T01:00:00.000Z',
  '2026-12-03T01:00:00.000Z',
  '2026-12-03T01:00:00.000Z',
  '2026-12-03T01:00:00.000Z',
  '2026-12-03T01:00:00.000Z',
  '2026-12-03T01:00:00.000Z',
  '2026-12-03T02:00:00.000Z',
  '2026-12-03T03:30:00.000Z',
]

const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000)

describe('the board counts a night as GET /games lists it', () => {
  it('10:30 PM ET on 11-30: tonight 7, and the next night 8, not the 7 the 24 h edge left', () => {
    const now = secs('2026-12-01T03:30:00.000Z')
    // GET /games then: the ET night (11-30) and the next one (12-01), 15 games.
    const games = [
      ...NOV30.map((t, i) => game(`n30-${i}`, t, i === 6 ? 'live' : 'final')),
      ...DEC1.map((t, i) => game(`d1-${i}`, t)),
    ]
    // The 24 h window alone holds 7 of the 12-01 night's 8.
    expect(DEC1.filter((t) => isTonight(game('x', t), now * 1000))).toHaveLength(7)
    const m = boardModel(games, undefined, now, [])
    expect(m.label).toBe('Tonight · Mon Nov 30 · 7 games')
    expect(m.later.map((l) => [l.label, l.items.length])).toEqual([['Tue Dec 1 · 8 games', 8]])
    expect(m.items).toHaveLength(15)
  })

  it("10:30 PM ET on 11-30: the hero's CTA counts the 7 games the board heads, not 15", () => {
    const now = secs('2026-12-01T03:30:00.000Z')
    const games = [
      ...NOV30.map((t, i) => game(`n30-${i}`, t, i === 6 ? 'live' : 'final')),
      ...DEC1.map((t, i) => game(`d1-${i}`, t)),
    ]
    const cta = ctaOf({ state: 'later', games, upcoming: null, practice: null, now })
    expect(cta.kind).toBe('tonight')
    expect(cta.label).toBe("See tonight's 7 games")
    expect(boardModel(games, undefined, now, []).label).toBe('Tonight · Mon Nov 30 · 7 games')
  })

  it('11:30 PM ET on 12-01: the night keeps its first games past the 4 h edge', () => {
    const now = secs('2026-12-02T04:30:00.000Z')
    const games = [
      ...DEC1.map((t, i) => game(`d1-${i}`, t, i === 7 ? 'live' : 'final')),
      ...DEC2.map((t, i) => game(`d2-${i}`, t)),
    ]
    // The 4 h window alone drops the two 00:00Z games.
    expect(DEC1.filter((t) => isTonight(game('x', t, 'final'), now * 1000))).toHaveLength(6)
    const m = boardModel(games, undefined, now, [])
    expect(m.label).toBe('Tonight · Tue Dec 1 · 8 games')
    expect(m.list).toHaveLength(8)
    expect(m.later.map((l) => l.label)).toEqual(['Wed Dec 2 · 11 games'])
  })

  it('9:22 AM ET on 12-02 (production read at 14:22Z): tonight 11, the next night unlisted', () => {
    const now = secs('2026-12-02T14:22:00.000Z')
    const DEC3 = [
      '2026-12-04T00:30:00.000Z',
      '2026-12-04T01:00:00.000Z',
      '2026-12-04T03:00:00.000Z',
    ]
    const games = [
      ...DEC2.map((t, i) => game(`d2-${i}`, t)),
      ...DEC3.map((t, i) => game(`d3-${i}`, t)),
    ]
    const m = boardModel(games, undefined, now, [])
    expect(m.label).toBe('Tonight · Wed Dec 2 · 11 games')
    // No 12-03 game is inside 24 h, so that night is not pulled in.
    expect(m.later).toEqual([])
    expect(m.items).toHaveLength(11)
  })

  it('completes only nights the window touches, keeping the input order', () => {
    const now = secs('2026-12-01T03:30:00.000Z')
    const far = game('far', '2026-12-05T00:00:00.000Z')
    const games = [far, ...DEC1.map((t, i) => game(`d1-${i}`, t))]
    expect(tonightGames(games, now * 1000).map((g) => g.id)).toEqual(DEC1.map((_, i) => `d1-${i}`))
  })
})
