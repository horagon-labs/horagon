// What every tool is handed: the API client, the RPC, a fetch for evidence bodies, the clock and
// the keypair reader. `createDeps` wires the real ones; tests pass recorded or mocked ones.
import { readFile } from 'node:fs/promises'
import { HoragonError } from '@horagon/sdk'
import { Connection, Keypair } from '@solana/web3.js'
import { HoragonApi } from './api'
import type { Rpc } from './chain'
import type { Config } from './config'

export interface Deps {
  config: Config
  api: HoragonApi
  rpc: Rpc
  /** For evidence bodies, which live at the URI written on chain. */
  fetch: typeof fetch
  /** Unix seconds. */
  now: () => number
  readKeypair: (path: string) => Promise<Keypair>
  /** How chain.ts paces transaction reads (tests: no pause); default: the public devnet's limits. */
  chainPace?: { paceMs: number; waitsMs: readonly number[] }
}

/**
 * A Solana CLI keypair file (a JSON array of 64 bytes). The secret stays in memory: no message
 * here, or anywhere it is used, ever includes the file's content.
 */
export async function readKeypairFile(path: string): Promise<Keypair> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    throw new HoragonError('INVALID_INPUT', 'Cannot read the keypair file at keypairPath')
  }
  let bytes: unknown
  try {
    bytes = JSON.parse(raw)
  } catch {
    throw new HoragonError('INVALID_INPUT', 'The keypair file is not a JSON array of 64 bytes')
  }
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
  ) {
    throw new HoragonError('INVALID_INPUT', 'The keypair file is not a JSON array of 64 bytes')
  }
  try {
    return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]))
  } catch {
    throw new HoragonError('INVALID_INPUT', 'The keypair file does not hold a valid keypair')
  }
}

export function createDeps(
  config: Config,
  opts: { fetch?: typeof fetch; now?: () => number } = {},
): Deps {
  const f = opts.fetch ?? globalThis.fetch.bind(globalThis)
  return {
    config,
    api: new HoragonApi(config.apiUrl, f),
    rpc: new Connection(config.rpcUrl, {
      commitment: 'confirmed',
      fetch: f,
      // chain.ts paces its reads and waits out a 429 itself.
      disableRetryOnRateLimit: true,
    }),
    fetch: f,
    now: opts.now ?? (() => Math.floor(Date.now() / 1000)),
    readKeypair: readKeypairFile,
  }
}
