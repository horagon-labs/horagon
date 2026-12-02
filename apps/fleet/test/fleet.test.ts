import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Ledger, memoryLedger } from '@horagon/agent-kit'
import { BOT_MEMO, FLEET_AGENTS, HoragonError, MEMO_PROGRAM_ID } from '@horagon/sdk'
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import { afterEach, describe, expect, it } from 'vitest'
import { cachedApi } from '../src/api-cache'
import { type FleetConfig, loadConfig } from '../src/config'
import {
  Fleet,
  isRoutine,
  LISTING_EVERY_SECS,
  LISTING_RETRY_SECS,
  type Prepared,
  type PublicFleetList,
  prepare,
  publicListing,
} from '../src/fleet'
import { fleetKeygen } from '../src/keygen'
import type { ListingFiles } from '../src/listing'
import { MEMORY_SECS } from '../src/strategies/memory'
import { FakeApi, FakeConnection, liveGame, marketDataEnding, NOW } from './helpers'

const NAMES = FLEET_AGENTS.map((a) => a.name)
const tmp = () => mkdtempSync(join(tmpdir(), 'horagon-fleet-'))

/**
 * A fleet home with five keys; a wallets file that lists `team` of them as team wallets of `role`
 * (and, unless `attestor` is false, one attestor); and a fleet file that names `named` of them.
 */
function home({
  team = NAMES,
  named = NAMES,
  role = 'team-burner',
  attestor = true,
}: {
  team?: string[]
  named?: string[]
  role?: string
  attestor?: boolean
} = {}) {
  const dir = tmp()
  const pubkeys = new Map(fleetKeygen(dir).map((l) => l.split(' ') as [string, string]))
  const files: ListingFiles = {
    wallets: join(dir, 'metrics-wallets.json'),
    fleet: join(dir, 'fleet-wallets.json'),
  }
  writeFileSync(
    files.wallets,
    JSON.stringify({
      version: 1,
      teamWallets: [
        ...(attestor
          ? [
              {
                pubkey: Keypair.generate().publicKey.toBase58(),
                role: 'attestor',
                addedAt: '2026-12-02',
              },
            ]
          : []),
        ...team.map((n) => ({ pubkey: pubkeys.get(n), role, addedAt: '2026-12-02' })),
      ],
      excludedMarkets: [],
    }),
  )
  writeFileSync(
    files.fleet,
    JSON.stringify({
      version: 1,
      agents: named.map((name) => ({ name, pubkey: pubkeys.get(name) })),
    }),
  )
  return { dir, files, pubkeys }
}

const config = (dir: string, over: Partial<FleetConfig> = {}): FleetConfig => ({
  ...loadConfig({ FLEET_ENABLED: '1', FLEET_HOME: dir }),
  ...over,
})

const releases: Array<() => void> = []
afterEach(() => {
  for (const r of releases.splice(0)) r()
})

async function prepared(
  cfg: FleetConfig,
  files: ListingFiles,
  publicList?: PublicFleetList,
): Promise<Prepared> {
  const r = await prepare(cfg, new FakeConnection(), files, publicList)
  if (!r.ok) throw new Error(r.reason)
  releases.push(r.prepared.release)
  return r.prepared
}

