// When a Practice run may start (R8, K1): at any hour of the UTC day, one spacing (42 min) after
// the last run's slot. A run holds PRACTICE_FOOTPRINT_SECS from its slot: its market opens at
// once, the replayed tip-off comes 10 min later, end_ts 30 min after that (the program refuses a
// propose before end_ts), then the dispute window and the finalize. The spacing is shorter than
// the footprint: the next market opens within 10 min of the last one's halt, while the last run
// still waits out end_ts and its dispute window, so outside NBA nights a visitor finds a market
// open or opening within 10 min. Two runs may be settling at once; two markets are never open at
// once (round.ts holds a slot while the last market still trades). A slot falls on the minute.
// Which slot actually starts is the guards' call (round.ts): the NBA skip, an unsettled run, the
// balances. Pure.
import { DEFAULT_DISPUTE_WINDOW_SECS } from '@horagon/sdk'
import { PRACTICE_LEAD_SECS, PRACTICE_TIMINGS } from './runs'

/** Slots fall on the minute: a run started in a round of that minute belongs to it. */
export const PRACTICE_SLOT_SECS = 60
/**
 * After the finalize is due (end_ts + the dispute window), this long for the propose and the
 * finalize to land: each waits for the next 5 s round, a send and its confirmation.
 */
export const PRACTICE_SETTLE_MARGIN_SECS = 60
/**
 * What a run occupies from its slot: the 10 min lead, end_ts 30 min after the tip-off (6x of
 * S + 3h), the 900 s dispute window (`Config` today) and the margin: 3,360 s, 56 min. The
 * measured replays reach their Final 22.9 to 29.3 min after the tip-off, inside end_ts, so the
 * game never sets it: the propose waits for end_ts either way.
 */
export const PRACTICE_FOOTPRINT_SECS =
  PRACTICE_LEAD_SECS +
  PRACTICE_TIMINGS.endOffsetSecs +
  DEFAULT_DISPUTE_WINDOW_SECS +
  PRACTICE_SETTLE_MARGIN_SECS
/**
 * How far apart two runs start (K1, 2026-12-03): 42 min. The 12 recordings' markets halt 33.1 to
 * 39.5 min after their run's start (the 10 min lead, then 23.1 to 29.5 min of play and the hold
 * at the Final), so the next market opens 2.5 to 8.9 min after the last one halts, and never
 * before it: never two markets open at once, and none missing for 10 min or more. Shorter would
 * open two markets at once; longer would leave 10 min or more after the shortest recording.
 */
export const PRACTICE_SPACING_SECS = 42 * 60
/**
 * A run still unsettled this long past its footprint is stuck: no slot is promised until it
 * settles. Within it, the next slot is promised a minute at a time, as the run settles late.
 */
export const PRACTICE_SLOT_GRACE_SECS = 600
/**
 * A run is finalized this long before an NBA window opens, at the latest: the grace itself, so a
 * run that settles as late as the grace still counts as on time is finalized before the night's
 * first NBA create. It also absorbs a dispute window raised in `Config` up to 10 min over the
 * SDK default the footprint uses.
 */
export const PRACTICE_NBA_MARGIN_SECS = PRACTICE_SLOT_GRACE_SECS
/**
 * No run starts while an NBA market is open or opens within this long (real nights first): the
 * run's whole footprint and the margin, 66 min, so a Practice market is finalized before the
 * night's first NBA create and never lives beside an NBA market.
 */
export const PRACTICE_NBA_CLEAR_SECS = PRACTICE_FOOTPRINT_SECS + PRACTICE_NBA_MARGIN_SECS

/** The slot (minute) that holds `t` (unix seconds). */
export const slotOf = (t: number): number => Math.floor(t / PRACTICE_SLOT_SECS) * PRACTICE_SLOT_SECS

/** The earliest slot one spacing after the slots of runs started at `starts` (unix seconds). */
export function spacedFrom(starts: readonly number[]): number {
  return Math.max(0, ...starts.map((s) => slotOf(s) + PRACTICE_SPACING_SECS))
}

/** The slot of `now`, when it is one spacing clear of every earlier run's slot, else null. */
export function dueSlot(now: number, starts: readonly number[]): number | null {
  const slot = slotOf(now)
  return slot >= spacedFrom(starts) ? slot : null
}

/** The first slot strictly after `now`'s own, one spacing clear of the runs' slots. */
export function nextSlot(now: number, starts: readonly number[]): number {
  return Math.max(slotOf(now) + PRACTICE_SLOT_SECS, spacedFrom(starts))
}
