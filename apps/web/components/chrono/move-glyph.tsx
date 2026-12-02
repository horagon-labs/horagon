// Who moved the price, one tick per swap along the foot of the Tape (M4, v2 §2.3 row 6): a
// hollow bar for our bot, a hollow muted bar for our fleet agents, a filled bar for a fan, a thin
// muted rule for another team or bot wallet. Shape, not colour, tells them apart. `RUG` is the still Tape's tick, `MoveGlyph` the
// same tick drawn small in the Tape's legend. No hooks: the server can render both.
import type { MoveBy } from '../../lib/chrono/moves'

/** The still Tape's tick by who sent the swap, 8 px tall at the plot's foot. */
export const RUG: Record<MoveBy, string> = {
  agent: 'w-1 border border-ink bg-surface-raised',
  fleet: 'w-1 border border-ink-muted bg-surface-raised',
  fan: 'w-1 bg-ink',
  other: 'w-px bg-ink-muted',
}

export function MoveGlyph({ by }: { by: MoveBy }) {
  return (
    <span
      aria-hidden="true"
      className={`mr-1 inline-block h-2.5 align-[-1px] ${RUG[by]}`}
      data-move-glyph={by}
    />
  )
}
