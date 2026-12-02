// The fleet: five kit runners in one process, one tick every 20 s (docs/fleet-and-proof.md 3.1).
// Each tick reads the kill switch, runs the due funding check, then runs each agent's
// `Runner.round()` in turn, the starting agent rotating each tick, so the coordinator sees every
// fleet swap of the tick before the next agent decides. Every swap goes through the kit's own
// guards and sizing; the kit's CLI is not used (it refuses team wallets, by design).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkCluster,
  checkRpcUrl,
  type Decision,
  fileLedger,
  type Ledger,
  type LedgerLine,
  ledgerPath,
  loadKey,
  lockAgent,
  lockPath,
  memoryLedger,
  Runner,
  type RunnerConnection,
} from '@horagon/agent-kit'
import { HoragonError } from '@horagon/sdk'
import { type Connection, type Keypair, PublicKey } from '@solana/web3.js'
import type { CachedApi } from './api-cache'
import { FLEET_RUN, type FleetConfig } from './config'
import { Coordinator } from './coordinator'
import { attestorReserve, FanWatch } from './fans'
import { Funding, type FundingConnection } from './funding'
import { attestorOf, fleetListing, LISTING_FILES, type ListingFiles } from './listing'
import { type FleetStrategy, STRATEGIES } from './strategies'
import { utc } from './utc'

export type FleetConnection = RunnerConnection &
  FundingConnection &
  Pick<Connection, 'getGenesisHash'>

/** The tick summary (with RSS) is logged this often. */
export const SUMMARY_EVERY_SECS = 600

/** The STOP file: while it exists, every agent is held at the next tick. */
export const stopFileOf = (home: string) => join(home, 'STOP')

/**
 * The kit's routine skip lines, dropped from the log unless FLEET_VERBOSE=1: the guards that hold
 * a market every round (five agents on every live market every 20 s). Calls, sends, holds, claims,
 * sizing skips and errors are always logged.
 */
const ROUTINE =
  / skip (not-live|before-tipoff|horn|end-buffer|market-not-open|no-price|no-model|stale-model|settled-model|cooldown|caps-reached|no-call|not-nba-winner)\b| winner market open; waiting$/

export const isRoutine = (line: string) => ROUTINE.test(line)

export interface Prepared {
  keys: Map<string, Keypair>
  /** The attestor wallet: its LpPosition on a market is the Clutch Window's team reserve (gate 4c). */
  attestor: PublicKey
  ledgers: Map<string, Ledger>
  release: () => void
}

/**
 * A refusal. `retry`: the failure may pass by itself (a network read failed), so the process exits
 * non-zero and systemd's Restart=on-failure tries again; a refusal without it stays down.
 */
export type PrepareResult =
  | { ok: true; prepared: Prepared }
  | { ok: false; reason: string; retry?: boolean }

/**
 * The fleet wallets the public API lists (GET /agents `fleetWallets`), or null when this API build
 * does not publish the list. Throws when the read fails.
 */
export type PublicFleetList = () => Promise<readonly string[] | null>

/**
 * Whether a failed read may pass by itself: a network failure, a 429 or a 5xx may; any other API
 * answer (a 404 from a build without GET /agents, a 400) is definitive.
 */
function mayPass(err: unknown): boolean {
  if (!(err instanceof HoragonError)) return true
  return err.code === 'NETWORK' || err.code === 'RATE_LIMITED'
}

/**
 * Whether the public API lists every one of `pubkeys` as a fleet wallet. The site classes swaps by
 * the wallets file built into the API, not the VPS copy: a wallet it lacks would be shown as an
 * outside agent, so the fleet never sends until the API knows it.
 */
