// The fleet's smaller parts: the listing check, the env, funding, the read cache, fan courtesy
// reads and keygen.
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadKey } from '@horagon/agent-kit'
import {
  FLEET_AGENTS,
  type GameSwaps,
  LP_POSITION_DISCRIMINATOR,
  LP_POSITION_LEN,
  lpPositionAddress,
} from '@horagon/sdk'
import { type AccountInfo, Keypair, LAMPORTS_PER_SOL, type PublicKey } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { cachedApi } from '../src/api-cache'
import { FleetConfigError, loadConfig } from '../src/config'
import { attestorReserve, FAN_SWAPS_LIMIT, FanWatch } from '../src/fans'
import { FUNDING, Funding } from '../src/funding'
import { fleetKeygen } from '../src/keygen'
import { attestorOf, teamAgentListing, WALLETS_FILE } from '../src/listing'
import { FakeApi, FakeConnection } from './helpers'

const tmp = () => mkdtempSync(join(tmpdir(), 'horagon-fleet-'))

function walletsFile(entries: unknown[]): string {
  const path = join(tmp(), 'metrics-wallets.json')
  writeFileSync(
    path,
    JSON.stringify({ schema: 'horagon.metrics-wallets.v1', teamWallets: entries }),
  )
  return path
}

describe('listing', () => {
  const pk = Keypair.generate().publicKey.toBase58()

  it('listed as team-agent', () => {
    const path = walletsFile([{ pubkey: pk, role: 'team-agent', addedAt: '2026-12-02T00:00:00Z' }])
    expect(teamAgentListing(pk, path)).toEqual({ listed: true })
  })

  it('listed with another role is not enough', () => {
    const path = walletsFile([{ pubkey: pk, role: 'team-burner' }, { pubkey: pk }])
    expect(teamAgentListing(pk, path)).toEqual({
      listed: false,
      reason: 'listed with role team-burner, not team-agent',
    })
    expect(teamAgentListing(pk, walletsFile([{ pubkey: pk }]))).toEqual({
      listed: false,
      reason: 'listed without a role, not team-agent',
    })
  })

  it('not listed', () => {
    const other = Keypair.generate().publicKey.toBase58()
    expect(teamAgentListing(pk, walletsFile([{ pubkey: other, role: 'team-agent' }]))).toEqual({
      listed: false,
      reason: 'not in teamWallets',
    })
  })

  it('the attestor: exactly one entry, or null', () => {
    const other = Keypair.generate().publicKey.toBase58()
    expect(attestorOf(walletsFile([{ pubkey: pk, role: 'attestor' }]))).toBe(pk)
    expect(attestorOf(walletsFile([{ pubkey: pk, role: 'team-agent' }]))).toBeNull()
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

  it('an unreadable, broken or shapeless file fails closed', () => {
    expect(teamAgentListing(pk, join(tmp(), 'missing.json'))).toMatchObject({ listed: false })
    const broken = join(tmp(), 'broken.json')
    writeFileSync(broken, '{ not json')
    expect(teamAgentListing(pk, broken)).toEqual({
      listed: false,
      reason: 'docs/metrics-wallets.json is not valid JSON',
    })
    const shapeless = join(tmp(), 'shapeless.json')
    writeFileSync(shapeless, '{"wallets": []}')
    expect(teamAgentListing(pk, shapeless)).toMatchObject({ listed: false })
  })

  it('reads the repo file by default, which lists no fresh key', () => {
    expect(JSON.parse(readFileSync(WALLETS_FILE, 'utf8')).teamWallets.length).toBeGreaterThan(0)
    expect(teamAgentListing(pk)).toEqual({ listed: false, reason: 'not in teamWallets' })
  })
})

describe('config', () => {
  it('is off, dry run, all five agents and a 180 s gap by default', () => {
    const c = loadConfig({}, '/home/h')
    expect(c).toMatchObject({
      enabled: false,
      live: false,
      home: join('/home/h', '.horagon-fleet'),
      rpcUrl: 'https://api.devnet.solana.com',
      apiUrl: 'https://www.horagon.xyz/api/v1',
      marketGapSecs: 180,
      verbose: false,
    })
    expect(c.agents).toEqual(FLEET_AGENTS.map((a) => a.name))
  })

  it('reads every variable', () => {
    const c = loadConfig(
      {
        FLEET_ENABLED: '1',
        FLEET_LIVE: '1',
        FLEET_HOME: '~/fleet',
        FLEET_RPC_URL: 'https://rpc.example',
        FLEET_API_URL: 'https://api.example/api/v1',
        FLEET_AGENTS: 'fleet-closer, fleet-steady',
        FLEET_MARKET_GAP_SECS: '240',
        FLEET_VERBOSE: '1',
      },
      '/home/h',
    )
    expect(c).toMatchObject({
      enabled: true,
      live: true,
      home: join('/home/h', 'fleet'),
      rpcUrl: 'https://rpc.example',
      marketGapSecs: 240,
      verbose: true,
    })
    // FLEET_AGENTS order, whatever the list's order.
    expect(c.agents).toEqual(['fleet-steady', 'fleet-closer'])
  })

  it('refuses what it cannot read', () => {
    expect(() => loadConfig({ FLEET_LIVE: 'yes' })).toThrow(FleetConfigError)
    expect(() => loadConfig({ FLEET_AGENTS: 'fleet-steady,my-bot' })).toThrow(/my-bot/)
    expect(() => loadConfig({ FLEET_MARKET_GAP_SECS: '90' })).toThrow(/180/)
    expect(() => loadConfig({ FLEET_HOME: 'relative/path' })).toThrow(/absolute/)
  })
})

describe('funding', () => {
  const agents = FLEET_AGENTS.map((a) => ({ name: a.name, pubkey: Keypair.generate().publicKey }))

  function setup() {
    const api = new FakeApi()
    const connection = new FakeConnection()
    const lines: string[] = []
    let now = 1_000_000
    const f = new Funding({ connection, api, agents, now: () => now, log: (l) => lines.push(l) })
    return {
      f,
      api,
      connection,
      lines,
      at: (t: number) => {
        now = t
      },
    }
  }

  it('asks the airdrop for 1 SOL under 0.1 SOL, and logs a refusal without failing', async () => {
    const s = setup()
    s.connection.lamports = 0.05 * LAMPORTS_PER_SOL
    await s.f.sol()
    expect(s.connection.airdrops).toHaveLength(5)
    s.connection.airdropFails = true
    await s.f.sol()
    expect(s.lines.filter((l) => l.includes('the devnet airdrop refused'))).toHaveLength(5)
    expect(s.lines.at(-1)).toMatch(/docs\/runbook\.md, "Fleet"/)
    const rich = setup()
    await rich.f.sol()
    expect(rich.connection.airdrops).toHaveLength(0)
  })

  it('tops up under 400 mUSDC: at most 2 faucet calls an hour for the fleet', async () => {
    const s = setup()
    s.api.balance = '100'
    await s.f.usdc()
    expect(s.api.reads.faucet).toBe(FUNDING.fleetFaucetPerHour)
    expect(s.lines.filter((l) => l.includes('used up'))).toHaveLength(3)
    // An hour on, two more agents.
    s.at(1_000_000 + 3_600)
    await s.f.usdc()
    expect(s.api.reads.faucet).toBe(4)
  })

  it('at most once per 65 minutes per agent, a refused call included', async () => {
    const s = setup()
    s.api.balance = '100'
    s.api.faucetFails = true
    await s.f.usdc()
    expect(s.lines.filter((l) => l.includes('the faucet refused'))).toHaveLength(2)
    s.at(1_000_000 + 3_600)
    await s.f.usdc()
    // The two that called first wait 65 min; the next two call.
    expect(s.api.reads.faucet).toBe(4)
    s.at(1_000_000 + 65 * 60 + 3_600)
    await s.f.usdc()
    expect(s.api.reads.faucet).toBe(6)
  })

  it('no top-up at or over 400 mUSDC, or with no balance read', async () => {
    const s = setup()
    s.api.balance = '400'
    await s.f.usdc()
    s.api.balance = null
    await s.f.usdc()
    expect(s.api.reads.faucet).toBe(0)
  })

  it('maybe: SOL at start and hourly, mUSDC at start and every 10 minutes', async () => {
    const s = setup()
    await s.f.maybe()
    expect(s.api.reads.portfolio).toBe(5)
    await s.f.maybe()
    expect(s.api.reads.portfolio).toBe(5)
    s.at(1_000_000 + 600)
    await s.f.maybe()
    expect(s.api.reads.portfolio).toBe(10)
  })
})

describe('the read cache', () => {
  it('shares one read of games, history and swaps for 10 s; never caches a failure', async () => {
    const api = new FakeApi()
    let ms = 0
    const c = cachedApi(api, () => ms)
    await c.games.list({ status: 'live' })
    await c.games.list({ status: 'live' })
    await c.games.history('nba-1')
    await c.games.history('nba-1')
    await c.games.swaps('nba-1', { limit: 20 })
    expect(api.reads).toMatchObject({ list: 1, history: 1, swaps: 1 })
    ms = 10_000
    await c.games.list({ status: 'live' })
    expect(api.reads.list).toBe(2)
    expect(c.cacheSize()).toBe(1)
    api.swapsFail = true
    await expect(c.games.swaps('nba-1', { limit: 20 })).rejects.toThrow()
    await Promise.resolve()
    api.swapsFail = false
    await c.games.swaps('nba-1', { limit: 20 })
    expect(api.reads.swaps).toBe(3)
    // Writes and wallet reads pass through.
    await c.portfolio('w')
    await c.portfolio('w')
    expect(api.reads.portfolio).toBe(2)
    await c.faucet('w')
    await c.claims.build({ wallet: 'w', sponsored: false })
    await c.practice()
    // A game's detail passes through too (the Clutch Window gate reads it fresh).
    await c.games.get('nba-1')
    await c.games.get('nba-1')
    expect(api.reads.get).toBe(2)
  })
})

describe('fan courtesy reads', () => {
  type Who = GameSwaps['swaps'][number]['by']['kind']
  const swap = (ts: number, who: Who = 'fan', market = 'm1') => ({
    sig: '1'.repeat(64),
    ixIndex: 0,
    ts,
    market,
    kind: 'winner' as const,
    direction: 'usdcToYes' as const,
    usdc: '10',
    by: { kind: who, wallet: 'w', name: null },
  })

  it("the newest fan swap on the market; team, agents and bots don't count", async () => {
    const api = new FakeApi()
    api.swaps_ = [
      swap(100),
      swap(300, 'team'),
      swap(250, 'outside-agent'),
      swap(260, 'reference-agent'),
      swap(270, 'bot'),
      swap(200),
      swap(400, 'fan', 'm2'),
    ]
    const w = new FanWatch(api)
    expect(await w.lastFanSwapAt('nba-1', 'm1', 500)).toBe(200)
    expect(await w.lastFanSwapAt('nba-1', 'm3', 500)).toBeNull()
    // horagon:bot's newest swap there, and the way it pushed the price (usdcToYes: home).
    expect(await w.lastBotSwap('nba-1', 'm1', 500)).toEqual({ ts: 260, side: 'home' })
    expect(await w.lastBotSwap('nba-1', 'm3', 500)).toBeNull()
    expect(await w.clutchActive('nba-1', 'm1')).toBe(false)
    api.clutch_ = 'active'
    expect(await w.clutchActive('nba-1', 'm1')).toBe(true)
    api.clutch_ = 'withdrawn'
    expect(await w.clutchActive('nba-1', 'm1')).toBe(false)
  })

  it('a full page wholly inside the courtesy window holds: an older swap may be cut off', async () => {
    const api = new FakeApi()
    const now = 10_000
    // horagon:bot 100 s ago, then a page's worth of outside swaps after it.
    const busy = Array.from({ length: FAN_SWAPS_LIMIT }, (_, i) => swap(now - 99 + (i % 90), 'bot'))
    api.swaps_ = busy
    const w = new FanWatch(api)
    await expect(w.lastBotSwap('nba-1', 'm1', now)).rejects.toThrow(/may be cut off/)
    await expect(w.lastFanSwapAt('nba-1', 'm1', now)).rejects.toThrow(/may be cut off/)
    // A full page that reaches back past the widest window (150 s) is complete enough.
    api.swaps_ = [...busy.slice(1), swap(now - 150, 'reference-agent')]
    expect(await w.lastBotSwap('nba-1', 'm1', now)).toEqual({ ts: now - 150, side: 'home' })
    // A page that is not full is the whole game.
    api.swaps_ = busy.slice(1)
    expect(await w.lastFanSwapAt('nba-1', 'm1', now)).toBeNull()
  })

  it("gate 4c reads the attestor's LpPosition on the chain, before the API row turns active", async () => {
    const attestor = Keypair.generate().publicKey
    const market = Keypair.generate().publicKey
    let shares: bigint | null = null
    let fails = false
    const asked: Array<{ keys: string[]; commitment: unknown }> = []
    const connection = {
      getMultipleAccountsInfo: async (keys: PublicKey[], config?: unknown) => {
        asked.push({ keys: keys.map((k) => k.toBase58()), commitment: config })
        if (fails) throw new Error('429 Too Many Requests')
        if (shares === null) return [null]
        const data = Buffer.alloc(LP_POSITION_LEN)
        Buffer.from(LP_POSITION_DISCRIMINATOR).copy(data, 0)
        attestor.toBuffer().copy(data, 8)
        market.toBuffer().copy(data, 40)
        data.writeBigUInt64LE(shares, 72)
        return [{ data } as unknown as AccountInfo<Buffer>]
      },
    }
    const api = new FakeApi()
    // The API row is still `pending` (shown as no clutch) while the deposit lands.
    api.clutch_ = null
    const w = new FanWatch(api, attestorReserve(connection, attestor))
    expect(await w.clutchActive('nba-1', market.toBase58())).toBe(false)
    expect(asked[0]).toEqual({
      keys: [lpPositionAddress(market, attestor).toBase58()],
      commitment: { commitment: 'confirmed' },
    })
    shares = 5n
    expect(await w.clutchActive('nba-1', market.toBase58())).toBe(true)
    shares = 0n
    expect(await w.clutchActive('nba-1', market.toBase58())).toBe(false)
    // The API's `active` still holds on its own, and a failed chain read throws (the gate holds).
    api.clutch_ = 'active'
    expect(await w.clutchActive('nba-1', market.toBase58())).toBe(true)
    fails = true
    await expect(w.clutchActive('nba-1', market.toBase58())).rejects.toThrow(/429/)
  })
})

describe('keygen', () => {
  it('one key per fleet agent, mode 0600 where the system has modes; never overwritten', () => {
    const home = tmp()
    const first = fleetKeygen(home)
    expect(first.map((l) => l.split(' ')[0])).toEqual(FLEET_AGENTS.map((a) => a.name))
    for (const l of first) expect(l).toMatch(/^fleet-[a-z]+ [1-9A-HJ-NP-Za-km-z]{32,44}$/)
    const again = fleetKeygen(home)
    expect(again).toEqual(first)
    const key = loadKey('fleet-steady', home)
    expect(first[0]).toBe(`fleet-steady ${key?.publicKey.toBase58()}`)
    if (process.platform !== 'win32') {
      expect(statSync(join(home, 'keys', 'fleet-steady.json')).mode & 0o777).toBe(0o600)
    }
  })
})
