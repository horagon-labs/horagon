// The disclosed reference agent, as the site explains it (R2b): its rules for the /agent page, and
// the game page's line of who traded. GameScreen is client code, so this file value-imports
// nothing from @horagon/sdk: the counts and the agent's wallet come in the game's `activity`.
import type { GameActivity, Health } from '@horagon/sdk'
import { lastMover, type MoveBy } from './chrono/moves'

/**
 * The agent's rules in display units. Each is the default in apps/keeper/src/agent/config.ts
 * (ParamsSchema) unless its comment names another file; test/agent.test.tsx reads them there.
 * When an AGENT_* value changes on the VPS, change it here in the same release.
 */
export const AGENT_PARAMS = {
  /** AGENT_INTERVAL_SECS: one round of every market this often. */
  intervalSecs: 20,
  /** AGENT_FAN_LAG_SECS: no swap this long after any other wallet's swap on the market. */
  fanLagSecs: 90,
  /** AGENT_MODEL_MAX_AGE_SECS: the model must be this fresh. */
  modelMaxAgeSecs: 60,
  /** AGENT_END_BUFFER_SECS: no swap this close to the market's end_ts. */
  endBufferSecs: 120,
  /** AGENT_BAND: no swap while the price is at most this far from the model. */
  band: 0.04,
  /** AGENT_STOP_SHORT: the target stops this short of the model. */
  stopShort: 0.02,
  /** AGENT_MAX_PER_SWAP, mUSDC. */
  maxPerSwapUsdc: 100,
  /** AGENT_MAX_PER_GAME, mUSDC per market. */
  maxPerGameUsdc: 2_000,
  /** AGENT_MAX_SWAPS_PER_GAME, per market. */
  maxSwapsPerGame: 60,
  /** AGENT_PACE_HEAD: the share of both limits usable at tip-off (pace.ts). */
  paceHead: 0.1,
  /** AGENT_PACE_GAMMA: the share held back is (1 - paceHead) * (time left)^paceGamma. */
  paceGamma: 0.5,
  /** AGENT_SMOOTH_READS: before Q4 it aims at an EMA of this many model readings. */
  smoothReads: 8,
  /** AGENT_REVERSE_HOLD_SECS: no buy of the other side this long after its last buy. */
  reverseHoldSecs: 120,
  /** AGENT_OT_EXTRA: each overtime adds this share to both limits. */
  otExtra: 0.1,
  /** ANOMALY_HOLD_SECS in apps/keeper/src/agent/guards.ts. */
  anomalyHoldSecs: 120,
  /**
   * The horn skip in apps/keeper/src/agent/decide.ts: no swap at a 0:00 clock from this period
   * on (the 4th quarter, then overtime).
   */
  hornFromPeriod: 4,
} as const

/** The agent's mode as /health reports it from the agent's own heartbeat (`Health['agent']`). */
export type AgentBeat = NonNullable<Health['agent']>

/**
 * A heartbeat older than this says the agent is not running: it beats after every round, one
 * round every AGENT_INTERVAL_SECS (20 s). The same bound as the Practice counterparty's.
 */
export const AGENT_FRESH_SECS = 120

/**
 * /agent's line on the agent's mode, read from its heartbeat on the server, never a fixed claim.
 * Null, so the page says nothing about the mode, without a heartbeat, after a clean stop, or when
 * the last beat is older than AGENT_FRESH_SECS.
 */
export function agentModeLine(beat: AgentBeat | null | undefined): string | null {
  if (!beat || beat.stopped || beat.heartbeatAgeSecs > AGENT_FRESH_SECS) return null
  return beat.dryRun
    ? 'Its heartbeat says it runs as a dry run now: it decides and sends nothing.'
    : 'Its heartbeat says it trades live now: it sends the swaps it decides.'
}

/** The rate rule (b) of docs/metrics.md, as BOT_RATE in scripts/count-fans.mjs. */
export const BOT_RATE = { swaps: 20, seconds: 300 } as const

/**
 * The game page's disclosure (R4): no bare 90 s rule; /agent states that rule with what it can
 * miss. Per-game caps mean the price can stand still, so it claims no tracking either.
 */
export const AGENT_DISCLOSURE =
  'A disclosed Horagon agent trades toward the model, within per-game caps, so the price can stand still. It never counts as a fan.'

