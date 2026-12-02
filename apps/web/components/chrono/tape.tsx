'use client'
// The Tape (spec 3.2, 11.3). lightweight-charts is about 45 kB gzip, so it is not part of the game
// page's first load: the box first holds a still drawing of the same two lines from the same
// history (and the same ticks of who moved the price, M4), and the chart (tape-chart.tsx) loads
// on intent, into the same fixed box, so the swap shifts nothing. Intent is the region entering
// the viewport after the first real scroll input (a wheel, a touch move or a scroll key), or a
// focus or a press inside it.
import { useEffect, useRef, useState } from 'react'
import { chartSeries, type Point } from '../../lib/chart'
import { type MoveBy, moveBy, tapeMoves } from '../../lib/chrono/moves'
import { CLUTCH_MARK, clutchSlot } from '../../lib/chrono/tape'
import { FeedText, TEAM_MAX } from '../feed-text'
import { Glyph } from '../glyph'
import { MoveGlyph, RUG } from './move-glyph'
import type { TapeChart, TapeProps } from './tape-chart'

/** Keys that scroll the page when nothing else takes them. */
const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'End', 'Home', ' '])

/** A keydown that scrolls the page: a scroll key on the page itself, not inside a control. */
export const scrollKey = (key: string, target: EventTarget | null): boolean =>
  SCROLL_KEYS.has(key) &&
  !(
    typeof Element === 'function' &&
    target instanceof Element &&
    target.closest('input, textarea, select, button, a, [role="slider"], [contenteditable]')
  )

// The chart's own frame, in the same fixed box: the right price scale is 3.25rem wide and the time
// axis 1.75rem tall, so the plot is the box less those two. The still plot gets that size by its
// own width and height: an absolutely placed <svg> takes its height from the viewBox's ratio when
// only its insets are set, and would draw as a strip at the top.
const PLOT = 'absolute top-0 left-0 h-[calc(100%-1.75rem)] w-[calc(100%-3.25rem)]'
// The chart keeps 40 px after the last point (tape-chart.tsx RIGHT_OFFSET_PX), so the lines do too.
const LINES = 'absolute top-0 left-0 h-full w-[calc(100%-40px)]'

/** Every time either line has, once each, in order: the chart's time scale, one slot per time. */
export function stillSlots(...lines: ReadonlyArray<readonly Point[]>): number[] {
  return [...new Set(lines.flatMap((l) => l.map((p) => p.time)))].sort((a, b) => a - b)
}

/**
 * A line as SVG points in a 1000 x 100 box, the way the chart fits its history (fitContent): the
 * width is split into one equal slot per time in `slots`, each point at the middle of its slot,
 * and 0 to 100% runs inside the chart's 5% margins.
 */
export function stillPoints(points: readonly Point[], slots: readonly number[]): string {
  const at = new Map(slots.map((t, i) => [t, i]))
  const n = Math.max(1, slots.length)
  return points
    .map(
      (p) =>
        `${((((at.get(p.time) ?? 0) + 0.5) / n) * 1000).toFixed(1)},${(5 + (1 - p.value) * 90).toFixed(2)}`,
    )
    .join(' ')
}

/** Where a time's slot middle stands across the lines' box, in % (as stillPoints places it). */
const slotX = (i: number, n: number): string =>
  `${(((i + 0.5) / Math.max(1, n)) * 100).toFixed(2)}%`

/** The still drawing: the market and model lines with no axis, until the chart has loaded. */
function StillTape({
  history,
  market,
  moves,
  clutchAt,
}: Pick<TapeProps, 'history' | 'market' | 'moves' | 'clutchAt'>) {
  const s = history ? chartSeries(history, market) : { market: [], model: [] }
  const slots = stillSlots(s.market, s.model)
  const at = new Map(slots.map((t, i) => [t, i]))
  const ticks = tapeMoves(moves, slots)
  const clutch = clutchSlot(clutchAt, slots)
  return (
    <div className="absolute inset-0" aria-hidden="true" data-tape-still>
      <div className={PLOT} data-tape-plot>
        <span className="absolute inset-x-0 top-1/2 h-px bg-rule-faint" />
        {slots.length > 0 && (
          <svg
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className={LINES}
          >
            <polyline
              points={stillPoints(s.model, slots)}
              fill="none"
              strokeWidth={1}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              className="stroke-ink"
            />
            <polyline
              points={stillPoints(s.market, slots)}
              fill="none"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              className="stroke-live"
            />
          </svg>
        )}
        {ticks.length > 0 && (
          // Who moved the price (M4): one tick per swap at the plot's foot, under 0%.
          <div className={LINES} data-tape-moves={ticks.length}>
            {ticks.map((t, i) => (
              <span
                // The list only grows at its end, and a tick never moves: the index is its key.
                // biome-ignore lint/suspicious/noArrayIndexKey: append-only, see above
                key={i}
                className={`absolute bottom-0 h-2 -translate-x-1/2 ${RUG[t.by]}`}
                style={{ left: slotX(at.get(t.time) ?? 0, slots.length) }}
                data-tape-move={t.by}
              />
            ))}
          </div>
        )}
        {clutch !== null && (
          // Team liquidity (docs/clutch-window.md 11.3): one diamond just above the ticks.
          <div className={LINES}>
            <svg
              aria-hidden="true"
              width={CLUTCH_MARK.px}
              height={CLUTCH_MARK.px}
              viewBox="0 0 8 8"
              className="absolute -translate-x-1/2"
              style={{ left: slotX(at.get(clutch) ?? 0, slots.length), bottom: CLUTCH_MARK.lift }}
              data-tape-clutch
            >
              <path
                d="M4 .5 7.5 4 4 7.5 .5 4Z"
                fill={CLUTCH_MARK.fill}
                stroke={CLUTCH_MARK.stroke}
                strokeWidth={1}
              />
            </svg>
          </div>
        )}
      </div>
    </div>
  )
}

