// The kit's caps and timing. The ceilings are the reference agent's own (horagon:bot: 100 mUSDC
// per swap, 2,000 mUSDC and 60 swaps per game): a config above them is refused, never clamped.

export const CEILINGS = { perSwap: 100, perGame: 2_000, swapsPerGame: 60 } as const
export const DEFAULT_CAPS = { perSwap: 50, perGame: 500, swapsPerGame: 20 } as const
/** The smallest swap the kit sends, in mUSDC. */
export const MIN_SWAP_USDC = 1
export const DEFAULT_SLIPPAGE_BPS = 200
export const MAX_SLIPPAGE_BPS = 1_000
export const DEFAULT_INTERVAL_SECS = 20
export const MIN_INTERVAL_SECS = 10

/** No swap in the last 120 s before the market's end_ts (the reference agent's buffer). */
export const END_BUFFER_SECS = 120
/** A model read older than this is stale. */
export const MODEL_MAX_AGE_SECS = 120
/** From Q4 on, a model this near 0 or 1 is settled (the reference agent's SETTLED_MODEL). */
export const SETTLED_MODEL = 0.001
/** At most one own swap per market in this many seconds. */
export const COOLDOWN_SECS = 30
/** Live mode builds a claim this often. */
export const CLAIM_EVERY_SECS = 600

export const DEFAULT_RPC_URL = 'https://api.devnet.solana.com'
export const DEFAULT_API_URL = 'https://www.horagon.xyz/api/v1'
/** Solana devnet's genesis hash: a devnet run requires it. */
export const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'

export interface Caps {
  /** mUSDC. */
  perSwap: number
  /** mUSDC. */
  perGame: number
  swapsPerGame: number
}

export interface RunConfig {
  caps: Caps
  slippageBps: number
  intervalSecs: number
}

export class ConfigError extends Error {
  override name = 'ConfigError'
}

/**
 * The run's caps and timing, with the defaults for what is not given. Anything above a ceiling,
 * under the minimum, or not a number is an error that says so.
 */
export function runConfig(
  given: {
    perSwap?: number
    perGame?: number
    swapsPerGame?: number
    slippageBps?: number
    intervalSecs?: number
  } = {},
): RunConfig {
  const caps: Caps = {
    perSwap: given.perSwap ?? DEFAULT_CAPS.perSwap,
    perGame: given.perGame ?? DEFAULT_CAPS.perGame,
    swapsPerGame: given.swapsPerGame ?? DEFAULT_CAPS.swapsPerGame,
  }
  const check = (label: string, v: number, min: number, max: number, int = false) => {
    if (!Number.isFinite(v) || (int && !Number.isInteger(v)) || v < min || v > max) {
      throw new ConfigError(
        `${label} must be ${int ? 'a whole number ' : ''}from ${min} to ${max}, got ${v}`,
      )
    }
  }
  check('--max-per-swap (mUSDC)', caps.perSwap, MIN_SWAP_USDC, CEILINGS.perSwap)
  check('--max-per-game (mUSDC)', caps.perGame, MIN_SWAP_USDC, CEILINGS.perGame)
  check('--max-swaps', caps.swapsPerGame, 1, CEILINGS.swapsPerGame, true)
  const slippageBps = given.slippageBps ?? DEFAULT_SLIPPAGE_BPS
  check('--slippage-bps', slippageBps, 0, MAX_SLIPPAGE_BPS, true)
  const intervalSecs = given.intervalSecs ?? DEFAULT_INTERVAL_SECS
  check('--interval (seconds)', intervalSecs, MIN_INTERVAL_SECS, 3_600)
  return { caps, slippageBps, intervalSecs }
}
