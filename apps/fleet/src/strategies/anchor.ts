// fleet-anchor, "Pregame anchor": in the first half, holds the price halfway between the model
// and the first price it saw on the market after tip-off (docs/fleet-and-proof.md 3.2). A restart
// forgets that first price and takes the next one it sees.
import type { StrategyInput } from '@horagon/agent-kit'
import { buy, type FleetStrategy, fmt, sideChance, sideToward, spaced } from './common'
import { Memory } from './memory'

export const ANCHOR = {
  name: 'fleet-anchor',
  gap: 0.08,
  usdc: 25,
  spacingSecs: 300,
} as const

export function anchor(): FleetStrategy {
  const memory = new Memory()
  return {
    name: ANCHOR.name,
    decide(input: StrategyInput) {
      const { firstPrice } = memory.see(input)
      if (spaced(input, ANCHOR.spacingSecs)) return null
      if (input.game.period < 1 || input.game.period > 2) return null
      const model = input.model.home
      if (model === null) return null
      const target = (firstPrice + model) / 2
      const gap = target - input.market.homePrice
      if (Math.abs(gap) <= ANCHOR.gap) return null
      const side = sideToward(gap)
      return buy(
        side,
        ANCHOR.usdc,
        sideChance(side, target),
        `anchor ${fmt(firstPrice)}, model ${fmt(model)}: target ${fmt(target)} vs price ${fmt(input.market.homePrice)}`,
      )
    },
    forget: (live) => memory.forget(live),
    held: () => memory.held(),
  }
}
