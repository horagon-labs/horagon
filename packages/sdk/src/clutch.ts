// The Clutch Window's defaults (docs/clutch-window.md section 3), shared by the keeper and the
// API. The web keeps its own copy of the numbers it quotes (apps/web/lib/push/copy.ts), pinned
// to these by a test, so no SDK value reaches the first-load bundle of `/`.

export const CLUTCH_DEFAULTS = {
  /** Whole mUSDC deposited by the reserve. */
  amountUsdc: 1_000,
  /** Whole mUSDC of the guard swap in the deposit transaction. */
  guardSwapUsdc: 1,
  /** Q4 5:00: the detector fires at this clock or less. */
  maxClockSecs: 300,
  /** Never in the last game minute. */
  minClockSecs: 60,
  /** The largest score margin that counts as close. */
  maxMargin: 6,
  /**
   * The YES price band: where the deposit transaction with its guard swap stays within 85% of
   * the 1.4M CU maximum (1,190,000). Simulated on devnet (docs/clutch-window.md 2.1) it used at
   * most 1,186k inside 0.47-0.53, 1,227k at 0.449 and 1,261k-1,265k near 0.41, and ran out of
   * compute from about 0.21 down.
   */
  minPrice: 0.47,
  maxPrice: 0.53,
  /** Not within 3 minutes of the market's end_ts (chain time). */
  endGuardSecs: 180,
  /** The feed read must be at most this old. */
  feedFreshSecs: 30,
  /** Whole mUSDC of the fixed swap the depth measure quotes. */
  depthProbeUsdc: 10,
} as const

export type ClutchDefaults = typeof CLUTCH_DEFAULTS

/** `CLUTCH_MODE`: off (default), dry (rows and pushes, no transaction) or on. */
export const CLUTCH_MODES = ['off', 'dry', 'on'] as const
export type ClutchMode = (typeof CLUTCH_MODES)[number]
