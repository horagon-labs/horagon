'use client'
// The Tape (spec 3.2, 11.3). lightweight-charts is about 45 kB gzip, so it is not part of the game
// page's first load: the box first holds a still drawing of the same two lines from the same
// history, and the chart (tape-chart.tsx) loads on intent, into the same fixed box, so the swap
// shifts nothing. Intent is the region entering the viewport after the first real scroll input
// (a wheel, a touch move or a scroll key), or a focus or a press inside it.
import { useEffect, useRef, useState } from 'react'
import { chartSeries, type Point } from '../../lib/chart'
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

// The chart's own frame: its right price scale and its time axis, so the still lines sit about
// where the chart will draw them.
const PLOT = 'absolute inset-0 right-[3.25rem] bottom-[1.75rem]'

/** A line as SVG points in a 1000 x 100 box over [t0, t1], 0 to 100% with the chart's 5% margins. */
export function stillPoints(points: readonly Point[], t0: number, t1: number): string {
  const span = Math.max(1, t1 - t0)
  return points
    .map(
      (p) => `${(((p.time - t0) / span) * 1000).toFixed(1)},${(5 + (1 - p.value) * 90).toFixed(2)}`,
    )
    .join(' ')
}

/** The still drawing: the market and model lines with no axis, until the chart has loaded. */
function StillTape({ history, market }: Pick<TapeProps, 'history' | 'market'>) {
  const s = history ? chartSeries(history, market) : { market: [], model: [] }
  const times = [...s.market, ...s.model].map((p) => p.time)
  const t0 = Math.min(...times)
  const t1 = Math.max(...times)
  return (
    <div className="absolute inset-0" aria-hidden="true" data-tape-still>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true" className={PLOT}>
        <line
          x1={0}
          x2={1000}
          y1={50}
          y2={50}
          className="stroke-rule-faint"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {times.length > 0 && (
          <>
            <polyline
              points={stillPoints(s.model, t0, t1)}
              fill="none"
              strokeWidth={1}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              className="stroke-ink"
            />
            <polyline
              points={stillPoints(s.market, t0, t1)}
              fill="none"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              className="stroke-live"
            />
          </>
        )}
      </svg>
    </div>
  )
}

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

  return (
    <figure ref={region} data-tape={Chart ? 'chart' : 'still'}>
      <div className="relative h-56 w-full">
        {Chart ? <Chart {...props} /> : <StillTape history={props.history} market={props.market} />}
      </div>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 font-mono text-12 text-ash-400">
        <span className="text-live">━ Market ({props.home} to win)</span>
        <span className="text-brass-500">┅ Model</span>
        <span>Times in ET</span>
      </figcaption>
    </figure>
  )
}
