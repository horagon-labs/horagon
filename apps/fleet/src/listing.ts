// The disclosure check at start-up, dry run included. A fleet agent trades only from a wallet the
// pre-registered metric already leaves out: a team wallet of docs/metrics-wallets.json
// (docs/metrics.md, role `team-burner`), appended in a public commit before its first swap, that
// docs/fleet-wallets.json names as that agent. The deploy ships the whole committed tree, so the
// files read here, at the repo root, are the committed ones. A missing or unreadable file counts
// as not listed: the fleet then refuses to start (fail closed), as apps/keeper/src/agent/listing.ts
// does for horagon:bot.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkFleetWallets } from '../../../scripts/check-fleet-wallets.mjs'

/** The repo's wallets file: apps/fleet/src is three levels under the root. */
export const WALLETS_FILE = fileURLToPath(
  new URL('../../../docs/metrics-wallets.json', import.meta.url),
)
/** The repo's fleet file: which team wallet is which fleet agent. */
export const FLEET_FILE = fileURLToPath(
  new URL('../../../docs/fleet-wallets.json', import.meta.url),
)

/** The two files the listing reads. */
export interface ListingFiles {
  wallets: string
  fleet: string
}
export const LISTING_FILES: ListingFiles = { wallets: WALLETS_FILE, fleet: FLEET_FILE }

export type Listing = { listed: true } | { listed: false; reason: string }

const entryOf = (w: unknown) =>
  typeof w === 'object' && w !== null ? (w as { pubkey?: unknown; role?: unknown }) : {}

type Read = { json: unknown } | { reason: string }

function readJson(path: string, label: string): Read {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'error'
    return { reason: `cannot read ${label} (${code})` }
  }
  try {
    return { json: JSON.parse(text) }
  } catch {
    return { reason: `${label} is not valid JSON` }
  }
}

/**
 * Whether `pubkey` is the fleet agent `name`: docs/fleet-wallets.json names it so, and every
 * pubkey of that file is a team wallet of docs/metrics-wallets.json (scripts/check-fleet-wallets.mjs,
 * the check ops/push-fleet-listing.sh runs too). A file that fails the check lists nobody.
 */
export function fleetListing(
  name: string,
  pubkey: string,
  files: ListingFiles = LISTING_FILES,
): Listing {
  const wallets = readJson(files.wallets, 'docs/metrics-wallets.json')
  if ('reason' in wallets) return { listed: false, reason: wallets.reason }
  const fleet = readJson(files.fleet, 'docs/fleet-wallets.json')
  if ('reason' in fleet) return { listed: false, reason: fleet.reason }
  const checked = checkFleetWallets(fleet.json, wallets.json)
  if (!checked.ok) {
    const why = checked.errors.join('; ')
    return { listed: false, reason: `docs/fleet-wallets.json fails its check: ${why}` }
  }
  const mine = checked.agents.find((a) => a.name === name)
  if (!mine) return { listed: false, reason: `docs/fleet-wallets.json does not name ${name}` }
  if (mine.pubkey !== pubkey) {
    return { listed: false, reason: `docs/fleet-wallets.json lists ${name} as ${mine.pubkey}` }
  }
  return { listed: true }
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
