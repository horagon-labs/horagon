// fleet-fade, "Fade the swing": in periods 1 to 3, buys the other side when the price jumped much
// further than the model in 5 minutes, and never pays more than the model gives that side
// (docs/fleet-and-proof.md 3.2).
import type { StrategyInput } from '@horagon/agent-kit'
import { buy, type FleetStrategy, fmt, type Side, sideChance, spaced } from './common'
import { baseline, Memory } from './memory'

export const FADE = {
  name: 'fleet-fade',
  windowSecs: 300,
  /** The move is measured from a reading at least this old. */
  minAgeSecs: 240,
  move: 0.07,
  /** The model moved the same way by at most this share of the price's move. */
  modelShare: 0.5,
  usdc: 20,
  spacingSecs: 300,
} as const

export function fade(): FleetStrategy {
  const memory = new Memory()
  return {
    name: FADE.name,
    decide(input: StrategyInput) {
      const { readings } = memory.see(input)
      if (spaced(input, FADE.spacingSecs)) return null
      if (input.game.period < 1 || input.game.period > 3) return null
      const model = input.model.home
      if (model === null) return null
      const base = baseline(readings, input.now, FADE.minAgeSecs, FADE.windowSecs)
      if (!base || base.model === null) return null
      const move = input.market.homePrice - base.homePrice
      if (Math.abs(move) < FADE.move) return null
      // The model's move in the price's direction: negative when it moved the other way.
      const modelMove = (model - base.model) * Math.sign(move)
      if (modelMove > Math.abs(move) * FADE.modelShare) return null
      // The side the price moved away from.
      const side: Side = move > 0 ? 'away' : 'home'
      const chance = sideChance(side, model)
      const price = sideChance(side, input.market.homePrice)
      if (chance <= price) return null
      return buy(
        side,
        FADE.usdc,
        chance,
        `price moved ${fmt(move)} in 5 min, the model ${fmt(model - base.model)}: fading to ${side}`,
      )
    },
    forget: (live) => memory.forget(live),
    held: () => memory.held(),
  }
}
