import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Scorebug } from '../components/chrono/scorebug'
import { scrollKey, stillPoints, Tape } from '../components/chrono/tape'
import { game, history, market, NOW } from '../lib/chrono/fixtures'
import { findRuns } from '../lib/chrono/runs'
import { periodLabel, periodStarts, runMarkers, tapePercent, tapeTime } from '../lib/chrono/tape'
import { COLORS } from '../lib/chrono/tokens'

const MKT = market().pubkey
const TEAMS = { home: 'CLE', away: 'MEM' }
const t = NOW - 900

describe('tape (spec 3.2)', () => {
  it('starts a quarter line where the period goes up, labelled the way the clock says it', () => {
    expect(periodStarts(history().snapshots)).toEqual([{ ts: t + 60, period: 3, label: 'Q3' }])
    expect([4, 5, 6].map(periodLabel)).toEqual(['Q4', 'OT', '2OT'])
  })

  it('reads every chart time as unix seconds for the ET axis', () => {
    expect(tapeTime(NOW as Parameters<typeof tapeTime>[0])).toBe(NOW)
    expect(tapeTime('2026-11-25T02:08:00Z')).toBe(NOW)
    expect(tapeTime({ year: 2026, month: 11, day: 25 })).toBe(Date.UTC(2026, 10, 25) / 1000)
  })

  it('reads axis and crosshair prices inside 0-100%, with no float noise at the edges', () => {
    expect(tapePercent(-0.02)).toBe('0%')
    expect(tapePercent(1.02)).toBe('100%')
    expect(tapePercent(1e-12)).toBe('0%')
    expect(tapePercent(1 - 1e-12)).toBe('100%')
    expect(tapePercent(0.004)).toBe('<1%')
    expect(tapePercent(0.996)).toBe('>99%')
    expect(tapePercent(0.5)).toBe('50%')
  })

  it('marks a run at its last basket on the model line, in ink-muted: the words say whose', () => {
    const runs = findRuns(history(), MKT)
    expect(runMarkers(runs, TEAMS, new Set([t + 240]))).toEqual([
      {
        time: t + 240,
        position: 'aboveBar',
        shape: 'circle',
        color: COLORS['ash-400'],
        text: 'CLE 8–0',
      },
    ])
    expect(runMarkers(runs, TEAMS, new Set([t + 239]))).toEqual([])
  })

  it('names its two lines and the ET axis', () => {
    const html = renderToStaticMarkup(
      <Tape history={history()} market={MKT} home="CLE" away="MEM" />,
    )
    expect(html).toContain('━ Market (CLE to win)')
    expect(html).not.toContain('wins')
    expect(html).toContain('┅ Model')
    expect(html).toContain('Times in ET')
  })
})

describe('the Tape on intent (first-screen v2 S4, spec 11.3)', () => {
  const html = () =>
    renderToStaticMarkup(<Tape history={history()} market={MKT} home="CLE" away="MEM" />)

  it('first draws the same two lines still, from the same history, in the chart’s fixed box', () => {
    const h = html()
    expect(h).toContain('data-tape="still"')
    expect(h).toContain('<div class="relative h-56 w-full">')
    expect(h).toContain('data-tape-still')
    expect(h).not.toContain('data-tape-chart')
    // Two lines: the market (live) and the model (ink, dashed), from chartSeries.
    expect(h).toMatch(/<polyline points="[^"]+"[^>]*class="stroke-ink"/)
    expect(h).toMatch(/<polyline points="[^"]+"[^>]*class="stroke-live"/)
  })

  it('places each point on the full 0-100% range with the chart’s margins', () => {
    const pts = [
      { time: 100, value: 1 },
      { time: 150, value: 0.5 },
      { time: 200, value: 0 },
    ]
    expect(stillPoints(pts, 100, 200)).toBe('0.0,5.00 500.0,50.00 1000.0,95.00')
  })

  it('draws no line, and no NaN, before the history loads', () => {
    const h = renderToStaticMarkup(<Tape history={undefined} market={MKT} home="CLE" away="MEM" />)
    expect(h).not.toContain('<polyline')
    expect(h).not.toContain('NaN')
  })

  it('counts a scroll key on the page as a real scroll, never one inside a control', () => {
    expect(scrollKey('PageDown', null)).toBe(true)
    expect(scrollKey(' ', null)).toBe(true)
    expect(scrollKey('Enter', null)).toBe(false)
    expect(scrollKey('a', null)).toBe(false)
  })
})

describe('Scorebug (spec 3.2)', () => {
  it('shows the score, the clock with a live dot and the newest run', () => {
    const [run] = findRuns(history(), MKT)
    const html = renderToStaticMarkup(<Scorebug game={game()} run={run ?? null} />)
    expect(html).toContain('>78</p>')
    expect(html).toContain('>84</p>')
    expect(html).toContain('Q3 4:12')
    expect(html).toContain('data-live')
    expect(html).toContain('CLE on an 8–0 run · CLE to win 74% → 77% in 2 min')
    expect(html).toContain('Model: live win chance from score and clock')
  })

  it('shows the ET tip-off and no score before the game', () => {
    const later = game({ status: 'scheduled', scheduledTipoff: '2026-11-25T03:30:00Z' })
    const html = renderToStaticMarkup(<Scorebug game={later} run={null} />)
    expect(html).toContain('tip-off 10:30 PM ET')
    expect(html.match(/>–<\/p>/g)).toHaveLength(2)
    expect(html).not.toContain('data-live')
    expect(html).not.toContain('data-run')
  })
})
