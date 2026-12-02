// Who moved the price, on the Tape (M4, v2 §2.3 row 6: "words; tape ticks"). Every swap on the
// winner market comes from the API with its block time and who sent it (`GameActivity.moves`,
// classed as the tallies are); none is inferred from a change of price. The dial keeps no mark
// for who moved it (§2.1 drops the who-moved tails): the words under it and these ticks carry it.
// Pure.
import type { GameMove } from '@horagon/sdk'

/**
 * Who sent a move, as drawn: the API's `by`, with an `other` move of Horagon's fleet agents
 * (`fleet: true`) drawn as `fleet`, ours, never as somebody else's.
 */
export type MoveBy = GameMove['by'] | 'fleet'

/** A move's drawn class. */
export const moveBy = (m: GameMove): MoveBy => (m.fleet ? 'fleet' : m.by)

export interface TapeMove {
  /** The chart time the tick stands on: one of the Tape's own times (unix seconds). */
  time: number
  by: MoveBy
}

/**
 * One tick per move, on the Tape's time scale: each move stands on the last of the Tape's times
 * at or before it landed (the first time for a move before it, the last for one after), so a
 * tick is always on a time the chart can place. `slots` are the Tape's times, ascending
 * (tape.tsx stillSlots). No times or no moves: no ticks.
 */
export function tapeMoves(
  moves: readonly GameMove[] | undefined,
  slots: readonly number[],
): TapeMove[] {
  if (!moves || moves.length === 0 || slots.length === 0) return []
  return moves.map((m) => {
    // The last slot at or before m.ts, by binary search over the ascending times.
    let lo = 0
    let hi = slots.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if ((slots[mid] as number) <= m.ts) lo = mid
      else hi = mid - 1
    }
    return { time: slots[lo] as number, by: moveBy(m) }
  })
}

/** Who sent the newest move; null when none is listed. */
export const lastMover = (moves: readonly GameMove[] | undefined): MoveBy | null =>
  moves && moves.length > 0 ? moveBy(moves[moves.length - 1] as GameMove) : null
