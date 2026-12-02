// The Tape's pure parts (spec 3.2, 5.4): chart times as unix seconds for the ET axis, prices
// for its price axis, where each quarter starts, and one marker per scoring run from runs.ts.
import type { GameHistory } from '@horagon/sdk'
import type { Time } from 'lightweight-charts'
import { percent } from '../format'
import { ROLES } from './roles'
import type { Run } from './runs'
import { COLORS } from './tokens'

/** The market line: live, 2 px, the one solid line (light branding review §4.6). */
export const MARKET_LINE = { color: COLORS.live, lineWidth: 2 } as const

/**
 * The chart's frame (review §4.6): axis words ink-muted, grid and borders in rule-faint (structure,
 * no data), the crosshair in brass with an ink label (not the library's own dark default).
 */
export const TAPE_FRAME = {
  text: COLORS['ash-400'],
  grid: COLORS['rule-faint'],
  crosshair: COLORS['brass-700'],
  crosshairLabel: COLORS['ivory-100'],
} as const

/** Below this distance from 0 or 1, a chart price is float noise from the axis arithmetic. */
const NOISE = 1e-9

/**
 * A price on the axis or the crosshair, in the one unit of the main path (culture review A1):
 * held to 0-100%, so a crosshair above the range reads 100% and the bottom tick 0%. "<1%" and
 * ">99%" stay for real prices just inside the edges.
 */
export function tapePercent(p: number): string {
  const clamped = Math.min(1, Math.max(0, p))
  if (clamped < NOISE) return percent(0)
  if (clamped > 1 - NOISE) return percent(1)
  return percent(clamped)
}

/** Unix seconds of a chart time; the Tape only ever sets UTCTimestamp, the rest is for types. */
export function tapeTime(t: Time): number {
  if (typeof t === 'number') return t
  if (typeof t === 'string') return Math.floor(Date.parse(t) / 1000)
  return Date.UTC(t.year, t.month - 1, t.day) / 1000
}

export const periodLabel = (p: number): string => (p <= 4 ? `Q${p}` : p === 5 ? 'OT' : `${p - 4}OT`)

export interface PeriodStart {
  ts: number
  period: number
  label: string
}

/** The first snapshot of each new period after the first one seen: a dashed line each. */
export function periodStarts(snapshots: GameHistory['snapshots']): PeriodStart[] {
  const out: PeriodStart[] = []
  let last: number | null = null
  for (const s of [...snapshots].sort((a, b) => a.ts - b.ts)) {
    if (last !== null && s.period > last) {
      out.push({ ts: s.ts, period: s.period, label: periodLabel(s.period) })
    }
    last = s.period
  }
  return out
}

export interface TapeMarker {
  time: number
  position: 'aboveBar'
  shape: 'circle'
  color: string
  text: string
}

/**
 * One marker per run, at its last basket, in ink-muted for either side: the words say whose run,
 * "CLE 8–0" (teams have no colour, review §4.6), and the marker stays apart from the ink model
 * line it sits on. Markers sit on the
 * model line, which has a point at every snapshot with a model price; a run whose end has no
 * such point is left out rather than misplaced.
 */
export function runMarkers(
  runs: readonly Run[],
  teams: { home: string; away: string },
  times: ReadonlySet<number>,
): TapeMarker[] {
  return runs
    .filter((r) => times.has(r.to))
    .map((r) => ({
      time: r.to,
      position: 'aboveBar',
      shape: 'circle',
      color: COLORS['ash-400'],
      text: `${teams[r.team]} ${r.points}–0`,
    }))
}

/**
 * The Tape's team-liquidity mark (docs/clutch-window.md 11.3): an 8 px diamond in brass, outlined
 * on the raised surface, just above the who-moved ticks at the plot's foot. Shape, not colour,
 * sets it apart from the ticks (bars) and the run markers (circles); brass holds 3:1 against
 * the Tape's background (WCAG 1.4.11, test/chrono-tape.test.tsx). Brass stays on the drawing:
 * the legend's and the brief's diamond keep the words' own colour (the brass ration, R36).
 */
export const CLUTCH_MARK = {
  px: 8,
  /** Its foot stands this far above the plot's foot, over the 8 px tick row. */
  lift: 10,
  stroke: ROLES.brass,
  fill: ROLES['surface-raised'],
} as const

/**
 * The Tape's time the mark stands on: the last of `slots` at or before the deposit (the first
 * for a deposit before them), as a who-moved tick would; null with no deposit or no times.
 */
export function clutchSlot(at: number | null | undefined, slots: readonly number[]): number | null {
  if (at === null || at === undefined || slots.length === 0) return null
  let lo = 0
  let hi = slots.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((slots[mid] as number) <= at) lo = mid
    else hi = mid - 1
  }
  return slots[lo] as number
}
