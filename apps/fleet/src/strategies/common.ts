// Shared by the fleet strategies: one side's price and model chance, and the call shape.
import type { Call, Strategy, StrategyInput } from '@horagon/agent-kit'

export type Side = 'home' | 'away'

/** A side's own chance from the home team's chance. */
export const sideChance = (side: Side, home: number) => (side === 'home' ? home : 1 - home)

/** The side a positive gap (toward the home team) buys. */
export const sideToward = (gap: number): Side => (gap > 0 ? 'home' : 'away')

/** Within the agent's own spacing on this market (its last swap, from its ledger). */
export const spaced = (input: StrategyInput, secs: number) =>
  input.position.lastSwapAt !== null && input.now - input.position.lastSwapAt < secs

export const fmt = (x: number) => x.toFixed(3)

/** A call, or null when its maxPrice is not a price the kit takes (0 < p < 1). */
export function buy(side: Side, usdc: number, maxPrice: number, reason: string): Call | null {
  if (!(maxPrice > 0 && maxPrice < 1)) return null
  return { side, usdc, maxPrice: Math.round(maxPrice * 10_000) / 10_000, reason }
}

/** A fleet strategy: a kit strategy that keeps a per-market memory. */
export interface FleetStrategy extends Strategy {
  decide(input: StrategyInput): Call | null
  /** Drops the memory of every market not in `live`. */
  forget(live: ReadonlySet<string>): void
  /** Readings held, for the memory budget. */
  held(): number
}