/**
 * Swaps by who made them, and the moves when the API lists them: a game's `activity`, or a
 * night game's `calls` (the share image of a final game).
 */
export interface MoveCounts {
  agent: { swaps: number }
  fans: { swaps: number }
  others: { swaps: number }
  /**
   * Horagon's fleet agents (docs/fleet-and-proof.md), a part of `others`: a game's
   * `activity.fleet`, or a night game's `calls.fleet`. Absent when none traded.
   */
  fleet?: { swaps: number }
  moves?: GameActivity['moves']
}

/** The fleet's swaps among `others`, never more than them. */
const fleetOf = (a: MoveCounts) => Math.min(a.fleet?.swaps ?? 0, a.others.swaps)

/**
 * The game page's tally once a fan has traded (spec 5.3): swap counts by who made them, from the
 * game's `activity`. "Moves: our bot 40 · fans 1 · others 0".
 */
export function activityLine(a: MoveCounts): string {
  const fleet = fleetOf(a)
  if (fleet > 0) {
    return `Moves: our bot ${a.agent.swaps} · our fleet ${fleet} · fans ${a.fans.swaps} · others ${a.others.swaps - fleet}`
  }
  return `Moves: our bot ${a.agent.swaps} · fans ${a.fans.swaps} · others ${a.others.swaps}`
}

/**
 * Once fans trade, the lead names who moved the price last (M4), from the newest of the game's
 * listed moves: the same record the dial's ticks draw. Another team or bot wallet, or no list,
 * keeps the plain line. Never longer than that line, so a new mover moves nothing under it.
 */
export function lastMoveLead(last: MoveBy | null, trading: boolean, fleet = false): string {
  // With fleet swaps on the game, "bot" would hide them: the line names the agents.
  const ours = fleet ? 'our disclosed agents' : 'our disclosed bot'
  if (last === 'fan') {
    return trading
      ? `A fan moved this price last. ${fleet ? 'Our disclosed agents trade' : 'Our disclosed bot trades'} it too.`
      : `A fan made the last move here. ${fleet ? 'Our disclosed agents' : 'Our disclosed bot'} traded too.`
  }
  if (last === 'agent') {
    return trading
      ? 'Our disclosed bot moved this price last. Fans trade it too.'
      : 'Our disclosed bot made the last move here. Fans traded too.'
  }
  return trading
    ? `Fans and ${ours} move this price. Your call moves it too.`
    : `Fans and ${ours} moved this price.`
}

/** The two lines right after the game page's price (spec 5.3): who sets it, then the tally. */
export interface WhoMoved {
  /** Sans 13: who moves the price, and what a call does to it. */
  lead: string
  /** Mono 12: the counts; with no fan trade, the invitation comes first, never the zero. */
  tally: string
}

/**
 * Who moved the price under the dial (spec 5.3). With no fan trade the line invites one while
 * the market trades (`trading`, canTrade of the dial); a final, halted or resolved game reads
 * closed everywhere, so it invites no one.
 */
export function whoMoved(a: MoveCounts, trading: boolean): WhoMoved {
  const fleet = fleetOf(a)
  if (a.fans.swaps > 0) {
    return { lead: lastMoveLead(lastMover(a.moves), trading, fleet > 0), tally: activityLine(a) }
  }
  const rest = a.others.swaps - fleet
  const others = rest > 0 ? ` · others ${rest}` : ''
  if (fleet > 0) {
    // Fleet swaps on the game: the bot alone did not set this price.
    const counts = `our bot ${a.agent.swaps} · our fleet ${fleet} · fans 0${others}`
    return trading
      ? {
          lead: 'Until fans trade, our disclosed agents set this price. Your call moves it.',
          tally: `No fan trades yet: be the first to move it · ${counts}`,
        }
      : {
          lead: 'No fan traded here: our disclosed agents set this price.',
          tally: `No fan trades · ${counts}`,
        }
  }
  const counts = `our bot ${a.agent.swaps} · fans 0${others}`
  return trading
    ? {
        lead: 'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.',
        tally: `No fan trades yet: be the first to move it · ${counts}`,
      }
    : {
        lead: 'No fan traded here: our disclosed bot set this price from our win model.',
        tally: `No fan trades · ${counts}`,
      }
}
