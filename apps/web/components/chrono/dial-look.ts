// How each DialState colors a dial (spec 4.3): the time ring, and the face's rim.
import type { Game, GameHistory } from '@horagon/sdk'
import {
  finalCloseLine,
  HUB_CLOSED_FINAL,
  HUB_OPEN_LINE,
  HUB_OPEN_UNTIL_FINAL,
  NO_MARKET,
  OPEN_LINE,
  OPEN_UNTIL_FINAL,
  started,
} from '../../lib/chrono/copy'
import type { Run } from '../../lib/chrono/runs'
import { type DialState, isTrading } from '../../lib/chrono/state'
import { countdown, gameClock, percent } from '../../lib/format'

/**
 * The time ring (light branding review §4.2): live while the market is open, closing included
 * (width, the blinking ticks and "closes in" tell it apart); ink and hatched while halted; muted
 * once trading stopped. `pre` here is the face with no market; one with a market reads live
 * through `ringClass`.
 */
export const RING: Record<DialState, string> = {
  resolved: 'stroke-ash-400',
  challenged: 'stroke-red-400',
  proposed: 'stroke-ash-400',
  void: 'stroke-line',
  halted: 'stroke-amber-400',
  closed: 'stroke-ash-400',
  closing: 'stroke-live',
  live: 'stroke-live',
  pre: 'stroke-ash-400',
}

/** States whose ring is a status, drawn whole, not the time left (light branding review §4.2). */
const STATUS_RING: readonly DialState[] = ['halted', 'proposed', 'challenged']

/**
 * How much of the time ring is drawn: the time left, except for a status no time left describes:
 * a halt while the game is still on the court (`halted`; a final game reads `closed`), the ink
 * hatched ring of spec 4.3, so a halt never looks like a normal close; a proposed result (dotted)
 * and one under review (error), so the face says where the result stands (review §4.2). A final
 * result has no ring at all: it is removed once final (first-screen v2 §2.1).
 */
export const ringShare = (state: DialState, timeLeft: number): number =>
  STATUS_RING.includes(state) ? 1 : state === 'resolved' ? 0 : timeLeft

/** The ring's dash: a halt hatched `3 3`, a proposed result dotted `1.5 3` (review §4.2). */
export const ringDash = (state: DialState): string | undefined =>
  state === 'halted' ? '3 3' : state === 'proposed' ? '1.5 3' : undefined

/** The case: brass, 1.5; while the result is under review a 2 px error rim takes its place. */
export const rimClass = (state: DialState): string =>
  state === 'challenged' ? 'stroke-red-400' : 'stroke-brass-700'

/** The case's width: 1.5 for brass, 2 for the error rim that replaces it (review §4.2). */
export const rimWidth = (state: DialState): number => (state === 'challenged' ? 2 : 1.5)

/**
 * The view-transition name a game's dial wears in its board row on `/` and as the big face on
 * `/game` (M3, app/globals.css): the browser's cross-document view transition pairs the two, so
 * the row's dial flies into the game's dial as one object. One name per game id, so each page has
 * it once. A game id is already an ident (`GameIdSchema`); any other character becomes `_`, so a
 * stray one can never leave the property.
 */
export const dialName = (id: string): string => `dial-${id.replace(/[^\w-]/g, '_')}`

/** Polls failing (spec 4.4): a 2 px error arc over the top of the case, -40° to 40°. */
export const STALE_ARC = [-40, 40] as const

/**
 * The brass case while that arc shows: cut 6° clear of it each side. Brass and error part by
 * ΔE00 10.9 for a deutan eye but only 1.50:1 in light, so they never touch: the red takes the
 * case's place, as the challenged rim does (light branding review §3.5).
 */
export const STALE_CASE = [46, 314] as const

/**
 * The ring's color on a face: `open` is "this face has a price", and a market opens 60 min before
 * tip-off (the keeper creates it then), so `pre` with a price is an open market and reads live;
 * `pre` with none waits, muted (review §3.2). Every other state reads its RING entry.
 */
export const ringClass = (state: DialState, open: boolean): string =>
  state === 'pre' ? (open ? 'stroke-live' : 'stroke-ash-400') : RING[state]