export async function publicListing(
  list: PublicFleetList,
  pubkeys: readonly string[],
): Promise<{ listed: true } | { listed: false; reason: string; retry: boolean }> {
  let listed: readonly string[] | null
  try {
    listed = await list()
  } catch (err) {
    return {
      listed: false,
      reason: `the public fleet list could not be read: ${(err as Error).message}`,
      retry: mayPass(err),
    }
  }
  if (listed === null) {
    return {
      listed: false,
      reason: 'the public API does not publish fleetWallets yet (deploy web first)',
      retry: false,
    }
  }
  const missing = pubkeys.filter((k) => !listed.includes(k))
  if (missing.length > 0) {
    return {
      listed: false,
      reason: `the public API does not list ${missing.join(', ')} as a fleet wallet yet (deploy web with the listing first)`,
      retry: false,
    }
  }
  return { listed: true }
}

/**
 * The start checks (3.6), in order: the RPC is devnet (URL and genesis hash); every agent's key
 * loads; every agent's wallet is the one the repo's docs/fleet-wallets.json names for it, and a team
 * wallet of docs/metrics-wallets.json (dry run included); live, the public API lists every one of them too (publicListing); every agent
 * takes its kit lock. Then each agent's ledger: its file live (an unreadable one refuses), a memory
 * copy of it in a dry run. Any failure names itself; a network failure asks for a retry.
 */
export async function prepare(
  config: FleetConfig,
  connection: Pick<Connection, 'getGenesisHash'>,
  files: ListingFiles = LISTING_FILES,
  publicList?: PublicFleetList,
): Promise<PrepareResult> {
  try {
    checkRpcUrl(config.rpcUrl, 'devnet')
  } catch (err) {
    return { ok: false, reason: `the RPC check failed: ${(err as Error).message}` }
  }
  try {
    await checkCluster(connection, 'devnet')
  } catch (err) {
    // A wrong cluster (the kit's GuardError, or the SDK's MAINNET_DISABLED) is a refusal; a read
    // that failed (a timeout, a 429) may pass on a retry.
    const e = err as Error & { code?: unknown }
    const wrongCluster = e.name === 'GuardError' || e.code === 'MAINNET_DISABLED'
    return { ok: false, reason: `the RPC check failed: ${e.message}`, retry: !wrongCluster }
  }
  const keys = new Map<string, Keypair>()
  for (const name of config.agents) {
    let key: Keypair | null
    try {
      key = loadKey(name, config.home)
    } catch (err) {
      return { ok: false, reason: `${name}: ${(err as Error).message}` }
    }
    if (!key) {
      return {
        ok: false,
        reason: `${name}: no key under ${join(config.home, 'keys')}; run the fleet keygen first`,
      }
    }
    const listing = fleetListing(name, key.publicKey.toBase58(), files)
    if (!listing.listed) {
      return {
        ok: false,
        reason: `${name} ${key.publicKey.toBase58()} is not a listed fleet wallet (${listing.reason})`,
      }
    }
    keys.set(name, key)
  }
  const attestorKey = attestorOf(files.wallets)
  let attestor: PublicKey
  try {
    attestor = new PublicKey(attestorKey ?? '')
  } catch {
    return {
      ok: false,
      reason:
        'docs/metrics-wallets.json has no single valid attestor entry; the Clutch reserve check (gate 4c) reads its LpPosition',
    }
  }
  if (config.live) {
    if (!publicList) return { ok: false, reason: 'live needs the public fleet list check' }
    const pub = await publicListing(
      publicList,
      [...keys.values()].map((k) => k.publicKey.toBase58()),
    )
    if (!pub.listed) return { ok: false, reason: pub.reason, retry: pub.retry }
  }
  const releases: Array<() => void> = []
  const release = () => {
    for (const r of releases.splice(0)) r()
  }
  const ledgers = new Map<string, Ledger>()
  try {
    for (const name of config.agents) {
      releases.push(lockAgent(lockPath(name, config.home)))
      const path = ledgerPath(name, config.home)
      if (config.live) {
        ledgers.set(name, fileLedger(path))
      } else {
        let seed: readonly LedgerLine[] = []
        try {
          seed = fileLedger(path).lines()
        } catch {
          // A dry run counts from zero when the ledger cannot be read.
        }
        ledgers.set(name, memoryLedger(seed))
      }
    }
  } catch (err) {
    release()
    return { ok: false, reason: (err as Error).message }
  }
  return { ok: true, prepared: { keys, attestor, ledgers, release } }
}

