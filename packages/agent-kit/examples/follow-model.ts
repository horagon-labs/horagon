// Follow the model: when Horagon's model and the market price differ by more than 5 points,
// buy the side the model favors, 25 mUSDC, and stop at 2 points under the model's chance.
import { defineStrategy } from '@horagon/agent-kit'

export default defineStrategy({
  name: 'follow-model',
  decide({ model, market }) {
    if (model.home === null) return null
    const gap = model.home - market.homePrice
    if (Math.abs(gap) <= 0.05) return null
    const side = gap > 0 ? 'home' : 'away'
    const chance = side === 'home' ? model.home : 1 - model.home
    return {
      side,
      usdc: 25,
      maxPrice: chance - 0.02,
      reason: `model ${model.home.toFixed(3)} vs price ${market.homePrice.toFixed(3)}`,
    }
  },
})
