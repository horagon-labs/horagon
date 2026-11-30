// The wallets the kit never runs as: the disclosed reference agent and every team wallet of
// docs/metrics-wallets.json, bundled at build time (the file is the source; nothing here is read
// at run time). An outside agent is never a team wallet.
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import metricsWallets from '../../../docs/metrics-wallets.json' with { type: 'json' }

/** Every `teamWallets` pubkey of docs/metrics-wallets.json. */
export const TEAM_WALLETS: ReadonlySet<string> = new Set(
  (metricsWallets as { teamWallets: Array<{ pubkey: string }> }).teamWallets.map((w) => w.pubkey),
)

/** A key the kit refuses: the reference agent's, or a team wallet's. */
export function isRefusedWallet(pubkey: string): boolean {
  return pubkey === REFERENCE_AGENT_WALLET || TEAM_WALLETS.has(pubkey)
}
