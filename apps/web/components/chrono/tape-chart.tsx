'use client'
// The Tape's chart (spec 3.2), loaded on intent by tape.tsx (spec 11.3): lightweight-charts 5.3.0
// in Chronometer colors. Market line live, model
// line ink, a dashed line where each quarter starts (a series primitive, the v5 plugin API),
// run markers from runs.ts (createSeriesMarkers), a tick per swap by who sent it at the plot's
// foot (M4, another series primitive), and the time axis in ET (spec 5.4). Its numbers are in
// JetBrains Mono, like every number on the page.
import type { GameHistory, GameMove } from '@horagon/sdk'
import {
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPrimitivePaneRenderer,
  type IPrimitivePaneView,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ISeriesPrimitive,
  LineSeries,
  type SeriesAttachedParameter,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import { useEffect, useRef } from 'react'
import { chartSeries, type Point } from '../../lib/chart'
import { type MoveBy, type TapeMove, tapeMoves } from '../../lib/chrono/moves'
import { ROLES } from '../../lib/chrono/roles'
import { findRuns } from '../../lib/chrono/runs'
import {
  CLUTCH_MARK,
  clutchSlot,
  MARKET_LINE,
  type PeriodStart,
  periodStarts,
  runMarkers,
  TAPE_FRAME,
  tapePercent,
  tapeTime,
} from '../../lib/chrono/tape'
import { etClock } from '../../lib/chrono/time'
import { COLORS } from '../../lib/chrono/tokens'

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0]

/** Dashed vertical lines with "Q2", "Q3"... at each period start, drawn under the lines. */
class QuarterLines implements ISeriesPrimitive<Time> {
  private chart: SeriesAttachedParameter<Time>['chart'] | null = null
  private requestUpdate: (() => void) | null = null
  private starts: readonly PeriodStart[] = []
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'bottom',
    renderer: () => ({ draw: (target: Target) => this.draw(target) }),
  }

  /** `font`: the family of the labels, the chart's own. */
  constructor(private readonly font: string) {}

  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart
    this.requestUpdate = p.requestUpdate
  }

  detached(): void {
    this.chart = null
    this.requestUpdate = null
  }

  setStarts(starts: readonly PeriodStart[]): void {
    this.starts = starts
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view]
  }

  private draw(target: Target): void {
    const chart = this.chart
    if (!chart) return
    // biome-ignore lint/correctness/useHookAtTopLevel: fancy-canvas's drawing scope, not a hook
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save()
      context.strokeStyle = TAPE_FRAME.crosshair
      context.fillStyle = TAPE_FRAME.text
      context.font = `11px ${this.font}`
      context.setLineDash([3, 3])
      for (const s of this.starts) {
        const x = chart.timeScale().timeToCoordinate(s.ts as UTCTimestamp)
        if (x === null) continue
        context.beginPath()
        context.moveTo(x, 0)
        context.lineTo(x, mediaSize.height)
        context.stroke()
        context.fillText(s.label, x + 3, 12)
      }
      context.restore()
    })
  }
}

/** A tick's colour and form by who moved the price: hollow, filled, a thin rule (move-glyph.tsx). */
const RUG_TICK: Record<MoveBy, { w: number; hollow: boolean; color: string }> = {
  agent: { w: 4, hollow: true, color: ROLES.ink },
  fleet: { w: 4, hollow: true, color: ROLES['ink-muted'] },
  fan: { w: 4, hollow: false, color: ROLES.ink },
  other: { w: 1, hollow: false, color: ROLES['ink-muted'] },
}
/** The ticks' height at the plot's foot, under 0% (the scale keeps a 5% margin there). */
const RUG_PX = 8

/** Who moved the price (M4): one tick per swap at the foot of the plot, over the lines. */
class MoveRug implements ISeriesPrimitive<Time> {
  private chart: SeriesAttachedParameter<Time>['chart'] | null = null
  private requestUpdate: (() => void) | null = null
  private ticks: readonly TapeMove[] = []
  private clutch: number | null = null
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: () => ({ draw: (target: Target) => this.draw(target) }),
  }

  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart
    this.requestUpdate = p.requestUpdate
  }

  detached(): void {
    this.chart = null
    this.requestUpdate = null
  }

  setTicks(ticks: readonly TapeMove[], clutch: number | null): void {
    this.ticks = ticks
    this.clutch = clutch
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view]
  }

  private draw(target: Target): void {
    const chart = this.chart
    if (!chart) return
    // biome-ignore lint/correctness/useHookAtTopLevel: fancy-canvas's drawing scope, not a hook
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const y = mediaSize.height - RUG_PX
      for (const t of this.ticks) {
        const x = chart.timeScale().timeToCoordinate(t.time as UTCTimestamp)
        if (x === null) continue
        const r = RUG_TICK[t.by]
        const left = Math.round(x - r.w / 2)
        if (r.hollow) {
          context.fillStyle = ROLES['surface-raised']
          context.fillRect(left, y, r.w, RUG_PX)
          context.strokeStyle = r.color
          context.lineWidth = 1
          context.strokeRect(left + 0.5, y + 0.5, r.w - 1, RUG_PX - 1)
        } else {
          context.fillStyle = r.color
          context.fillRect(left, y, r.w, RUG_PX)
        }
      }
      // Team liquidity (11.3): an outlined diamond just above the ticks, the still Tape's twin.
      const cx =
        this.clutch === null
          ? null
          : chart.timeScale().timeToCoordinate(this.clutch as UTCTimestamp)
      if (cx !== null) {
        const half = CLUTCH_MARK.px / 2
        const cy = mediaSize.height - CLUTCH_MARK.lift - half
        context.beginPath()
        context.moveTo(cx, cy - half + 0.5)
        context.lineTo(cx + half - 0.5, cy)
        context.lineTo(cx, cy + half - 0.5)
        context.lineTo(cx - half + 0.5, cy)
        context.closePath()
        context.fillStyle = CLUTCH_MARK.fill
        context.fill()
        context.strokeStyle = CLUTCH_MARK.stroke
        context.lineWidth = 1
        context.stroke()
      }
    })
  }
}

