import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Scorebug } from '../components/chrono/scorebug'
import { scrollKey, stillPoints, stillSlots, Tape } from '../components/chrono/tape'
import { chartSeries } from '../lib/chart'
import { game, history, market, NOW } from '../lib/chrono/fixtures'
import { findRuns } from '../lib/chrono/runs'
import {
  CLUTCH_MARK,
  clutchSlot,
  periodLabel,
  periodStarts,
  runMarkers,
  tapePercent,
  tapeTime,
} from '../lib/chrono/tape'
import { COLORS, contrast } from '../lib/chrono/tokens'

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
    // The two line keys are drawn (v2 §8.3); the team code is feed text.
    expect(html).toContain(
      '<svg aria-hidden="true" class="glyph "><use href="/glyphs.svg#line"></use></svg> Market (<bdi class="ledger ">CLE</bdi> to win)',
    )
    expect(html).not.toContain('wins')
    expect(html).toContain(
      '<svg aria-hidden="true" class="glyph "><use href="/glyphs.svg#line-dotted"></use></svg> Model',
    )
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

  it('sizes the still plot to the chart’s plot, never by the viewBox’s ratio', () => {
    const h = html()
    // The plot is the box less the price scale (3.25rem) and the time axis (1.75rem), by an
    // explicit width and height: insets alone leave an <svg> at its viewBox's height, a strip.
    expect(h).toContain(
      '<div class="absolute top-0 left-0 h-[calc(100%-1.75rem)] w-[calc(100%-3.25rem)]" data-tape-plot="true">',
    )
    // The lines fill the plot's height and stop 40 px short of its right edge, the chart's
    // RIGHT_OFFSET_PX.
    expect(h).toMatch(
      /<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true" class="absolute top-0 left-0 h-full w-\[calc\(100%-40px\)\]">/,
    )
    expect(h).toContain('<span class="absolute inset-x-0 top-1/2 h-px bg-rule-faint"></span>')
  })

  it('places each point on the full 0-100% range with the chart’s margins', () => {
    const pts = [
      { time: 100, value: 1 },
      { time: 150, value: 0.5 },
      { time: 200, value: 0 },
    ]
    expect(stillPoints(pts, [100, 150, 200])).toBe('166.7,5.00 500.0,50.00 833.3,95.00')
  })

  it('spaces the points by slot, as the chart’s time scale does, not by clock time', () => {
    // A trade between two snapshots takes a slot of its own on both lines.
    const market = [
      { time: 100, value: 0.5 },
      { time: 110, value: 0.6 },
    ]
    const model = [
      { time: 100, value: 0.5 },
      { time: 400, value: 0.5 },
    ]
    const slots = stillSlots(market, model)
    expect(slots).toEqual([100, 110, 400])
    expect(stillPoints(market, slots)).toBe('166.7,50.00 500.0,41.00')
    expect(stillPoints(model, slots)).toBe('166.7,50.00 833.3,50.00')
  })

  it('draws no line, and no NaN, before the history loads', () => {
    const h = renderToStaticMarkup(<Tape history={undefined} market={MKT} home="CLE" away="MEM" />)
    expect(h).not.toContain('<polyline')
    expect(h).not.toContain('NaN')
  })

  it('says the ticks are the newest moves when the API left older ones out', () => {
    const moves = Array.from({ length: 1_000 }, (_, i) => ({ ts: 1_000 + i, by: 'fan' as const }))
    const capped = renderToStaticMarkup(
      <Tape
        history={history()}
        market={MKT}
        home="CLE"
        away="MEM"
        moves={moves}
        movesOmitted={25}
      />,
    )
    expect(capped).toMatch(/data-tape-omitted[^>]*>Ticks: the newest 1,000 moves</)
    const whole = renderToStaticMarkup(
      <Tape history={history()} market={MKT} home="CLE" away="MEM" moves={moves} />,
    )
    expect(whole).not.toContain('data-tape-omitted')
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
    expect(html).toContain('<bdi class="ledger ">78</bdi></p>')
    expect(html).toContain('<bdi class="ledger ">84</bdi></p>')
    expect(html).toContain('Q3 4:12')
    expect(html).toContain('data-live')
    expect(html).toContain('CLE on an 8–0 run · CLE to win from 74% to 77% in 2 min')
    expect(html).toContain('Model: live win chance from score and clock')
  })

  it('shows the ET tip-off and no score before the game', () => {
    const later = game({ status: 'scheduled', scheduledTipoff: '2026-11-25T03:30:00Z' })
    const html = renderToStaticMarkup(<Scorebug game={later} run={null} />)
    expect(html).toContain('tip-off 10:30 PM ET')
    expect(html.match(/>–<\/bdi><\/p>/g)).toHaveLength(2)
    expect(html).not.toContain('data-live')
    expect(html).not.toContain('data-run')
  })
})

describe('the team-liquidity mark (docs/clutch-window.md 11.3)', () => {
  const slots = stillSlots(...Object.values(chartSeriesOf()))
  function chartSeriesOf() {
    const s = chartSeries(history(), MKT)
    return { market: s.market, model: s.model }
  }

  it('stands on the last Tape time at or before the deposit', () => {
    const first = slots[0] as number
    const mid = slots[2] as number
    expect(clutchSlot(mid, slots)).toBe(mid)
    expect(clutchSlot(mid + 1, slots)).toBe(mid)
    expect(clutchSlot(first - 100, slots)).toBe(first)
    expect(clutchSlot(null, slots)).toBeNull()
    expect(clutchSlot(mid, [])).toBeNull()
  })

  it('is one 8 px diamond in brass, outlined, at the slot of the deposit, still', () => {
    const at = slots[2] as number
    const html = renderToStaticMarkup(
      <Tape history={history()} market={MKT} home="CLE" away="MEM" clutchAt={at} />,
    )
    expect(html.match(/data-tape-clutch="/g)).toHaveLength(1)
    expect(html).toContain(`width="${CLUTCH_MARK.px}" height="${CLUTCH_MARK.px}"`)
    expect(html).toContain(`stroke="${COLORS['brass-700']}"`)
    const left = (((2 + 0.5) / slots.length) * 100).toFixed(2)
    expect(html).toContain(`left:${left}%`)
    // Shape, not motion: no animation class on the mark.
    expect(html).not.toMatch(/data-tape-clutch="[^>]*animate/)
  })

  it('holds 3:1 against the Tape and its surfaces (WCAG 1.4.11)', () => {
    for (const bg of [COLORS['enamel-950'], COLORS['enamel-900']]) {
      expect(contrast(CLUTCH_MARK.stroke, bg)).toBeGreaterThanOrEqual(3)
    }
  })

  it('names the diamond in the legend only when one is drawn', () => {
    const at = slots[2] as number
    const legend = 'data-tape-clutch-legend'
    const shown = renderToStaticMarkup(
      <Tape history={history()} market={MKT} home="CLE" away="MEM" clutchAt={at} />,
    )
    expect(shown).toContain(legend)
    expect(shown).toContain('/glyphs.svg#clutch')
    expect(shown).toContain('Team liquidity')
    for (const props of [{ clutchAt: null }, { clutchAt: undefined }]) {
      const none = renderToStaticMarkup(
        <Tape history={history()} market={MKT} home="CLE" away="MEM" {...props} />,
      )
      expect(none).not.toContain(legend)
      expect(none).not.toContain('data-tape-clutch')
    }
    const loading = renderToStaticMarkup(
      <Tape history={undefined} market={MKT} home="CLE" away="MEM" clutchAt={at} />,
    )
    expect(loading).not.toContain(legend)
  })
})
