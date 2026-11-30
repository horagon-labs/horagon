// When a Practice run may start (R8, K1): back to back, at any hour of the UTC day. A run holds
// PRACTICE_FOOTPRINT_SECS from its slot: its market opens at once, the replayed tip-off comes
// 10 min later, end_ts 30 min after that (the program refuses a propose before end_ts), then the
// dispute window and the finalize. The next run may start one footprint after the last run's
// slot, so two runs never overlap, and a slot falls on the minute. Which slot actually starts is
// the guards' call (round.ts): the NBA skip, an unsettled run, the balances. Pure.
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
/** No run starts while an NBA market is open or opens within this long (real nights first). */
export const PRACTICE_NBA_CLEAR_SECS = 90 * 60
/**
 * A run still unsettled this long past its footprint is stuck: no slot is promised until it
 * settles. Within it, the next slot is promised a minute at a time, as the run settles late.
 */
export const PRACTICE_SLOT_GRACE_SECS = 600

/** The slot (minute) that holds `t` (unix seconds). */
export const slotOf = (t: number): number => Math.floor(t / PRACTICE_SLOT_SECS) * PRACTICE_SLOT_SECS

/** The earliest slot after the footprints of runs started at `starts` (unix seconds). */
export function spacedFrom(starts: readonly number[]): number {
  return Math.max(0, ...starts.map((s) => slotOf(s) + PRACTICE_FOOTPRINT_SECS))
}

/** The slot of `now`, when it is clear of every earlier run's footprint, else null. */
export function dueSlot(now: number, starts: readonly number[]): number | null {
  const slot = slotOf(now)
  return slot >= spacedFrom(starts) ? slot : null
}

/** The first slot strictly after `now`'s own, clear of the runs' footprints. */
export function nextSlot(now: number, starts: readonly number[]): number {
  return Math.max(slotOf(now) + PRACTICE_SLOT_SECS, spacedFrom(starts))
}