export interface FleetDeps {
  config: FleetConfig
  api: CachedApi
  connection: FleetConnection
  keys: ReadonlyMap<string, Keypair>
  ledgers: ReadonlyMap<string, Ledger>
  now: () => number
  log: (line: string) => void
  /** Whether the STOP file is there now. */
  stopped?: () => boolean
  /** A SIGTERM came: stop after the round in flight. */
  ending?: () => boolean
  /** Resident set size in bytes. */
  rss?: () => number
  /** Live: the public fleet list, re-checked hourly; every agent holds while a wallet is off it. */
  publicList?: PublicFleetList
  /** The attestor wallet: gate 4c reads its LpPosition on the market from the chain. */
  attestor?: PublicKey
}

/** How often a live fleet re-reads the public fleet list. */
export const LISTING_EVERY_SECS = 3_600

/** While every agent is held by the list check (a wallet off it, or a failed read): re-read this often. */
export const LISTING_RETRY_SECS = 120

interface Agent {
  name: string
  strategy: FleetStrategy
  runner: Runner
}

export interface TickResult {
  stopped: boolean
  rounds: number
  calls: number
}

const SENT = new Set(['confirmed', 'unknown', 'sending', 'dry-run'])

export class Fleet {
  readonly agents: Agent[]
  readonly coordinator: Coordinator
  readonly funding: Funding
  private ticks = 0
  private calls = 0
  private lastSummaryAt: number | null = null
  private wasStopped = false
  private wasIdle: boolean | null = null
  private listingDue: number | null = null
  private unlisted: string | null = null
  private readonly stopped: () => boolean

  constructor(private readonly d: FleetDeps) {
    const stopped = d.stopped ?? (() => existsSync(stopFileOf(d.config.home)))
    this.stopped = stopped
    this.coordinator = new Coordinator({
      ledgers: d.ledgers,
      fans: new FanWatch(d.api, d.attestor ? attestorReserve(d.connection, d.attestor) : null),
      stopped,
      marketGapSecs: d.config.marketGapSecs,
      log: d.log,
    })
    this.agents = d.config.agents.map((name) => {
      const make = STRATEGIES[name]
      const key = d.keys.get(name)
      const ledger = d.ledgers.get(name)
      if (!make || !key || !ledger) throw new Error(`${name} has no strategy, key or ledger`)
      const strategy = make()
      const runner = new Runner({
        api: d.api,
        connection: d.connection,
        strategy: this.coordinator.wrap(name, strategy),
        name,
        // A dry run reads no balance (the kit's keyless dry run): it shows what each strategy
        // would call whether or not the wallet is funded yet.
        agent: d.config.live ? key : null,
        mode: { live: d.config.live, practice: false },
        config: FLEET_RUN,
        ledger,
        now: d.now,
        log: (line) => {
          if (d.config.verbose || !isRoutine(line)) d.log(`[${name}] ${line}`)
        },
      })
      return { name, strategy, runner }
    })
    this.funding = new Funding({
      connection: d.connection,
      api: d.api,
      agents: this.agents.map((a) => ({
        name: a.name,
        pubkey: (d.keys.get(a.name) as Keypair).publicKey,
      })),
      now: d.now,
      log: d.log,
    })
  }

