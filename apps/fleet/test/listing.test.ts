// The listing check: docs/fleet-wallets.json names each fleet agent's wallet, and every wallet it
// names is a team wallet of docs/metrics-wallets.json (scripts/check-fleet-wallets.mjs).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FLEET_AGENTS, REFERENCE_AGENT_WALLET as SDK_REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import {
  checkFleetWallets,
  main as checkMain,
  REFERENCE_AGENT_WALLET,
} from '../../../scripts/check-fleet-wallets.mjs'
import { attestorOf, FLEET_FILE, fleetListing, WALLETS_FILE } from '../src/listing'

const tmp = () => mkdtempSync(join(tmpdir(), 'horagon-fleet-'))
const key = () => Keypair.generate().publicKey.toBase58()
const REPO_FLEET = JSON.parse(readFileSync(FLEET_FILE, 'utf8')) as {
  agents: Array<{ name: string; pubkey: string }>
}

function walletsFile(entries: unknown[]): string {
  const path = join(tmp(), 'metrics-wallets.json')
  writeFileSync(path, JSON.stringify({ version: 1, teamWallets: entries, excludedMarkets: [] }))
  return path
}

function fleetFile(agents: unknown[]): string {
  const path = join(tmp(), 'fleet-wallets.json')
  writeFileSync(path, JSON.stringify({ version: 1, agents }))
  return path
}

describe('listing', () => {
  const pk = key()
  const other = key()
  const files = (team: unknown[], agents: unknown[]) => ({
    wallets: walletsFile(team),
    fleet: fleetFile(agents),
  })

  it('named by the fleet file and a team wallet, of any role', () => {
    for (const role of ['team-burner', 'creator']) {
      const f = files(
        [{ pubkey: pk, role, addedAt: '2026-12-02' }],
        [{ name: 'fleet-steady', pubkey: pk }],
      )
      expect(fleetListing('fleet-steady', pk, f)).toEqual({ listed: true })
    }
  })

  it('a team wallet the fleet file does not name, or names as another agent, is not enough', () => {
    const team = [
      { pubkey: pk, role: 'team-burner' },
      { pubkey: other, role: 'team-burner' },
    ]
    expect(fleetListing('fleet-steady', pk, files(team, []))).toEqual({
      listed: false,
      reason: 'docs/fleet-wallets.json does not name fleet-steady',
    })
    const swapped = files(team, [
      { name: 'fleet-steady', pubkey: other },
      { name: 'fleet-fade', pubkey: pk },
    ])
    expect(fleetListing('fleet-steady', pk, swapped)).toEqual({
      listed: false,
      reason: `docs/fleet-wallets.json lists fleet-steady as ${other}`,
    })
  })

  it('a fleet file naming any pubkey that is not a team wallet lists nobody', () => {
    const f = files(
      [{ pubkey: pk, role: 'team-burner' }],
      [
        { name: 'fleet-steady', pubkey: pk },
        { name: 'fleet-fade', pubkey: other },
      ],
    )
    expect(fleetListing('fleet-steady', pk, f)).toEqual({
      listed: false,
      reason: `docs/fleet-wallets.json fails its check: agents[1].pubkey: ${other} is not a team wallet of docs/metrics-wallets.json`,
    })
  })

  it('an unreadable, broken or shapeless file fails closed', () => {
    const team = walletsFile([{ pubkey: pk, role: 'team-burner' }])
    const fleet = fleetFile([{ name: 'fleet-steady', pubkey: pk }])
    const missing = join(tmp(), 'missing.json')
    const broken = join(tmp(), 'broken.json')
    writeFileSync(broken, '{ not json')
    const shapeless = join(tmp(), 'shapeless.json')
    writeFileSync(shapeless, '{"wallets": []}')
    const listing = (wallets: string, fleetPath: string) =>
      fleetListing('fleet-steady', pk, { wallets, fleet: fleetPath })
    expect(listing(missing, fleet)).toEqual({
      listed: false,
      reason: 'cannot read docs/metrics-wallets.json (ENOENT)',
    })
    expect(listing(team, missing)).toEqual({
      listed: false,
      reason: 'cannot read docs/fleet-wallets.json (ENOENT)',
    })
    expect(listing(broken, fleet)).toEqual({
      listed: false,
      reason: 'docs/metrics-wallets.json is not valid JSON',
    })
    expect(listing(team, broken)).toEqual({
      listed: false,
      reason: 'docs/fleet-wallets.json is not valid JSON',
    })
    expect(listing(shapeless, fleet)).toMatchObject({ listed: false })
    expect(listing(team, shapeless)).toMatchObject({ listed: false })
  })

  it('reads the repo files by default, which list no fresh key', () => {
    expect(fleetListing('fleet-steady', pk)).toEqual({
      listed: false,
      reason: `docs/fleet-wallets.json lists fleet-steady as ${REPO_FLEET.agents[0]?.pubkey}`,
    })
  })

  it('the attestor: exactly one entry, or null', () => {
    expect(attestorOf(walletsFile([{ pubkey: pk, role: 'attestor' }]))).toBe(pk)
    expect(attestorOf(walletsFile([{ pubkey: pk, role: 'team-burner' }]))).toBeNull()
    expect(
      attestorOf(
        walletsFile([
          { pubkey: pk, role: 'attestor' },
          { pubkey: other, role: 'attestor' },
        ]),
      ),
    ).toBeNull()
    expect(attestorOf(join(tmp(), 'missing.json'))).toBeNull()
    // The repo's own file names one attestor.
    expect(attestorOf(WALLETS_FILE)).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
  })
})