/**
 * The needle's color: live while the market trades, before tip-off too (a `pre` needle is drawn
 * only with a market, `needlePrice`), muted once trading stopped.
 */
export const needleClass = (state: DialState): string =>
  isTrading(state) ? 'stroke-live' : 'stroke-ash-400'

/** The big number: whole percent with honest edges, or an em dash for no price, never NaN. */
export const priceDigits = (price: number | null): string =>
  price === null || !Number.isFinite(price) ? '—' : percent(price).replace('%', '')

/**
 * A beat (the run flash or the settle) plays only for a new, non-null key on a dial that
 * already had data at the previous key: never on page load, on the first fetch, or when a run
 * ends (spec 2.4).
 */
export function isBeat(
  prev: { key: string | null | undefined; armed: boolean },
  key: string | null | undefined,
): boolean {
  return prev.armed && key !== prev.key && key != null
}

/**
 * The run flash's key: `undefined` until history has loaded (not known yet), `null` for history
 * with no run, otherwise the newest run's streak, by its first basket: it stays the same while
 * the run grows (8–0, 10–0, 12–0), so the rim flashes once per run (spec 2.4). The dial absorbs
 * the first key (see `beatArmed`).
 */
export const runKeyOf = (
  history: GameHistory | undefined,
  run: Run | null,
): string | null | undefined => (history ? (run ? `${run.team}:${run.start}` : null) : undefined)

/** The flash is armed once the dial has loaded and its key is known. */
export const beatArmed = (loading: boolean | undefined, key: string | null | undefined): boolean =>
  !loading && key !== undefined

type LineGame = Pick<
  Game,
  | 'status'
  | 'period'
  | 'clockSecs'
  | 'scheduledTipoff'
  | 'home'
  | 'away'
  | 'homeScore'
  | 'awayScore'
>

/**
 * The one line under the number (spec 4.3 "Cách hien"); void reuses gameClock's own words. An
 * open market closes at our first read of the final (the keeper halts it then, a few seconds to
 * minutes after the last play), so a live one names no time; in its last 5 min before end_ts it
 * closes at end_ts, and counts down. stateLine v2 (first-screen v2 §2.3): "Overtime · open until
 * our first read of the final", and finalCloseLine's "Closed after our first read of the final ·
 * MEM 110–104 CLE" once the game is final. It says no "on chain" and no seconds: it cannot see
 * the halt yet (haltTs, S8).
 */
export function stateLine(
  state: DialState,
  game: LineGame,
  secsLeft: number | null,
  nowSecs: number,
): string {
  switch (state) {
    case 'resolved':
      return 'Result final'
    case 'challenged':
      return 'Result under review'
    case 'proposed':
      return 'Result proposed'
    case 'void':
      return gameClock(game)
    case 'halted':
      return 'Trading halted'
    case 'closed':
      return game.status === 'final' ? finalCloseLine(game) : 'Trading closed · result pending'
    case 'closing':
      return `closes in ${countdown(secsLeft ?? 0, 0)}`
    case 'live':
      return game.period >= 5 ? `Overtime · ${OPEN_UNTIL_FINAL}` : OPEN_LINE
    case 'pre': {
      // No market: one opens 60 min before tip-off, so a game already started will not get one.
      if (secsLeft === null) return started(game) ? NO_MARKET : 'Opens 60 min before tip-off'
      const tip = Math.floor(Date.parse(game.scheduledTipoff) / 1000)
      return tip > nowSecs ? `tip-off in ${countdown(tip, nowSecs)}` : 'tip-off soon'
    }
  }
}

/**
 * stateLine for the Night dial's 26rem hub (S1 review): the open and the final closed lines in
 * their short forms, "Open until we read the final" (two balanced lines) and "Closed after we
 * read the final"; every other state as stateLine says it.
 */
export function hubLine(
  state: DialState,
  game: LineGame,
  secsLeft: number | null,
  nowSecs: number,
): string {
  if (state === 'live')
    return game.period >= 5 ? `Overtime · ${HUB_OPEN_UNTIL_FINAL}` : HUB_OPEN_LINE
  if (state === 'closed' && game.status === 'final') return HUB_CLOSED_FINAL
  return stateLine(state, game, secsLeft, nowSecs)
}
