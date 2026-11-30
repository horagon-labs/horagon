// The wallets the kit never runs as: the disclosed reference agent and every team wallet of
// docs/metrics-wallets.json. The file is bundled at build time, and read again at run time when
// the kit runs from the repo (dist/ and src/ both sit three levels under the root), so a team
// wallet appended after the last build is refused too. An outside agent is never a team wallet.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import metricsWallets from '../../../docs/metrics-wallets.json' with { type: 'json' }

type WalletsFile = { teamWallets: Array<{ pubkey: string }> }

const pubkeysOf = (file: WalletsFile) => file.teamWallets.map((w) => w.pubkey)

/** Every `teamWallets` pubkey of docs/metrics-wallets.json as bundled at build time. */
export const TEAM_WALLETS: ReadonlySet<string> = new Set(pubkeysOf(metricsWallets as WalletsFile))

/** docs/metrics-wallets.json of the repo the kit runs from, when it is there. */
export const REPO_WALLETS_FILE = fileURLToPath(
  new URL('../../../docs/metrics-wallets.json', import.meta.url),
)

/**
 * The team wallets in the file at `path` now, or an empty list when there is no such file. A file
 * that is there but cannot be read as the wallets list throws: the refusal never fails open.
 */
export function teamWalletsAt(path: string): string[] {
  if (!existsSync(path)) return []
  try {
    const file = JSON.parse(readFileSync(path, 'utf8')) as WalletsFile
    if (!Array.isArray(file.teamWallets)) throw new Error('no teamWallets list')
    return pubkeysOf(file).filter((p): p is string => typeof p === 'string')
  } catch (err) {
    throw new Error(`${path} cannot be read as the team wallets list: ${(err as Error).message}`)
  }
}

/** A key the kit refuses: the reference agent's, or a team wallet's (bundled or in the repo now). */
export function isRefusedWallet(pubkey: string, repoFile = REPO_WALLETS_FILE): boolean {
  return (
    pubkey === REFERENCE_AGENT_WALLET ||
    TEAM_WALLETS.has(pubkey) ||
    teamWalletsAt(repoFile).includes(pubkey)
  )
}
