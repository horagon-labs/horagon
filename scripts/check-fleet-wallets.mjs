#!/usr/bin/env node
// Checks docs/fleet-wallets.json, the file that names which team wallet is which fleet agent
// (docs/fleet-and-proof.md). The rule: every fleet pubkey is also a `teamWallets` pubkey of
// docs/metrics-wallets.json (any pre-registered role), so the official count
// (scripts/count-fans.mjs) treats every fleet swap as team, never as a fan; and none is the
// reference agent's wallet (horagon:bot), a team-burner entry too but no fleet agent. The fleet runs
// the same check before it starts, and ops/push-fleet-listing.sh before it ships the two files.
// Read-only, node built-ins only, Node 22 or later.
//
//   node scripts/check-fleet-wallets.mjs [--fleet <path>] [--wallets <path>]
//
// Exit 0 and one `fleet wallets ok` line when the files pass; 1 and one line per fault when they
// do not; 2 when a file cannot be read or the arguments are wrong.

import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const BASE58_PUBKEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const AGENT_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
/**
 * The reference agent's wallet (horagon:bot): REFERENCE_AGENT_WALLET of packages/sdk/src/agent.ts,
 * copied here so the script needs node built-ins only (a test keeps the two equal).
 */
export const REFERENCE_AGENT_WALLET = '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z'

/**
 * Checks a parsed fleet file against a parsed wallets file. Returns the fleet's agents, in file
 * order, or every fault found.
 */
export function checkFleetWallets(fleet, wallets) {
  const errors = []
  if (!isRecord(fleet)) return { ok: false, errors: ['the fleet file is not a JSON object'] }
  for (const key of Object.keys(fleet)) {
    if (key !== 'version' && key !== 'agents') errors.push(`root: unknown field "${key}"`)
  }
  if (fleet.version !== 1) errors.push('version: must be 1')
  if (!Array.isArray(fleet.agents)) errors.push('agents: must be an array')
  const team = new Set()
  if (isRecord(wallets) && Array.isArray(wallets.teamWallets)) {
    for (const w of wallets.teamWallets) if (isRecord(w)) team.add(w.pubkey)
  } else {
    errors.push('the wallets file has no teamWallets list')
  }
  const agents = []
  const names = new Set()
  const pubkeys = new Set()
  for (const [i, entry] of (Array.isArray(fleet.agents) ? fleet.agents : []).entries()) {
    const path = `agents[${i}]`
    if (!isRecord(entry)) {
      errors.push(`${path}: must be an object`)
      continue
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'name' && key !== 'pubkey') errors.push(`${path}: unknown field "${key}"`)
    }
    const { name, pubkey } = entry
    let good = true
    if (typeof name !== 'string' || !AGENT_NAME.test(name)) {
      errors.push(`${path}.name: not an agent name`)
      good = false
    } else if (names.has(name)) {
      errors.push(`${path}.name: listed twice`)
      good = false
    } else names.add(name)
    if (typeof pubkey !== 'string' || !BASE58_PUBKEY.test(pubkey)) {
      errors.push(`${path}.pubkey: not a base58 pubkey`)
      good = false
    } else if (pubkeys.has(pubkey)) {
      errors.push(`${path}.pubkey: listed twice`)
      good = false
    } else {
      pubkeys.add(pubkey)
      if (pubkey === REFERENCE_AGENT_WALLET) {
        errors.push(`${path}.pubkey: ${pubkey} is the reference agent wallet, not a fleet wallet`)
        good = false
      } else if (!team.has(pubkey)) {
        errors.push(`${path}.pubkey: ${pubkey} is not a team wallet of docs/metrics-wallets.json`)
        good = false
      }
    }
    if (good) agents.push({ name, pubkey })
  }
  return errors.length === 0 ? { ok: true, agents, teamWallets: team.size } : { ok: false, errors }
}

const DEFAULT_FLEET = fileURLToPath(new URL('../docs/fleet-wallets.json', import.meta.url))
const DEFAULT_WALLETS = fileURLToPath(new URL('../docs/metrics-wallets.json', import.meta.url))
const USAGE = 'usage: node scripts/check-fleet-wallets.mjs [--fleet <path>] [--wallets <path>]'

export function main(argv, io = {}) {
  const stdout = io.stdout ?? ((text) => process.stdout.write(text))
  const stderr = io.stderr ?? ((text) => process.stderr.write(text))
  const readFile = io.readFile ?? ((path) => readFileSync(path, 'utf8'))
  let values
  try {
    ;({ values } = parseArgs({
      args: argv,
      options: { fleet: { type: 'string' }, wallets: { type: 'string' } },
      strict: true,
    }))
  } catch (error) {
    stderr(`check-fleet-wallets: ${error.message}\n${USAGE}\n`)
    return 2
  }
  const read = (path) => {
    try {
      return { json: JSON.parse(readFile(path)) }
    } catch (error) {
      return { error: `cannot read ${path} as JSON (${error.code ?? error.message})` }
    }
  }
  const fleet = read(values.fleet ?? DEFAULT_FLEET)
  const wallets = read(values.wallets ?? DEFAULT_WALLETS)
  const unread = [fleet.error, wallets.error].filter((e) => e !== undefined)
  if (unread.length > 0) {
    stderr(unread.map((e) => `check-fleet-wallets: ${e}\n`).join(''))
    return 2
  }
  const checked = checkFleetWallets(fleet.json, wallets.json)
  if (!checked.ok) {
    stdout(checked.errors.map((e) => `${e}\n`).join(''))
    return 1
  }
  stdout(
    `fleet wallets ok: ${checked.agents.length} agents, each one of the ${checked.teamWallets} team wallets\n`,
  )
  return 0
}

function isProgram() {
  let invoked
  try {
    invoked = realpathSync(process.argv[1] ?? '')
  } catch {
    return false
  }
  const self = fileURLToPath(import.meta.url)
  return process.platform === 'win32'
    ? invoked.toLowerCase() === self.toLowerCase()
    : invoked === self
}

if (isProgram()) process.exitCode = main(process.argv.slice(2))