interface Handles {
  chart: IChartApi
  market: ISeriesApi<'Line'>
  model: ISeriesApi<'Line'>
  markers: ISeriesMarkersPluginApi<Time>
  quarters: QuarterLines
  rug: MoveRug
}

const toData = (points: Point[]) =>
  points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
const priceFormat = { type: 'custom' as const, formatter: tapePercent }
// Probabilities: always the whole 0-100% range, so a move is never exaggerated.
const fullRange = () => ({ priceRange: { minValue: 0, maxValue: 1 } })
// Room after the last point, so the last " ET" tick label is not cut off at the right edge: about
// half the widest label, in pixels, since fitContent folds a bar offset into the fit (N4).
const RIGHT_OFFSET_PX = 40
// fitContent never squeezes a bar under minBarSpacing (the library's default is 0.5 px), so a
// whole game, an hour before tip-off to the final at a price every few seconds (about 2,000
// slots), would open on its last part only. A game must fit a phone's ~300 px pane.
export const TAPE_MIN_BAR_SPACING = 0.01

/** The family next/font resolved for JetBrains Mono (set on <html>, app/layout.tsx). */
const monoFamily = (): string =>
  getComputedStyle(document.documentElement).getPropertyValue('--font-jetbrains').trim() ||
  'monospace'

export interface TapeProps {
  history: GameHistory | undefined
  market: string
  home: string
  away: string
  /** The winner market's swaps and who sent each (M4); none where the page names no trader. */
  moves?: readonly GameMove[]
  /** How many older swaps `moves` leaves out (the API lists the newest GAME_MOVES_MAX). */
  movesOmitted?: number
  /** When team liquidity entered the pool (docs/clutch-window.md 11.3): one brass diamond. */
  clutchAt?: number | null
}

/** The chart in its box, the size of tape.tsx's static frame, so the swap moves nothing. */
export function TapeChart(props: TapeProps) {
  const box = useRef<HTMLDivElement>(null)
  const handles = useRef<Handles | null>(null)
  // The history is fitted to the width once: a later refresh must not undo a pan or a zoom.
  const fitted = useRef(false)

  useEffect(() => {
    if (!box.current) return
    const font = monoFamily()
    const chart = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { color: 'transparent' },
        textColor: TAPE_FRAME.text,
        fontFamily: font,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: TAPE_FRAME.grid } },
      crosshair: {
        vertLine: { color: TAPE_FRAME.crosshair, labelBackgroundColor: TAPE_FRAME.crosshairLabel },
        horzLine: { color: TAPE_FRAME.crosshair, labelBackgroundColor: TAPE_FRAME.crosshairLabel },
      },
      localization: { timeFormatter: (t: Time) => etClock(tapeTime(t)) },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: TAPE_FRAME.grid,
        rightOffsetPixels: RIGHT_OFFSET_PX,
        minBarSpacing: TAPE_MIN_BAR_SPACING,
        // The one fit holds across a resize (a rotated phone, a wider window), and so does a
        // range the user panned or zoomed to.
        lockVisibleTimeRangeOnResize: true,
        tickMarkFormatter: (t: Time) => etClock(tapeTime(t)),
      },
      rightPriceScale: { borderColor: TAPE_FRAME.grid, scaleMargins: { top: 0.05, bottom: 0.05 } },
    })
    const line = { priceFormat, autoscaleInfoProvider: fullRange }
    const market = chart.addSeries(LineSeries, { ...line, ...MARKET_LINE })
    const model = chart.addSeries(LineSeries, {
      ...line,
      color: COLORS['brass-500'],
      lineWidth: 1,
      lineStyle: 2,
    })
    const quarters = new QuarterLines(font)
    market.attachPrimitive(quarters)
    const rug = new MoveRug()
    market.attachPrimitive(rug)
    handles.current = {
      chart,
      market,
      model,
      markers: createSeriesMarkers(model, []),
      quarters,
      rug,
    }
    fitted.current = false
    return () => {
      chart.remove()
      handles.current = null
    }
  }, [])

  useEffect(() => {
    const h = handles.current
    if (!h || !props.history) return
    const s = chartSeries(props.history, props.market)
    h.market.setData(toData(s.market))
    h.model.setData(toData(s.model))
    if (!fitted.current && (s.market.length > 0 || s.model.length > 0)) {
      h.chart.timeScale().fitContent()
      fitted.current = true
    }
    h.quarters.setStarts(periodStarts(props.history.snapshots))
    // The chart's time scale is every time of either line, as the still Tape's slots are.
    const slots = [...new Set([...s.market, ...s.model].map((p) => p.time))].sort((a, b) => a - b)
    h.rug.setTicks(tapeMoves(props.moves, slots), clutchSlot(props.clutchAt, slots))
    const times = new Set(s.model.map((p) => p.time))
    const teams = { home: props.home, away: props.away }
    h.markers.setMarkers(
      runMarkers(findRuns(props.history, props.market), teams, times).map((m) => ({
        ...m,
        time: m.time as UTCTimestamp,
      })),
    )
  }, [props.history, props.market, props.home, props.away, props.moves, props.clutchAt])

  return <div ref={box} className="size-full" data-tape-chart />
}
