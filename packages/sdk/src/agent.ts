/**
 * The wallet of Horagon's disclosed reference agent (README "Reference agent"). It is listed as
 * `team-burner` in docs/metrics-wallets.json, so the fan count treats it as team. A trade counts
 * as the agent's when its wallet is exactly this one, whatever its memo: the `horagon:bot` memo
 * is a second guard and is not the agent's alone.
 */
export const REFERENCE_AGENT_WALLET = '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z'

/**
 * The reference agent's per-game caps, by era: what `cappedAt` and `capKind` (the API's
 * `activity.agent` and `NightGame.agent`) are computed from. One entry per agent build that
 * changed them, in deploy order, each in force from its deploy for every game whose scheduled
 * tip-off falls after it.
 *
 * Why a dated list here, and not the agent's heartbeat or a web constant: the heartbeat states
 * only the agent's mode now, not the caps it ran under on a past night, and the caps change with
 * the agent's code (the pacing deploy raised the swap cap from 40 to 60). A night is always read
 * under the caps of its own era, never under today's. The newest era must equal the AGENT_*
 * defaults of apps/keeper/src/agent/config.ts (test/agent.test.ts reads them there); append an
 * era in the same change that deploys new defaults, or when an AGENT_* override on the VPS
 * changes a cap.
 */
export interface AgentCapEra {
  /** When this era's agent went live, ISO UTC. */
  from: string
  /** The keeper revision that brought it. */
  rev: string
  /** AGENT_MAX_PER_GAME: raw mUSDC (6 decimals) the agent may spend on one market. */
  maxPerGameRaw: bigint
  /** AGENT_MAX_SWAPS_PER_GAME. */
  maxSwapsPerGame: number
  /** AGENT_MIN_SWAP, raw mUSDC: the agent skips for budget only when less than this is left. */
  minSwapRaw: bigint
  /** AGENT_OT_EXTRA: each overtime grows both caps by this share of them (0: no growth). */
  otExtra: number
}

export const AGENT_CAP_ERAS: readonly AgentCapEra[] = [
  // The first agent (89100cc, the time of its commit: it cannot have gone live before). It
  // traded ET 2026-11-27 under these caps: MIA @ NYK stopped at exactly 40 swaps, six games at
  // exactly 2,000 mUSDC. No overtime growth existed yet.
  {
    from: '2026-11-26T05:25:54Z',
    rev: '89100cc',
    maxPerGameRaw: 2_000_000_000n,
    maxSwapsPerGame: 40,
    minSwapRaw: 1_000_000n,
    otExtra: 0,
  },
  // The pacing deploy (4668643, live 2026-11-28 about 17:55Z, hours before ET 11-28's first
  // market opened at 21:00Z, so no game straddles the two eras): 60 swaps, +10% per overtime.
  {
    from: '2026-11-28T17:55:00Z',
    rev: '4668643',
    maxPerGameRaw: 2_000_000_000n,
    maxSwapsPerGame: 60,
    minSwapRaw: 1_000_000n,
    otExtra: 0.1,
  },
]

/** The cap era in force at `tipoffSecs` (unix seconds), or null before the agent existed. */
export function agentCapEra(tipoffSecs: number): AgentCapEra | null {
  let found: AgentCapEra | null = null
  for (const era of AGENT_CAP_ERAS) {
    if (Date.parse(era.from) / 1000 <= tipoffSecs) found = era
  }
  return found
}

/** Shares in parts per billion, as apps/keeper/src/agent/pace.ts takes them. */
const PPB = 1_000_000_000

/**
 * The per-game caps once `period` is reached: apps/keeper/src/agent/pace.ts `paceCaps` without
 * the pace (the pace only holds part of them back for later; it never ends the agent's trading).
 * At most 4 overtimes count, as there. Caps only grow with the period, so the caps of a game's
 * last period are the largest it had.
 */
export function agentCaps(era: AgentCapEra, period: number): { usdcRaw: bigint; swaps: number } {
  const ots = Math.min(4, Math.max(0, period - 4))
  const share = Math.round(era.otExtra * ots * PPB)
  return {
    usdcRaw: era.maxPerGameRaw + (era.maxPerGameRaw * BigInt(share)) / BigInt(PPB),
    swaps: era.maxSwapsPerGame + Math.floor((era.maxSwapsPerGame * share) / PPB),
  }
}

/** Why the agent stopped for good on a market: its swap count, or its mUSDC budget. */
export type AgentCapKind = 'swaps' | 'budget'

/**
 * Whether the agent's totals on one market reach the caps of `period` (decide.ts order: the swap
 * count first, then the budget, which counts as used when less than the minimum swap is left).
 * A flat price while the agent is within its caps (in its band) is never a cap.
 */
export function agentCapKind(
  era: AgentCapEra,
  period: number,
  totals: { swaps: number; spentRaw: bigint },
): AgentCapKind | null {
  const caps = agentCaps(era, period)
  if (totals.swaps >= caps.swaps) return 'swaps'
  if (caps.usdcRaw - totals.spentRaw < era.minSwapRaw) return 'budget'
  return null
}