  /** One tick: the kill switch, funding, then one round per agent, then memory upkeep. */
  async tick(): Promise<TickResult> {
    const now = this.d.now()
    if (this.stopped()) {
      if (!this.wasStopped) {
        this.d.log(`${utc(now)} STOP file present: every agent held until it is removed`)
      }
      this.wasStopped = true
      return { stopped: true, rounds: 0, calls: 0 }
    }
    if (this.wasStopped) this.d.log(`${utc(now)} STOP file removed: the agents trade again`)
    this.wasStopped = false
    if (await this.offPublicList(now)) return { stopped: true, rounds: 0, calls: 0 }
    try {
      await this.funding.maybe()
    } catch (err) {
      this.d.log(`${utc(now)} funding failed: ${(err as Error).message}`)
    }
    const start = this.ticks % this.agents.length
    const order = [...this.agents.slice(start), ...this.agents.slice(0, start)]
    this.ticks++
    let rounds = 0
    let calls = 0
    for (const a of order) {
      if (this.d.ending?.() || this.stopped()) break
      let decisions: Decision[] = []
      try {
        decisions = await a.runner.round()
      } catch (err) {
        this.d.log(`${utc(this.d.now())} [${a.name}] round failed: ${(err as Error).message}`)
      }
      rounds++
      calls += decisions.filter((x) => x.call && x.status && SENT.has(x.status)).length
    }
    this.calls += calls
    await this.upkeep()
    return { stopped: false, rounds, calls }
  }

  /**
   * Live, once an hour: whether the public API still lists every fleet wallet. It fails closed: a
   * wallet off the list, a definitive answer such as a 404, or a read that failed holds every agent
   * (a swap the site cannot class would show as an outside agent's); while held, the list is
   * re-read every LISTING_RETRY_SECS until it answers with every wallet.
   */
  private async offPublicList(now: number): Promise<boolean> {
    const list = this.d.publicList
    if (!this.d.config.live || !list) return false
    if (this.listingDue === null || now >= this.listingDue) {
      const pub = await publicListing(
        list,
        [...this.d.keys.values()].map((k) => k.publicKey.toBase58()),
      )
      if (pub.listed) {
        if (this.unlisted !== null) this.d.log(`${utc(now)} public fleet list ok: trading again`)
        this.unlisted = null
        this.listingDue = now + LISTING_EVERY_SECS
      } else {
        if (this.unlisted !== pub.reason) this.d.log(`${utc(now)} every agent held: ${pub.reason}`)
        this.unlisted = pub.reason
        this.listingDue = now + LISTING_RETRY_SECS
      }
    }
    return this.unlisted !== null
  }

  /** Drops the memory of markets that left the live list; logs idle changes and the summary. */
  private async upkeep(): Promise<void> {
    const now = this.d.now()
    try {
      const games = await this.d.api.games.list({ status: 'live' })
      const live = new Set(
        games.flatMap((g) =>
          g.league === 'NBA'
            ? g.markets.filter((m) => m.kind === 'winner').map((m) => m.pubkey)
            : [],
        ),
      )
      for (const a of this.agents) a.strategy.forget(live)
      const idle = live.size === 0
      if (idle !== this.wasIdle) {
        this.d.log(
          `${utc(now)} ${idle ? 'no live NBA winner market open; waiting' : `${live.size} live NBA winner markets`}`,
        )
      }
      this.wasIdle = idle
    } catch (err) {
      this.d.log(`${utc(now)} live list not read: ${(err as Error).message}`)
    }
    if (this.lastSummaryAt === null || now - this.lastSummaryAt >= SUMMARY_EVERY_SECS) {
      this.lastSummaryAt = now
      const rss = this.d.rss?.() ?? process.memoryUsage().rss
      this.d.log(
        `${utc(now)} fleet ${this.d.config.live ? 'LIVE' : 'dry run'}: ${this.ticks} ticks, ${this.calls} calls, ${this.coordinator.holds} holds, ${this.coordinator.fleetSwaps().length} fleet swaps in the ledgers, rss ${Math.round(rss / 1_048_576)} MB`,
      )
    }
  }

  /** Readings held by every strategy (the memory test's measure). */
  held(): number {
    return this.agents.reduce((s, a) => s + a.strategy.held(), 0)
  }
}
