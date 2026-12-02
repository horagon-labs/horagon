// The fleet's environment (.env.fleet on the VPS, read by the systemd unit), docs/fleet-and-proof.md
// 3.7. Nothing here is a secret: the keys live as files under FLEET_HOME/keys.
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { DEFAULT_API_URL, DEFAULT_RPC_URL, type RunConfig, runConfig } from '@horagon/agent-kit'
import { FLEET_AGENTS } from '@horagon/sdk'
import { z } from 'zod'

/** Gate 2's floor: horagon:bot steps back 90 s after another wallet, so 180 s leaves it 90 s. */
export const MIN_MARKET_GAP_SECS = 180

/**
 * The kit caps of every fleet agent (docs/fleet-and-proof.md 3.2): 40 mUSDC per swap, 400 mUSDC
 * and 15 swaps per game, 200 bps of slippage, a round every 20 s. All under the kit ceilings.
 */
export const FLEET_RUN: RunConfig = runConfig({
  perSwap: 40,
  perGame: 400,
  swapsPerGame: 15,
  slippageBps: 200,
  intervalSecs: 20,
})

export class FleetConfigError extends Error {
  override name = 'FleetConfigError'
}

export interface FleetConfig {
  /** FLEET_ENABLED=1: run at all. */
  enabled: boolean
  /** FLEET_LIVE=1: send. Otherwise every agent is a dry run. */
  live: boolean
  /** keys/, ledgers, locks and the STOP file. */
  home: string
  rpcUrl: string
  apiUrl: string
  /** The agents to run, in FLEET_AGENTS order. */
  agents: string[]
  /** Gate 2: at most one fleet swap per market in this many seconds. */
  marketGapSecs: number
  /** FLEET_VERBOSE=1: keep the kit's routine skip lines in the log. */
  verbose: boolean
}

const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()))

const EnvSchema = z.object({
  FLEET_ENABLED: optional,
  FLEET_LIVE: optional,
  FLEET_HOME: optional,
  FLEET_RPC_URL: optional,
  FLEET_API_URL: optional,
  FLEET_AGENTS: optional,
  FLEET_MARKET_GAP_SECS: optional,
  FLEET_VERBOSE: optional,
})

const NAMES = FLEET_AGENTS.map((a) => a.name)

/** The fleet's settings from `env`; anything it cannot read is a FleetConfigError naming it. */
export function loadConfig(
  env: Record<string, string | undefined>,
  home: string = homedir(),
): FleetConfig {
  const e = EnvSchema.parse(env)
  const flag = (name: string, v: string | undefined) => {
    if (v === undefined || v === '0') return false
    if (v === '1') return true
    throw new FleetConfigError(`${name} must be 1 or 0, got ${JSON.stringify(v)}`)
  }
  let fleetHome = e.FLEET_HOME ?? join(home, '.horagon-fleet')
  if (fleetHome === '~' || fleetHome.startsWith('~/')) fleetHome = join(home, fleetHome.slice(1))
  if (!isAbsolute(fleetHome)) throw new FleetConfigError('FLEET_HOME must be an absolute path')
  let agents = NAMES
  if (e.FLEET_AGENTS !== undefined) {
    const asked = e.FLEET_AGENTS.split(',').map((s) => s.trim())
    const unknown = asked.filter((n) => !NAMES.includes(n))
    if (unknown.length > 0) {
      throw new FleetConfigError(
        `FLEET_AGENTS names no fleet agent: ${unknown.join(', ')} (the fleet is ${NAMES.join(', ')})`,
      )
    }
    agents = NAMES.filter((n) => asked.includes(n))
  }
  let marketGapSecs = MIN_MARKET_GAP_SECS
  if (e.FLEET_MARKET_GAP_SECS !== undefined) {
    const n = Number(e.FLEET_MARKET_GAP_SECS)
    if (!Number.isInteger(n) || n < MIN_MARKET_GAP_SECS || n > 3_600) {
      throw new FleetConfigError(
        `FLEET_MARKET_GAP_SECS must be a whole number from ${MIN_MARKET_GAP_SECS} to 3600, got ${e.FLEET_MARKET_GAP_SECS}`,
      )
    }
    marketGapSecs = n
  }
  return {
    enabled: flag('FLEET_ENABLED', e.FLEET_ENABLED),
    live: flag('FLEET_LIVE', e.FLEET_LIVE),
    home: fleetHome,
    rpcUrl: e.FLEET_RPC_URL ?? DEFAULT_RPC_URL,
    apiUrl: e.FLEET_API_URL ?? DEFAULT_API_URL,
    agents,
    marketGapSecs,
    verbose: flag('FLEET_VERBOSE', e.FLEET_VERBOSE),
  }
}
