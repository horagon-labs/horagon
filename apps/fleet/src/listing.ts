// The disclosure check at start-up, dry run included. A fleet agent trades only from a wallet the
// pre-registered metric already leaves out: a `team-agent` entry of docs/metrics-wallets.json
// (docs/metrics.md), appended in a public commit before its first swap. The deploy ships the
// whole committed tree, so the file read here, at the repo root, is the committed one. A missing
// or unreadable file counts as not listed: the fleet then refuses to start (fail closed), as
// apps/keeper/src/agent/listing.ts does for horagon:bot.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TEAM_AGENT_ROLE } from '@horagon/sdk'

/** The repo's wallets file: apps/fleet/src is three levels under the root. */
export const WALLETS_FILE = fileURLToPath(
  new URL('../../../docs/metrics-wallets.json', import.meta.url),
)

export type Listing = { listed: true } | { listed: false; reason: string }

const entryOf = (w: unknown) =>
  typeof w === 'object' && w !== null ? (w as { pubkey?: unknown; role?: unknown }) : {}

/** Whether `pubkey` is a `team-agent` entry of `teamWallets` in the wallets file at `path`. */
export function teamAgentListing(pubkey: string, path: string = WALLETS_FILE): Listing {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'error'
    return { listed: false, reason: `cannot read docs/metrics-wallets.json (${code})` }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { listed: false, reason: 'docs/metrics-wallets.json is not valid JSON' }
  }
  const wallets = entryOf(json) as { teamWallets?: unknown }
  if (!Array.isArray(wallets.teamWallets)) {
    return { listed: false, reason: 'docs/metrics-wallets.json has no teamWallets list' }
  }
  const mine = wallets.teamWallets.map(entryOf).filter((w) => w.pubkey === pubkey)
  if (mine.some((w) => w.role === TEAM_AGENT_ROLE)) return { listed: true }
  if (mine.length > 0) {
    const roles = mine.flatMap((w) => (typeof w.role === 'string' && w.role ? [w.role] : []))
    const what = roles.length > 0 ? `with role ${roles.join(', ')}` : 'without a role'
    return { listed: false, reason: `listed ${what}, not ${TEAM_AGENT_ROLE}` }
  }
  return { listed: false, reason: 'not in teamWallets' }
}

/**
 * The attestor's pubkey: the one `attestor` entry of the wallets file at `path`. Its LpPosition is
 * the Clutch Window's team reserve (gate 4c reads it). Null when the file cannot be read or does not
 * hold exactly one attestor.
 */
export function attestorOf(path: string = WALLETS_FILE): string | null {
  let json: unknown
  try {
    json = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
  const wallets = entryOf(json) as { teamWallets?: unknown }
  if (!Array.isArray(wallets.teamWallets)) return null
  const found = wallets.teamWallets
    .map(entryOf)
    .filter((w) => w.role === 'attestor' && typeof w.pubkey === 'string')
  return found.length === 1 ? (found[0]?.pubkey as string) : null
}
