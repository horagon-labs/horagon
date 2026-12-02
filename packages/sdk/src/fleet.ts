/**
 * Horagon's agent fleet (docs/fleet-and-proof.md): disclosed team agents built on
 * packages/agent-kit, each with its own devnet key. Every fleet wallet is a team wallet of
 * docs/metrics-wallets.json (role `team-burner`, one of the pre-registered roles) before its first
 * swap, so the fan count (scripts/count-fans.mjs) puts it in the team class, and
 * docs/fleet-wallets.json names which team wallet is which agent. Its swaps also carry the
 * `horagon:bot` memo and an `agent:<name>` memo with one of the names below.
 */

export interface FleetAgent {
  /** The `agent:<name>` memo its swaps carry; a valid kit agent name. */
  name: string
  /** A short title for the board. */
  title: string
  /** What it does, in one line: shown on /agent as written. */
  strategy: string
}

/** The fleet, in the board's order. Names are fixed: the fleet's keys are made under them. */
export const FLEET_AGENTS: readonly FleetAgent[] = [
  {
    name: 'fleet-steady',
    title: 'Slow model',
    strategy: 'Follows our win model, but its 5-minute average, so one basket does not move it.',
  },
  {
    name: 'fleet-momentum',
    title: 'Scoring runs',
    strategy: 'Buys the team on a 7-point run when the price has not caught up yet.',
  },
  {
    name: 'fleet-fade',
    title: 'Fade the swing',
    strategy:
      'Buys the other side when the price jumps much further than the model in 5 minutes, periods 1 to 3.',
  },
  {
    name: 'fleet-closer',
    title: 'Late game',
    strategy:
      'Trades only the last 6 minutes and overtime, toward the model, which knows most then.',
  },
  {
    name: 'fleet-anchor',
    title: 'Pregame anchor',
    strategy:
      'In the first half, holds the price halfway between our model and the price it first saw after tip-off.',
  },
]

/** The fleet agent of this memo name, or undefined. */
export function fleetAgent(name: string): FleetAgent | undefined {
  return FLEET_AGENTS.find((a) => a.name === name)
}