describe('start checks', () => {
  it('passes with five listed keys: keys, dry-run ledgers and locks', async () => {
    const h = home()
    const p = await prepared(config(h.dir), h.files)
    expect([...p.keys.keys()]).toEqual(NAMES)
    expect([...p.ledgers.keys()]).toEqual(NAMES)
    // A second process for the same names is refused: the kit's lock is held.
    const again = await prepare(config(h.dir), new FakeConnection(), h.files)
    expect(again).toMatchObject({ ok: false })
  })

  it('refuses an agent the fleet file does not name, dry run included, and names it', async () => {
    const h = home({ named: NAMES.slice(0, 4) })
    const r = await prepare(config(h.dir), new FakeConnection(), h.files)
    expect(r).toEqual({
      ok: false,
      reason: `fleet-anchor ${h.pubkeys.get('fleet-anchor')} is not a listed fleet wallet (docs/fleet-wallets.json does not name fleet-anchor)`,
    })
  })

  it('refuses every agent while a fleet pubkey is not a team wallet, and names that pubkey', async () => {
    const h = home({ team: NAMES.slice(0, 4) })
    const r = await prepare(config(h.dir), new FakeConnection(), h.files)
    expect(r).toEqual({
      ok: false,
      reason: `fleet-steady ${h.pubkeys.get('fleet-steady')} is not a listed fleet wallet (docs/fleet-wallets.json fails its check: agents[4].pubkey: ${h.pubkeys.get('fleet-anchor')} is not a team wallet of docs/metrics-wallets.json)`,
    })
  })

  it('takes any team role: the official count classes team wallets by pubkey', async () => {
    const h = home({ role: 'creator' })
    const p = await prepared(config(h.dir), h.files)
    expect([...p.keys.keys()]).toEqual(NAMES)
  })

  it('refuses a missing key, a mainnet URL and a non-devnet RPC', async () => {
    const h = home()
    const empty = tmp()
    expect(await prepare(config(empty), new FakeConnection(), h.files)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^fleet-steady: no key under/),
    })
    expect(
      await prepare(
        config(h.dir, { rpcUrl: 'https://api.mainnet-beta.solana.com' }),
        new FakeConnection(),
        h.files,
      ),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/RPC check failed/) })
    const other = new FakeConnection()
    other.genesis = '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY'
    expect(await prepare(config(h.dir), other, h.files)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/RPC check failed/),
      retry: false,
    })
  })

  it('refuses a wallets file without one attestor: gate 4c reads its LpPosition', async () => {
    const h = home({ attestor: false })
    expect(await prepare(config(h.dir), new FakeConnection(), h.files)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/no single valid attestor entry/),
    })
  })

  it('asks for a retry (exit 75) when the RPC read itself fails', async () => {
    const h = home()
    const down = new FakeConnection()
    down.getGenesisHash = async () => {
      throw new Error('429 Too Many Requests')
    }
    expect(await prepare(config(h.dir), down, h.files)).toEqual({
      ok: false,
      reason: 'the RPC check failed: 429 Too Many Requests',
      retry: true,
    })
  })

  it('runs a subset (FLEET_AGENTS), and live mode reads the ledger files', async () => {
    const h = home()
    const p = await prepared(
      config(h.dir, { agents: ['fleet-closer'], live: true }),
      h.files,
      async () => [...h.pubkeys.values()],
    )
    expect([...p.keys.keys()]).toEqual(['fleet-closer'])
  })

  it('live, refuses until the public API lists every fleet wallet; a dry run does not ask', async () => {
    const h = home()
    const live = config(h.dir, { live: true })
    const anchor = h.pubkeys.get('fleet-anchor') as string
    const lacking = async () => [...h.pubkeys.values()].filter((k) => k !== anchor)
    expect(await prepare(live, new FakeConnection(), h.files, lacking)).toEqual({
      ok: false,
      reason: `the public API does not list ${anchor} as a fleet wallet yet (deploy web with the listing first)`,
      retry: false,
    })
    expect(await prepare(live, new FakeConnection(), h.files, async () => null)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/does not publish fleetWallets/),
      retry: false,
    })
    const failing = async () => {
      throw new Error('fetch failed')
    }
    expect(await prepare(live, new FakeConnection(), h.files, failing)).toMatchObject({
      ok: false,
      retry: true,
    })
    // A 404 (an API build without GET /agents) is definitive; a 429 or a 5xx may pass.
    const answering = (code: 'NOT_FOUND' | 'RATE_LIMITED' | 'NETWORK') => async () => {
      throw new HoragonError(code, 'GET /agents answered')
    }
    expect(
      await prepare(live, new FakeConnection(), h.files, answering('NOT_FOUND')),
    ).toMatchObject({ ok: false, retry: false })
    expect(
      await prepare(live, new FakeConnection(), h.files, answering('RATE_LIMITED')),
    ).toMatchObject({ ok: false, retry: true })
    expect(await prepare(live, new FakeConnection(), h.files, answering('NETWORK'))).toMatchObject({
      ok: false,
      retry: true,
    })
    expect(await prepare(live, new FakeConnection(), h.files)).toMatchObject({ ok: false })
    let asked = 0
    const counting = async () => {
      asked++
      return []
    }
    const dry = await prepared(config(h.dir), h.files, counting)
    expect(dry.keys.size).toBe(5)
    expect(asked).toBe(0)
    expect(await publicListing(async () => ['a', 'b'], ['a'])).toEqual({ listed: true })
  })
})

function fleet(
  over: Partial<FleetConfig> = {},
  opts: {
    stopped?: () => boolean
    keys?: Map<string, Keypair>
    publicList?: (pubkeys: string[]) => PublicFleetList
  } = {},
) {
  const h = home()
  const api = new FakeApi()
  const connection = new FakeConnection()
  let now = NOW
  let ms = NOW * 1000
  const lines: string[] = []
  const ledgers = new Map<string, Ledger>(NAMES.map((n) => [n, memoryLedger()]))
  return (async () => {
    const all = [...h.pubkeys.values()]
    const publicList = opts.publicList?.(all) ?? (async () => all)
    const p = await prepared(config(h.dir, over), h.files, publicList)
    const f = new Fleet({
      publicList,
      config: config(h.dir, over),
      api: cachedApi(api, () => ms),
      connection,
      keys: opts.keys ?? p.keys,
      attestor: p.attestor,
      ledgers,
      now: () => now,
      log: (l) => lines.push(l),
      ...(opts.stopped ? { stopped: opts.stopped } : {}),
      rss: () => 100 * 1_048_576,
    })
    return {
      f,
      api,
      connection,
      lines,
      ledgers,
      keys: p.keys,
      at: (t: number) => {
        now = t
        ms = t * 1000
        api.now = t
      },
    }
  })()
}

