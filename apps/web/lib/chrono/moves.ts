// Who moved the price, on the dial (M4, "the needle tells who moved it"). Every swap on the winner
// market comes from the API with its block time and who sent it (`GameActivity.moves`, classed as
// the tallies are); none is inferred from a change of price. The API keeps no price per swap, so
// a move is placed by when it happened: on the time ring, where the ring's end stood at that
// moment. Spent time fills with the record of who moved the price during it. Pure.
import type { GameMove } from '@horagon/sdk'
import { timeLeftFraction } from './geometry'

export type MoveBy = GameMove['by']

export interface MoveTick {
  /** Degrees clockwise from 12 o'clock, as the time ring draws its share (0.1° steps). */
  angle: number
  by: MoveBy
}

/**
 * One tick per move, at `360 × timeLeftFraction(start, end, ts)`: the ring's end when the swap
 * landed, so every tick sits on time already spent. `start` and `end` are the time ring's own
 * (gameDial). No moves listed: no ticks.
 */
export function moveTicks(
  moves: readonly GameMove[] | undefined,
  startTs: number,
  endTs: number,
): MoveTick[] {
  return (moves ?? []).map((m) => ({
    angle: Math.round(3600 * timeLeftFraction(startTs, endTs, m.ts)) / 10,
    by: m.by,
  }))
}

/** Who sent the newest move; null when none is listed. */
export const lastMover = (moves: readonly GameMove[] | undefined): MoveBy | null =>
  moves && moves.length > 0 ? (moves[moves.length - 1] as GameMove).by : null
