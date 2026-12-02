// fleet-momentum, "Scoring runs": buys the team on a 7-point run when the price has not caught
// up yet, and never past the model by more than the clamp (docs/fleet-and-proof.md 3.2).
import type { StrategyInput } from '@horagon/agent-kit'
import { buy, type FleetStrategy, fmt, sideChance, sideToward, spaced } from './common'
import { baseline, Memory } from './memory'

export const MOMENTUM = {
  name: 'fleet-momentum',
  windowSecs: 240,
  /** The run is measured from a reading at least this old. */
  minAgeSecs: 180,
  run: 7,
  /** The side's price rose less than this over the run. */
  caughtUp: 0.02,
  /** In Q4 and overtime: more regulation seconds left than this. */
  lateSecs: 120,
  usdc: 20,
  /** maxPrice: min(side model + overModel, side price + overPrice). */
  overModel: 0.04,
  overPrice: 0.03,
  spacingSecs: 240,
} as const

export function momentum(): FleetStrategy {
  const memory = new Memory()
  return {
    name: MOMENTUM.name,
    decide(input: StrategyInput) {
      const { readings } = memory.see(input)
      if (spaced(input, MOMENTUM.spacingSecs)) return null
      const model = input.model.home
      if (model === null) return null
      const early = input.game.period >= 1 && input.game.period <= 3
      const left = input.timeLeft.gameSecs
      if (!early && !(left !== null && left > MOMENTUM.lateSecs)) return null
      const base = baseline(readings, input.now, MOMENTUM.minAgeSecs, MOMENTUM.windowSecs)
      if (!base) return null
      const run = input.game.homeScore - input.game.awayScore - (base.homeScore - base.awayScore)
      if (Math.abs(run) < MOMENTUM.run) return null
      const side = sideToward(run)
      const price = sideChance(side, input.market.homePrice)
      const rose = price - sideChance(side, base.homePrice)
      if (rose >= MOMENTUM.caughtUp) return null
      const chance = sideChance(side, model)
      if (chance < price) return null
      return buy(
        side,
        MOMENTUM.usdc,
        Math.min(chance + MOMENTUM.overModel, price + MOMENTUM.overPrice),
        `${Math.abs(run)}-point run for ${side}, its price moved ${fmt(rose)}, model ${fmt(chance)}`,
      )
    },
    forget: (live) => memory.forget(live),
    held: () => memory.held(),
  }
}