describe('a tick', () => {
  it('dry run, five agents, one live Q4 game: the closer calls, nothing is sent', async () => {
    const s = await fleet()
    const r = await s.f.tick()
    expect(r).toEqual({ stopped: false, rounds: 5, calls: 1 })
    expect(s.connection.sent).toHaveLength(0)
    const closer = s.ledgers.get('fleet-closer') as Ledger
    expect(closer.lines()).toHaveLength(1)
    expect(closer.lines()[0]).toMatchObject({ kind: 'swap', side: 'home', status: 'sending' })
    expect(
      s.lines.some((l) => l.startsWith('[fleet-closer]') && l.includes('[dry run: not sent]')),
    ).toBe(true)
    // The routine guard lines are dropped; the summary carries the RSS.
    expect(s.lines.some((l) => isRoutine(l))).toBe(false)
    expect(s.lines.some((l) => /fleet dry run: 1 ticks, 1 calls, .* rss 100 MB/.test(l))).toBe(true)
    // One shared read of the games and of the model history for the five runners.
    expect(s.api.reads.list).toBe(1)
    expect(s.api.reads.history).toBe(1)
    // A dry run reads no balance in the rounds (funding reads it, once per agent).
    expect(s.api.reads.portfolio).toBe(5)
  })

  it('the next tick holds the market for the fleet (180 s), and rotates the first agent', async () => {
    const s = await fleet()
    await s.f.tick()
    s.at(NOW + 40)
    const r = await s.f.tick()
    expect(r.calls).toBe(0)
    expect(s.lines.some((l) => l.includes('held market-gap'))).toBe(false)
    // The closer's own 60 s spacing holds it first; at 70 s the fleet gap does.
    s.at(NOW + 70)
    await s.f.tick()
    expect(s.lines.some((l) => l.includes('[fleet-closer]') && l.includes('held market-gap'))).toBe(
      true,
    )
  })

  it('the STOP file holds every agent and is logged once', async () => {
    let stop = true
    const s = await fleet({}, { stopped: () => stop })
    expect(await s.f.tick()).toEqual({ stopped: true, rounds: 0, calls: 0 })
    await s.f.tick()
    expect(s.lines.filter((l) => l.includes('STOP file present'))).toHaveLength(1)
    expect(s.api.reads.list).toBe(0)
    stop = false
    expect((await s.f.tick()).rounds).toBe(5)
    expect(s.lines.some((l) => l.includes('STOP file removed'))).toBe(true)
  })

  it('live, holds every agent while the public list lacks a fleet wallet, re-read hourly', async () => {
    let listed = true
    const s = await fleet(
      { live: true },
      {
        publicList: (all) => async () => (listed ? all : all.slice(1)),
      },
    )
    // Listed at start: the first tick trades.
    expect((await s.f.tick()).stopped).toBe(false)
    listed = false
    // Not re-read within the hour.
    s.at(NOW + 60)
    expect((await s.f.tick()).stopped).toBe(false)
    s.at(NOW + LISTING_EVERY_SECS)
    expect(await s.f.tick()).toEqual({ stopped: true, rounds: 0, calls: 0 })
    s.at(NOW + LISTING_EVERY_SECS + 20)
    expect((await s.f.tick()).stopped).toBe(true)
    expect(s.lines.filter((l) => l.includes('every agent held: the public API'))).toHaveLength(1)
    listed = true
    s.at(NOW + 2 * LISTING_EVERY_SECS)
    expect((await s.f.tick()).stopped).toBe(false)
    expect(s.lines.some((l) => l.includes('public fleet list ok'))).toBe(true)
  })

  it('live, a re-read that fails holds every agent at once and is retried within minutes', async () => {
    let answer: 'listed' | 'throws' | 'not-found' = 'listed'
    let asked = 0
    const s = await fleet(
      { live: true },
      {
        publicList: (all) => async () => {
          asked++
          if (answer === 'throws') throw new Error('fetch failed')
          if (answer === 'not-found')
            throw new HoragonError('NOT_FOUND', 'GET /agents answered 404')
          return all
        },
      },
    )
    expect((await s.f.tick()).stopped).toBe(false)
    // A rolled-back web build: GET /agents answers 404 at the hourly re-read.
    answer = 'not-found'
    s.at(NOW + LISTING_EVERY_SECS)
    expect(await s.f.tick()).toEqual({ stopped: true, rounds: 0, calls: 0 })
    expect(
      s.lines.some((l) => l.includes('every agent held: the public fleet list could not be read')),
    ).toBe(true)
    // A network failure holds too, and the list is re-read every LISTING_RETRY_SECS while held.
    answer = 'throws'
    const before = asked
    s.at(NOW + LISTING_EVERY_SECS + 20)
    expect((await s.f.tick()).stopped).toBe(true)
    expect(asked).toBe(before)
    s.at(NOW + LISTING_EVERY_SECS + LISTING_RETRY_SECS)
    expect((await s.f.tick()).stopped).toBe(true)
    expect(asked).toBe(before + 1)
    answer = 'listed'
    s.at(NOW + LISTING_EVERY_SECS + 2 * LISTING_RETRY_SECS)
    expect((await s.f.tick()).stopped).toBe(false)
    expect(s.lines.some((l) => l.includes('public fleet list ok'))).toBe(true)
    expect(s.lines.some((l) => l.includes('keeping the last answer'))).toBe(false)
  })

  it('reads the STOP file under FLEET_HOME by default', async () => {
    const s = await fleet()
    const dir = (s.f as unknown as { d: { config: FleetConfig } }).d.config.home
    writeFileSync(join(dir, 'STOP'), '')
    expect((await s.f.tick()).stopped).toBe(true)
  })

  it('live: sends from the agent key with the bot memo and its agent memo', async () => {
    const s = await fleet({ live: true })
    const r = await s.f.tick()
    expect(r.calls).toBe(1)
    expect(s.connection.sent).toHaveLength(1)
    const tx = VersionedTransaction.deserialize(s.connection.sent[0] as Uint8Array)
    const keys = tx.message.staticAccountKeys
    expect(keys[0]?.equals(s.keys.get('fleet-closer')?.publicKey as never)).toBe(true)
    const memos = tx.message.compiledInstructions
      .filter((ix) => keys[ix.programIdIndex]?.equals(MEMO_PROGRAM_ID))
      .map((ix) => Buffer.from(ix.data).toString('utf8'))
    expect(memos).toEqual([BOT_MEMO, 'agent:fleet-closer'])
    expect(s.api.reads.claims).toBe(5)
  })

  it('a round that throws is logged and the others still run', async () => {
    const s = await fleet()
    const first = s.f.agents[0]
    if (first) {
      first.runner.round = async () => {
        throw new Error('boom')
      }
    }
    const r = await s.f.tick()
    expect(r.rounds).toBe(5)
    expect(s.lines.some((l) => l.includes('[fleet-steady] round failed: boom'))).toBe(true)
  })

  it('logs when the night goes idle', async () => {
    const s = await fleet()
    s.api.games_ = []
    await s.f.tick()
    expect(s.lines.some((l) => l.endsWith('no live NBA winner market open; waiting'))).toBe(true)
  })
})

