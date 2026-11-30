// Where the server reads from, and whether it may ever send. Everything comes from the
// environment the MCP client starts the server with; nothing is read from a file.

export const DEFAULT_API_URL = 'https://www.horagon.xyz/api/v1'
export const DEFAULT_RPC_URL = 'https://api.devnet.solana.com'

export interface Config {
  /** The Horagon API v1 base, e.g. https://www.horagon.xyz/api/v1. */
  apiUrl: string
  /** A Solana devnet (or localnet) RPC. Never mainnet. */
  rpcUrl: string
  /** HORAGON_ALLOW_SEND=1: only then does the server register `send_call`. */
  allowSend: boolean
  /** HORAGON_KEYPAIR_PATH: the default keypair file of `prepare_call` and `send_call`. */
  keypairPath: string | undefined
}

/** An RPC URL that names mainnet. The genesis hash check catches a mainnet RPC behind any URL. */
export function isMainnetUrl(url: string): boolean {
  return /mainnet/i.test(url)
}

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const apiUrl = (env.HORAGON_API_URL?.trim() || DEFAULT_API_URL).replace(/\/+$/, '')
  const rpcUrl = env.HORAGON_RPC_URL?.trim() || DEFAULT_RPC_URL
  if (isMainnetUrl(rpcUrl)) {
    throw new ConfigError(
      'HORAGON_RPC_URL names mainnet. Horagon is play money on Solana devnet: use a devnet RPC.',
    )
  }
  for (const [name, url] of [
    ['HORAGON_API_URL', apiUrl],
    ['HORAGON_RPC_URL', rpcUrl],
  ] as const) {
    if (!/^https?:\/\//.test(url)) throw new ConfigError(`${name} must be an http(s) URL`)
  }
  const keypairPath = env.HORAGON_KEYPAIR_PATH?.trim()
  return {
    apiUrl,
    rpcUrl,
    allowSend: env.HORAGON_ALLOW_SEND === '1',
    keypairPath: keypairPath ? keypairPath : undefined,
  }
}