const MOVERS: readonly [MoveBy, string][] = [
  ['agent', 'Our bot'],
  ['fleet', 'Our fleet'],
  ['fan', 'Fans'],
  ['other', 'Others'],
]

export function Tape(props: TapeProps) {
  const region = useRef<HTMLElement>(null)
  const [Chart, setChart] = useState<typeof TapeChart | null>(null)

  useEffect(() => {
    const el = region.current
    if (!el) return
    let visible = false
    let scrolled = false
    let started = false
    const io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            visible = entries.some((e) => e.isIntersecting)
            if (visible && scrolled) load()
          })
        : null
    const onScroll = () => {
      scrolled = true
      if (visible) load()
    }
    const onKey = (e: KeyboardEvent) => {
      if (scrollKey(e.key, e.target)) onScroll()
    }
    const stop = () => {
      io?.disconnect()
      window.removeEventListener('wheel', onScroll)
      window.removeEventListener('touchmove', onScroll)
      window.removeEventListener('keydown', onKey)
      el.removeEventListener('focusin', load)
      el.removeEventListener('pointerdown', load)
    }
    function load() {
      if (started) return
      started = true
      stop()
      void import('./tape-chart').then(
        (m) => setChart(() => m.TapeChart),
        // Offline or a stale deploy: the still drawing stays, with its caption.
        () => {},
      )
    }
    io?.observe(el)
    window.addEventListener('wheel', onScroll, { passive: true })
    window.addEventListener('touchmove', onScroll, { passive: true })
    window.addEventListener('keydown', onKey)
    el.addEventListener('focusin', load)
    el.addEventListener('pointerdown', load)
    return stop
  }, [])

  const movers = MOVERS.filter(([by]) => props.moves?.some((m) => moveBy(m) === by))
  // The legend names the diamond only where one is drawn.
  const series =
    props.history && props.clutchAt != null ? chartSeries(props.history, props.market) : null
  const clutchShown =
    series !== null && clutchSlot(props.clutchAt, stillSlots(series.market, series.model)) !== null
  return (
    <figure ref={region} data-tape={Chart ? 'chart' : 'still'}>
      <div className="relative h-56 w-full">
        {Chart ? (
          <Chart {...props} />
        ) : (
          <StillTape
            history={props.history}
            market={props.market}
            moves={props.moves}
            clutchAt={props.clutchAt}
          />
        )}
      </div>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 font-mono text-12 text-ash-400">
        <span className="text-live">
          <Glyph name="line" /> Market (<FeedText value={props.home} max={TEAM_MAX} /> to win)
        </span>
        <span className="text-ink">
          <Glyph name="line-dotted" /> Model
        </span>
        {movers.length > 0 && (
          // The ticks' legend, for the shapes drawn (M4). The counts are in the words under the dial.
          <span data-tape-legend>
            {movers.map(([by, name], i) => (
              <span key={by} className="whitespace-nowrap">
                {i > 0 && ' · '}
                <MoveGlyph by={by} />
                {name}
              </span>
            ))}
          </span>
        )}
        {clutchShown && (
          <span className="whitespace-nowrap" data-tape-clutch-legend>
            <Glyph name="clutch" /> Team liquidity
          </span>
        )}
        {props.moves && props.movesOmitted ? (
          // The API lists the newest moves only: the ticks say so, never a quiet early game.
          <span data-tape-omitted>
            Ticks: the newest {props.moves.length.toLocaleString('en-US')} moves
          </span>
        ) : null}
        <span>Times in ET</span>
      </figcaption>
    </figure>
  )
}