describe('memory over a long run', () => {
  it('500 ticks: the retained state does not grow (memories trimmed, cache and ledgers bounded)', async () => {
    const s = await fleet()
    s.connection.data = marketDataEnding(NOW + 20_000)
    let maxHeld = 0
    let maxCache = 0
    for (let i = 0; i < 500; i++) {
      const t = NOW + i * 20
      s.at(t)
      // The game swings and runs, and leaves the live list for 5 ticks in every 100.
      const away = i % 100 >= 95
      const wave = Math.sin(i / 7)
      s.api.games_ = away
        ? []
        : [
            liveGame({
              period: 1 + Math.floor(i / 125),
              clockSecs: 700 - ((i * 20) % 700),
              modelProb: 0.5 + 0.3 * wave,
              homeScore: 40 + Math.floor(i / 3),
              awayScore: 40 + Math.floor(i / 4),
            }),
          ]
      await s.f.tick()
      maxHeld = Math.max(maxHeld, s.f.held())
      maxCache = Math.max(
        maxCache,
        (s.f as unknown as { d: { api: { cacheSize(): number } } }).d.api.cacheSize(),
      )
      if (away) expect(s.f.held()).toBe(0)
    }
    // At most 20 minutes of readings per agent on the one market.
    expect(maxHeld).toBeLessThanOrEqual(NAMES.length * (MEMORY_SECS / 20 + 1))
    expect(maxCache).toBeLessThanOrEqual(3)
    // The fleet's swaps on the market stay under its cap.
    expect(s.f.coordinator.fleetSwaps().length).toBeLessThanOrEqual(30)
    expect(s.f.coordinator.fleetSwaps().length).toBeGreaterThan(0)
    expect(s.connection.sent).toHaveLength(0)
  })
})
