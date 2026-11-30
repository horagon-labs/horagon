// The agent's own throwaway key, one per name, in the solana-keygen JSON format under
// ~/.horagon-agent/keys. The secret key is written once (mode 0600) and never printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Keypair } from '@solana/web3.js'
import { agentHome } from './ledger'

export const keyPath = (name: string, home = agentHome()) => join(home, 'keys', `${name}.json`)

export class KeyError extends Error {
  override name = 'KeyError'
}

/** A fresh key for `name`; refuses to overwrite one. Returns the path and the public key only. */
export function keygen(name: string, home = agentHome()): { path: string; pubkey: string } {
  const path = keyPath(name, home)
  if (existsSync(path)) {
    throw new KeyError(`A key for ${name} already exists at ${path}; it is never overwritten.`)
  }
  mkdirSync(join(home, 'keys'), { recursive: true, mode: 0o700 })
  const kp = Keypair.generate()
  // 'wx': fails if the file appeared in between.
  writeFileSync(path, `${JSON.stringify(Array.from(kp.secretKey))}\n`, { mode: 0o600, flag: 'wx' })
  chmodSync(path, 0o600)
  return { path, pubkey: kp.publicKey.toBase58() }
}

/** The key of `name`, or null when there is none. */
export function loadKey(name: string, home = agentHome()): Keypair | null {
  const path = keyPath(name, home)
  if (!existsSync(path)) return null
  let bytes: unknown
  try {
    bytes = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new KeyError(`The key file ${path} is not a keypair JSON.`)
  }
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
  ) {
    throw new KeyError(`The key file ${path} is not a keypair JSON.`)
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]))
}
