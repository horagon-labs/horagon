// What a strategy sees and what it may answer. A strategy is a name and one `decide` function:
// given one NBA winner market at one moment, it returns a buy (a Call) or null. The runner's
// guards and caps hold around it whatever it returns (guards.ts, config.ts).
import { z } from 'zod'

export interface StrategyInput {
  /** Unix seconds. */
  now: number
  game: {
    id: string
    league: string
    home: string
    away: string
    status: string
    period: number
    /** Seconds left in the period; null when the feed has none. */
    clockSecs: number | null
    homeScore: number
    awayScore: number
    /** Scheduled tip-off, unix seconds. */
    tipoff: number
  }
  market: {
    pubkey: string
    /** When trading ends on chain, unix seconds. */
    endTs: number
    /** YES price: the market's chance that the home team wins, read live from the chain pool. */
    homePrice: number
    /** The pool's depth (L_eff) in mUSDC, from the chain; null in a replay, which has no pool. */
    liquidityUsdc: number | null
  }
  model: {
    /** Horagon's model chance that the home team wins (the API's modelProb). */
    home: number | null
    /** How old that model read is, in seconds; null when unknown. */
    ageSecs: number | null
  }
  timeLeft: {
    /** endTs - now. */
    marketSecs: number
    /** Regulation seconds left, estimated from the period and clock; null in overtime or unknown. */
    gameSecs: number | null
  }
  position: {
    homeShares: number
    awayShares: number
    /** mUSDC this agent sent to this market (the ledger: sends of unknown outcome count). */
    spentUsdc: number
    swaps: number
    /** Unix seconds of this agent's last swap here; null before the first. */
    lastSwapAt: number | null
  }
  caps: {
    /** mUSDC left of the per-game cap. */
    usdcLeft: number
    swapsLeft: number
    perSwapMax: number
  }
}

/** A buy. The runner may make it smaller (caps, balance, maxPrice), never larger. */
export interface Call {
  side: 'home' | 'away'
  /** mUSDC to spend. */
  usdc: number
  /** The side's own price after the swap must stay at or under this. */
  maxPrice?: number
  /** One line, logged with the call. */
  reason: string
}

export interface Strategy {
  /** The agent's name, unless --name gives another: 1 to 32 lower-case letters, digits, dashes. */
  name: string
  decide(input: StrategyInput): Call | null | Promise<Call | null>
}

/** Types a strategy; returns it unchanged. */
export function defineStrategy(s: Strategy): Strategy {
  return s
}

/** What the runner takes from a strategy: anything else is a skip, never a guess. */
export const CallSchema = z.strictObject({
  side: z.enum(['home', 'away']),
  usdc: z.number().finite().positive(),
  maxPrice: z.number().gt(0).lt(1).optional(),
  reason: z.string().max(200),
})

/** A module's strategy: its default export, or an export named `strategy`. */
export function strategyOf(mod: Record<string, unknown>): Strategy {
  const candidates = [mod.default, mod.strategy]
  // A CommonJS-style default holding the module namespace.
  const inner = (mod.default as Record<string, unknown> | undefined)?.default
  if (inner) candidates.push(inner)
  for (const c of candidates) {
    if (
      c &&
      typeof c === 'object' &&
      typeof (c as Strategy).name === 'string' &&
      typeof (c as Strategy).decide === 'function'
    ) {
      return c as Strategy
    }
  }
  throw new Error(
    'The strategy file must export a strategy (export default defineStrategy({ name, decide })).',
  )
}
