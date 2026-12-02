// fleet-closer, "Late game": trades only the last 6 minutes of regulation and overtime, toward the
// model, which knows most then (docs/fleet-and-proof.md 3.2).
import type { StrategyInput } from '@horagon/agent-kit'
import { buy, type FleetStrategy, fmt, sideChance, sideToward, spaced } from './common'
import { Memory } from './memory'

export const CLOSER = {
  name: 'fleet-closer',
  /** In period 4: regulation seconds left at or under this. */
  lastSecs: 360,
  gap: 0.03,
  usdc: 40,
  /** maxPrice: the side's model chance less this. */
  under: 0.01,
  spacingSecs: 60,
} as const

export function closer(): FleetStrategy {
  const memory = new Memory()
  return {
    name: CLOSER.name,
    decide(input: StrategyInput) {
      memory.see(input)
      if (spaced(input, CLOSER.spacingSecs)) return null
      const { period } = input.game
      const left = input.timeLeft.gameSecs
      const late = (period === 4 && left !== null && left <= CLOSER.lastSecs) || period > 4
      if (!late) return null
      const model = input.model.home
      if (model === null) return null
      const gap = model - input.market.homePrice
      if (Math.abs(gap) <= CLOSER.gap) return null
      const side = sideToward(gap)
      return buy(
        side,
        CLOSER.usdc,
        sideChance(side, model) - CLOSER.under,
        `late game: model ${fmt(model)} vs price ${fmt(input.market.homePrice)}`,
      )
    },
    forget: (live) => memory.forget(live),
    held: () => memory.held(),
  }
}
