// The kit's hard guards. A strategy cannot switch any of them off: they run before the strategy
// and again after it, and a run that fails one of the start checks never begins.
import { assertNotMainnetGenesis, isValidAgentName } from '@horagon/sdk'
import type { Connection } from '@solana/web3.js'
import {
  COOLDOWN_SECS,
  DEVNET_GENESIS_HASH,
  END_BUFFER_SECS,
  MIN_SWAP_USDC,
  MODEL_MAX_AGE_SECS,
  SETTLED_MODEL,
} from './config'
import { isRefusedWallet } from './team-wallets'

export class GuardError extends Error {
  override name = 'GuardError'
}

export type Cluster = 'devnet' | 'localnet'

export interface Mode {
  live: boolean
  practice: boolean
}

/**
 * Dry run unless --live. --live with --dry-run is an error, and --live with --practice is
 * refused: the Practice page tells players that no one else trades the replay.
 */
export function resolveMode(flags: { live?: boolean; dryRun?: boolean; practice?: boolean }): Mode {
  if (flags.live && flags.dryRun) {
    throw new GuardError('--live and --dry-run cannot both be given: pick one.')
  }
  if (flags.live && flags.practice) {
    throw new GuardError(
      'Practice is dry run only: --live with --practice is refused. The Practice page tells players that no one else trades its replay, and an outside agent trading it would make that line false.',
    )
  }
  return { live: flags.live === true, practice: flags.practice === true }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * Devnet only. An RPC URL that names mainnet is refused outright; --cluster localnet needs a
 * localhost, 127.0.0.1 or [::1] RPC.
 */
export function checkRpcUrl(url: string, cluster: Cluster): void {
  if (url.toLowerCase().includes('mainnet')) {
    throw new GuardError('The RPC URL names mainnet: the kit runs on Solana devnet only.')
  }
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    throw new GuardError('The RPC URL is not a URL.')
  }
  if (cluster === 'localnet' && !LOCAL_HOSTS.has(host)) {
    throw new GuardError(
      '--cluster localnet needs an RPC on localhost, 127.0.0.1 or [::1]; this one is not local.',
    )
  }
}

/**
 * The RPC's genesis hash: never mainnet's, and devnet's unless --cluster localnet (a local
 * validator has its own). Any RPC failure stops the run.
 */
export async function checkCluster(
  connection: Pick<Connection, 'getGenesisHash'>,
  cluster: Cluster,
): Promise<void> {
  await assertNotMainnetGenesis(connection)
  if (cluster === 'localnet') return
  const genesis = await connection.getGenesisHash()
  if (genesis !== DEVNET_GENESIS_HASH) {
    throw new GuardError(
      'This RPC does not serve Solana devnet (its genesis hash is not the devnet one). For a local validator, pass --cluster localnet with a localhost RPC.',
    )
  }
}

/** The kit never runs as the reference agent or a team wallet of docs/metrics-wallets.json. */
export function checkAgentKey(pubkey: string): void {
  if (isRefusedWallet(pubkey)) {
    throw new GuardError(
      'This key is the reference agent (horagon:bot) or a team wallet of docs/metrics-wallets.json: the kit runs only from a key of your own (keygen makes one).',
    )
  }
}

/** --name, else the strategy's name, checked like the SDK's agent memo. */
export function agentNameFor(flag: string | undefined, strategyName: string): string {
  const name = flag ?? strategyName
  if (!isValidAgentName(name)) {
    throw new GuardError(
      `Not a usable agent name: ${JSON.stringify(name)}. Use 1 to 32 lower-case letters, digits or inner dashes; not bot or fan, no "horagon" anywhere, and not starting with "reference" or "team".`,
    )
  }
  return name
}

export type SkipReason =
  | 'not-live'
  | 'before-tipoff'
  | 'horn'
  | 'end-buffer'
  | 'market-not-open'
  | 'no-price'
  | 'no-model'
  | 'stale-model'
  | 'settled-model'
  | 'cooldown'
  | 'caps-reached'

/** One market at one moment, as the guards read it. */
export interface Frame {
  now: number
  gameStatus: string
  tipoff: number
  period: number
  clockSecs: number | null
  /** The API's market status. */
  marketStatus: string
  /** Closed on chain: resolved, or past end_ts. */
  marketClosed: boolean
  endTs: number
  homePrice: number | null
  model: number | null
  modelAgeSecs: number | null
  lastOwnSwapAt: number | null
  usdcLeft: number
  swapsLeft: number
}

/** The horn: from Q4 on, the clock at 0. */
export const isHorn = (period: number, clockSecs: number | null) => period >= 4 && clockSecs === 0

/** The first guard that holds the frame, or null: the strategy may then be asked. */
export function frameSkip(f: Frame): SkipReason | null {
  if (f.gameStatus !== 'live') return 'not-live'
  if (f.now < f.tipoff) return 'before-tipoff'
  if (isHorn(f.period, f.clockSecs)) return 'horn'
  if (f.marketStatus !== 'open' || f.marketClosed) return 'market-not-open'
  if (f.now >= f.endTs - END_BUFFER_SECS) return 'end-buffer'
  if (f.homePrice === null || !Number.isFinite(f.homePrice)) return 'no-price'
  if (f.model === null) return 'no-model'
  if (f.modelAgeSecs === null || f.modelAgeSecs > MODEL_MAX_AGE_SECS) return 'stale-model'
  if (f.period >= 4 && (f.model <= SETTLED_MODEL || f.model >= 1 - SETTLED_MODEL)) {
    return 'settled-model'
  }
  if (f.lastOwnSwapAt !== null && f.now - f.lastOwnSwapAt < COOLDOWN_SECS) return 'cooldown'
  if (f.swapsLeft <= 0 || f.usdcLeft < MIN_SWAP_USDC) return 'caps-reached'
  return null
}
