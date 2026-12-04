// The game chart opens on the whole game (components/chrono/tape-chart.tsx): fitContent never
// squeezes a bar under minBarSpacing, so the floor must let a full game fit a phone's pane.
import { describe, expect, it } from 'vitest'
import { TAPE_MIN_BAR_SPACING } from '../components/chrono/tape-chart'

describe('the game chart fit', () => {
  it('fits a whole game, a price every few seconds for four hours, in a 300 px pane', () => {
    // An hour before tip-off to the final, a slot every 6 s: WAS@MIA on ET 12-03 had 1,972 prices.
    const slots = (4 * 3600) / 6
    const pane = 300
    expect(TAPE_MIN_BAR_SPACING).toBeLessThanOrEqual(pane / slots)
    expect(TAPE_MIN_BAR_SPACING).toBeGreaterThan(0)
  })
})
