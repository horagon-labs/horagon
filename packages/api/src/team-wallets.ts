// The team wallets of docs/metrics-wallets.json, the file the official fan count reads
// (scripts/count-fans.mjs), and the fleet's of docs/fleet-wallets.json. Imported at build time, as
// packages/mcp and packages/agent-kit do, so the API runs inside the apps/web Vercel function with
// no file read, and appending a wallet to those files is the only step: no hand-kept copy to fall
// out of step.
import fleetFile from '../../../docs/fleet-wallets.json'
import walletsFile from '../../../docs/metrics-wallets.json'

type WalletsFile = { teamWallets: Array<{ pubkey: string; role: string }> }
type FleetFile = { agents: Array<{ name: string; pubkey: string }> }

const entries = (walletsFile as WalletsFile).teamWallets

/** Every `teamWallets` pubkey with its role. */
export const TEAM_WALLET_ROLES: ReadonlyMap<string, string> = new Map(
  entries.map((w) => [w.pubkey, w.role]),
)

/** Every `teamWallets` pubkey: never a fan, whatever its role. */
export const TEAM_WALLETS: ReadonlySet<string> = new Set(TEAM_WALLET_ROLES.keys())

/**
 * The fleet's wallets (docs/fleet-and-proof.md): the pubkeys docs/fleet-wallets.json names, in its
 * order, kept only where docs/metrics-wallets.json lists them as team wallets (any role; the fleet's
 * are team-burner). Team, shown by name. scripts/check-fleet-wallets.mjs fails a fleet file that
 * names any other pubkey, so in a checked tree this is the whole fleet file.
 */
export const FLEET_WALLETS: ReadonlySet<string> = new Set(
  (fleetFile as FleetFile).agents.map((a) => a.pubkey).filter((pubkey) => TEAM_WALLETS.has(pubkey)),
)