describe('docs/fleet-wallets.json and its check', () => {
  it("the repo's file passes: every fleet agent, in order, each a team wallet", () => {
    const repoWallets = JSON.parse(readFileSync(WALLETS_FILE, 'utf8')) as {
      teamWallets: Array<{ pubkey: string }>
    }
    const checked = checkFleetWallets(REPO_FLEET, repoWallets)
    if (!checked.ok) throw new Error(checked.errors.join('; '))
    expect(checked.agents.map((a) => a.name)).toEqual(FLEET_AGENTS.map((a) => a.name))
    const team = new Set(repoWallets.teamWallets.map((w) => w.pubkey))
    for (const a of checked.agents) {
      expect(team.has(a.pubkey)).toBe(true)
      expect(fleetListing(a.name, a.pubkey)).toEqual({ listed: true })
    }
  })

  it('names every fault', () => {
    const pk1 = key()
    const pk2 = key()
    const team = { teamWallets: [{ pubkey: pk1 }] }
    expect(checkFleetWallets({ version: 1, agents: [] }, team)).toEqual({
      ok: true,
      agents: [],
      teamWallets: 1,
    })
    expect(
      checkFleetWallets(
        {
          version: 2,
          extra: true,
          agents: [
            { name: 'fleet-steady', pubkey: pk1, note: 'x' },
            { name: 'fleet-steady', pubkey: pk2 },
            { name: 'Bad Name', pubkey: 'not-a-key' },
            { name: 'fleet-fade', pubkey: pk1 },
            'nope',
          ],
        },
        team,
      ),
    ).toEqual({
      ok: false,
      errors: [
        'root: unknown field "extra"',
        'version: must be 1',
        'agents[0]: unknown field "note"',
        'agents[1].name: listed twice',
        `agents[1].pubkey: ${pk2} is not a team wallet of docs/metrics-wallets.json`,
        'agents[2].name: not an agent name',
        'agents[2].pubkey: not a base58 pubkey',
        'agents[3].pubkey: listed twice',
        'agents[4]: must be an object',
      ],
    })
    expect(checkFleetWallets([], team)).toEqual({
      ok: false,
      errors: ['the fleet file is not a JSON object'],
    })
    expect(checkFleetWallets({ version: 1, agents: [] }, {})).toEqual({
      ok: false,
      errors: ['the wallets file has no teamWallets list'],
    })
  })

  it('refuses the reference agent wallet as a fleet wallet, team-burner though it is', () => {
    expect(REFERENCE_AGENT_WALLET).toBe(SDK_REFERENCE_AGENT_WALLET)
    const pk = key()
    const team = {
      teamWallets: [
        { pubkey: REFERENCE_AGENT_WALLET, role: 'team-burner' },
        { pubkey: pk, role: 'team-burner' },
      ],
    }
    expect(
      checkFleetWallets(
        {
          version: 1,
          agents: [
            { name: 'fleet-steady', pubkey: pk },
            { name: 'fleet-fade', pubkey: REFERENCE_AGENT_WALLET },
          ],
        },
        team,
      ),
    ).toEqual({
      ok: false,
      errors: [
        `agents[1].pubkey: ${REFERENCE_AGENT_WALLET} is the reference agent wallet, not a fleet wallet`,
      ],
    })
    // The repo's wallets file lists it as team-burner; the fleet listing still names nobody then.
    const f = {
      wallets: WALLETS_FILE,
      fleet: fleetFile([{ name: 'fleet-steady', pubkey: REFERENCE_AGENT_WALLET }]),
    }
    expect(fleetListing('fleet-steady', REFERENCE_AGENT_WALLET, f)).toEqual({
      listed: false,
      reason: `docs/fleet-wallets.json fails its check: agents[0].pubkey: ${REFERENCE_AGENT_WALLET} is the reference agent wallet, not a fleet wallet`,
    })
  })

  it('the CLI: 0 when the files pass, 1 with each fault, 2 when a file cannot be read', () => {
    const out: string[] = []
    const err: string[] = []
    const io = { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) }
    expect(checkMain([], io)).toBe(0)
    expect(out.join('')).toMatch(/^fleet wallets ok: 5 agents, each one of the \d+ team wallets\n$/)
    out.length = 0
    const lacking = walletsFile([{ pubkey: key(), role: 'team-burner', addedAt: '2026-12-02' }])
    expect(checkMain(['--wallets', lacking], io)).toBe(1)
    expect(out.join('').trim().split('\n')).toHaveLength(5)
    expect(checkMain(['--fleet', join(tmp(), 'missing.json')], io)).toBe(2)
    expect(err.join('')).toMatch(/cannot read .*missing\.json as JSON \(ENOENT\)/)
    expect(checkMain(['--nope'], io)).toBe(2)
  })
})
