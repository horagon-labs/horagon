// fleet-steady, "Slow model": follows the win model's 5-minute average, so one basket does not
// move it. It acts only when the average and the live model both sit on the same side of the
// price (docs/fleet-and-proof.md 3.2).
import type { StrategyInput } from '@horagon/agent-kit'
import { buy, type FleetStrategy, fmt, sideChance, sideToward, spaced } from './common'
import { Memory } from './memory'

export const STEADY = {
  name: 'fleet-steady',
  windowSecs: 300,
  minReadings: 3,
  /** |average - price| must be over this. */
  gap: 0.06,
  /** The live model on the same side of the price by more than this. */
  liveGap: 0.04,
  usdc: 30,
  /** maxPrice: the side's average chance less this. */
  under: 0.015,
  spacingSecs: 180,
} as const

export function steady(): FleetStrategy {
  const memory = new Memory()
  return {
    name: STEADY.name,
    decide(input: StrategyInput) {
      const { readings } = memory.see(input)
      if (spaced(input, STEADY.spacingSecs)) return null
      const models = readings.flatMap((r) =>
        input.now - r.now <= STEADY.windowSecs && r.model !== null ? [r.model] : [],
      )
      if (models.length < STEADY.minReadings) return null
      const target = models.reduce((s, m) => s + m, 0) / models.length
      const price = input.market.homePrice
      const live = input.model.home
      if (live === null) return null
      const gap = target - price
      const liveGap = live - price
      if (Math.abs(gap) <= STEADY.gap) return null
      if (Math.sign(liveGap) !== Math.sign(gap) || Math.abs(liveGap) <= STEADY.liveGap) return null
      const side = sideToward(gap)
      return buy(
        side,
        STEADY.usdc,
        sideChance(side, target) - STEADY.under,
        `5-min model ${fmt(target)} (live ${fmt(live)}) vs price ${fmt(price)}`,
      )
    },
    forget: (live) => memory.forget(live),
    held: () => memory.held(),
  }
}
