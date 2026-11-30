// Fade an extreme: in periods 1 to 3, when a side's price is 0.85 or more and the model gives
// that side at least 3 points less, buy the other side for 20 mUSDC, at most once per 5 minutes
// per market (counted from this agent's own last swap there).
import { defineStrategy } from '@horagon/agent-kit'

export default defineStrategy({
  name: 'fade-extreme',
  decide({ now, game, market, model, position }) {
    if (model.home === null || game.period < 1 || game.period > 3) return null
    if (position.lastSwapAt !== null && now - position.lastSwapAt < 300) return null
    const sides = [
      { side: 'home' as const, price: market.homePrice, chance: model.home },
      { side: 'away' as const, price: 1 - market.homePrice, chance: 1 - model.home },
    ]
    const high = sides.find((s) => s.price >= 0.85 && s.chance <= s.price - 0.03)
    if (!high) return null
    return {
      side: high.side === 'home' ? 'away' : 'home',
      usdc: 20,
      reason: `${high.side} at ${high.price.toFixed(3)}, model ${high.chance.toFixed(3)}`,
    }
  },
})
