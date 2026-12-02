// The team wallets of docs/metrics-wallets.json, the file the official fan count reads
// (scripts/count-fans.mjs). Imported at build time, as packages/mcp and packages/agent-kit do, so
// the API runs inside the apps/web Vercel function with no file read, and appending a wallet to
// that file is the only step: no hand-kept copy to fall out of step.
import { TEAM_AGENT_ROLE } from '@horagon/sdk'
import walletsFile from '../../../docs/metrics-wallets.json'

type WalletsFile = { teamWallets: Array<{ pubkey: string; role: string }> }

const entries = (walletsFile as WalletsFile).teamWallets

/** Every `teamWallets` pubkey with its role. */
export const TEAM_WALLET_ROLES: ReadonlyMap<string, string> = new Map(
  entries.map((w) => [w.pubkey, w.role]),
)

/** Every `teamWallets` pubkey: never a fan, whatever its role. */
export const TEAM_WALLETS: ReadonlySet<string> = new Set(TEAM_WALLET_ROLES.keys())

/** The fleet's wallets (role `team-agent`, docs/fleet-and-proof.md): team, shown by name. */
export const TEAM_AGENT_WALLETS: ReadonlySet<string> = new Set(
  entries.filter((w) => w.role === TEAM_AGENT_ROLE).map((w) => w.pubkey),
)
