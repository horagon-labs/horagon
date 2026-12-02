// Types for scripts/check-fleet-wallets.mjs.

export interface FleetWallet {
  /** The agent's memo name (FLEET_AGENTS in packages/sdk/src/fleet.ts). */
  name: string
  pubkey: string
}

export type FleetWalletsCheck =
  | { ok: true; agents: FleetWallet[]; teamWallets: number }
  | { ok: false; errors: string[] }

/** The reference agent's wallet (horagon:bot): never a fleet wallet. */
export const REFERENCE_AGENT_WALLET: string

/**
 * Checks a parsed docs/fleet-wallets.json against a parsed docs/metrics-wallets.json: every fleet
 * pubkey must be a `teamWallets` pubkey (any role) and not the reference agent's wallet; names and
 * pubkeys are unique.
 */
export function checkFleetWallets(fleet: unknown, wallets: unknown): FleetWalletsCheck

export interface CliIo {
  stdout?: (text: string) => void
  stderr?: (text: string) => void
  readFile?: (path: string) => string
}
/** The CLI: 0 when the files pass, 1 with one line per fault, 2 when a file cannot be read. */
export function main(argv: string[], io?: CliIo): number
