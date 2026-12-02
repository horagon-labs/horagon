// `pnpm --filter @horagon/fleet keygen` (run on the VPS only): one key per fleet agent under
// FLEET_HOME/keys, made with the kit's keygen (mode 0600). A key already there is never
// overwritten: it is read and its public key printed again. Prints "<name> <pubkey>" lines only;
// the secret keys never leave the files.
import { pathToFileURL } from 'node:url'
import { keygen, loadKey } from '@horagon/agent-kit'
import { FLEET_AGENTS } from '@horagon/sdk'
import { loadConfig } from './config'

/** "<name> <pubkey>" for each fleet agent, making the keys that are missing. */
export function fleetKeygen(home: string): string[] {
  return FLEET_AGENTS.map(({ name }) => {
    const existing = loadKey(name, home)
    const pubkey = existing ? existing.publicKey.toBase58() : keygen(name, home).pubkey
    return `${name} ${pubkey}`
  })
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  try {
    for (const line of fleetKeygen(loadConfig(process.env).home)) console.log(line)
  } catch (err) {
    console.error(`keygen refused: ${(err as Error).message}`)
    process.exit(1)
  }
}
