// The disclosure check at start-up. The agent trades only from a wallet that the pre-registered
// metric already leaves out: a `team-burner` entry of docs/metrics-wallets.json (docs/metrics.md),
// added in a public commit before its first swap. The deploy ships the whole committed tree, so
// the file read here, at the repo root that AGENT_KEYPAIR resolves against, is the committed one.
// The fleet's wallets are team-burner entries too, so the role alone does not tell them apart: a
// wallet that docs/fleet-wallets.json names as a fleet agent is refused as well, or this agent
// would trade from it and /proof would class those swaps as that fleet agent's. A missing or
// unreadable file (either one) counts as not listed: the agent then refuses to start.
import { readFileSync } from 'node:fs'
import { errorSummary } from '@horagon/sdk'

/** Relative to the repo root. */
export const WALLETS_FILE = 'docs/metrics-wallets.json'
/** Relative to the repo root: which team wallet is which fleet agent. */
export const FLEET_FILE = 'docs/fleet-wallets.json'

/** The role the agent's wallet must have (the closed role list of docs/metrics.md). */
export const AGENT_ROLE = 'team-burner'

export type Listing = { listed: true } | { listed: false; reason: string }

const entryOf = (w: unknown) =>
  typeof w === 'object' && w !== null
    ? (w as { pubkey?: unknown; role?: unknown; name?: unknown })
    : {}

function readJson(path: string, label: string): { json: unknown } | { reason: string } {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    return { reason: `cannot read ${label} (${errorSummary(err).code ?? 'error'})` }
  }
  try {
    return { json: JSON.parse(text) }
  } catch {
    return { reason: `${label} is not valid JSON` }
  }
}

/**
 * Whether `pubkey` is a `team-burner` entry of `teamWallets` in the wallets file at `path`, and not
 * a fleet agent's wallet: one the fleet file at `fleetPath` names.
 */
export function teamBurnerListing(pubkey: string, path: string, fleetPath: string): Listing {
  const read = readJson(path, WALLETS_FILE)
  if ('reason' in read) return { listed: false, reason: read.reason }
  const wallets = entryOf(read.json) as { teamWallets?: unknown }
  if (!Array.isArray(wallets.teamWallets)) {
    return { listed: false, reason: `${WALLETS_FILE} has no teamWallets list` }
  }
  const mine = wallets.teamWallets.map(entryOf).filter((w) => w.pubkey === pubkey)
  if (mine.some((w) => w.role === AGENT_ROLE)) return fleetRefusal(pubkey, fleetPath)
  if (mine.length > 0) {
    const roles = mine.flatMap((w) => (typeof w.role === 'string' && w.role ? [w.role] : []))
    const what = roles.length > 0 ? `with role ${roles.join(', ')}` : 'without a role'
    return { listed: false, reason: `listed ${what}, not ${AGENT_ROLE}` }
  }
  return { listed: false, reason: 'not in teamWallets' }
}

/** Listed, unless the fleet file at `path` names `pubkey` (or cannot be read). */
function fleetRefusal(pubkey: string, path: string): Listing {
  const read = readJson(path, FLEET_FILE)
  if ('reason' in read) return { listed: false, reason: read.reason }
  const fleet = entryOf(read.json) as { agents?: unknown }
  if (!Array.isArray(fleet.agents)) {
    return { listed: false, reason: `${FLEET_FILE} has no agents list` }
  }
  const named = fleet.agents.map(entryOf).find((a) => a.pubkey === pubkey)
  if (named) {
    const who = typeof named.name === 'string' && named.name ? named.name : 'without a name'
    return { listed: false, reason: `named as fleet agent ${who} in ${FLEET_FILE}` }
  }
  return { listed: true }
}
