// The horagon-agent commands: keygen, fund, replay, run, claim, status. Every network handle
// comes from `CliDeps`, so the tests run them against mocks; the bin passes the real ones.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { HoragonClient, PLAY_MONEY_NOTICE } from '@horagon/sdk'
import { Connection, LAMPORTS_PER_SOL } from '@solana/web3.js'
import { utc } from './clock'
import { DEFAULT_API_URL, DEFAULT_RPC_URL, runConfig } from './config'
import {
  agentNameFor,
  type Cluster,
  checkAgentKey,
  checkCluster,
  checkRpcUrl,
  GuardError,
  resolveMode,
} from './guards'
import { keygen, loadKey } from './keys'
import {
  fileLedger,
  type Ledger,
  ledgerPath,
  lockAgent,
  lockPath,
  marketTotals,
  memoryLedger,
  type parseLedger,
  sendsOf,
} from './ledger'
import { loadRecordedGames, replay } from './replay'
import { Runner, type RunnerApi, type RunnerConnection } from './runner'
import { type Strategy, strategyOf } from './strategy'

export type CliConnection = RunnerConnection &
  Pick<Connection, 'getGenesisHash' | 'getBalance' | 'requestAirdrop'>
export type CliApi = RunnerApi & Pick<HoragonClient, 'faucet'>

export interface CliDeps {
  connection: (rpcUrl: string) => CliConnection
  api: (apiUrl: string) => CliApi
  loadStrategy: (file: string) => Promise<Strategy>
  log: (line: string) => void
  now: () => number
  env: Record<string, string | undefined>
  /** Resolves after one interval; returns false to stop the loop (the tests stop after N rounds). */
  wait: (secs: number) => Promise<boolean>
}

/** Loads a .ts (or .js) strategy file through tsx. */
export async function tsStrategy(file: string): Promise<Strategy> {
  const { tsImport } = await import('tsx/esm/api')
  let mod: Record<string, unknown>
  try {
    mod = (await tsImport(pathToFileURL(resolve(file)).href, import.meta.url)) as Record<
      string,
      unknown
    >
  } catch (err) {
    throw strategyLoadError(file, err)
  }
  return strategyOf(mod)
}

/**
 * A strategy file outside the workspace cannot resolve @horagon/agent-kit ("Cannot find module"
 * or "Cannot find package"): say where to put it rather than print a resolver stack.
 */
export function strategyLoadError(file: string, err: unknown): unknown {
  const msg = err instanceof Error ? err.message : String(err)
  if (/Cannot find (module|package) '@horagon\/agent-kit'/.test(msg)) {
    return new GuardError(
      `${file} cannot import @horagon/agent-kit from where it is. Put your strategy in packages/agent-kit/examples/ (docs/agents.md, step 3).`,
    )
  }
  return err
}

export function realDeps(): CliDeps {
  let stop = false
  let wake: (() => void) | null = null
  process.once('SIGINT', () => {
    stop = true
    wake?.()
  })
  return {
    connection: (url) => new Connection(url, 'confirmed'),
    api: (url) => new HoragonClient({ baseUrl: url }),
    loadStrategy: tsStrategy,
    log: (line) => console.log(line),
    now: () => Math.floor(Date.now() / 1000),
    env: process.env,
    wait: (secs) =>
      new Promise((done) => {
        if (stop) return done(false)
        const t = setTimeout(() => {
          wake = null
          done(!stop)
        }, secs * 1000)
        wake = () => {
          clearTimeout(t)
          done(false)
        }
      }),
  }
}

const USAGE = `horagon-agent: an outside agent for Horagon's NBA winner markets (Solana devnet, play money).

  keygen --name <name>                      a fresh key of your own (prints the public key only)
  fund --name <name>                        devnet SOL for fees, then 1,000 mUSDC from the faucet
  replay --strategy <file> [--fixtures dir] the strategy over recorded games, offline
  run --strategy <file> [--dry-run | --live] [--practice] [--name <name>]
      [--max-per-swap 50] [--max-per-game 500] [--max-swaps 20] [--slippage-bps 200]
      [--interval 20] [--rpc <url>] [--api <url>] [--cluster devnet|localnet]
  claim --name <name> [--live]              claim resolved winnings (dry run lists them)
  status --name <name>                      wallet, SOL, mUSDC, positions, ledger totals

Dry run is the default: nothing is sent without --live. See docs/agents.md.`

const OPTIONS = {
  name: { type: 'string' },
  strategy: { type: 'string' },
  fixtures: { type: 'string' },
  'dry-run': { type: 'boolean' },
  live: { type: 'boolean' },
  practice: { type: 'boolean' },
  'max-per-swap': { type: 'string' },
  'max-per-game': { type: 'string' },
  'max-swaps': { type: 'string' },
  'slippage-bps': { type: 'string' },
  interval: { type: 'string' },
  rpc: { type: 'string' },
  api: { type: 'string' },
  cluster: { type: 'string' },
  help: { type: 'boolean' },
} as const

type Flags = ReturnType<
  typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>
>['values']

const num = (v: string | undefined, flag: string): number | undefined => {
  if (v === undefined) return undefined
  const n = Number(v)
  if (v.trim() === '' || !Number.isFinite(n)) throw new GuardError(`${flag} must be a number`)
  return n
}

function clusterOf(flags: Flags): Cluster {
  const c = flags.cluster ?? 'devnet'
  if (c !== 'devnet' && c !== 'localnet') throw new GuardError('--cluster is devnet or localnet')
  return c
}

function requireName(flags: Flags): string {
  if (!flags.name) throw new GuardError('--name is required')
  return agentNameFor(flags.name, flags.name)
}

/** The RPC after its checks: never mainnet, devnet unless --cluster localnet on a local host. */
async function checkedConnection(deps: CliDeps, flags: Flags): Promise<CliConnection> {
  const cluster = clusterOf(flags)
  const url = flags.rpc ?? deps.env.HORAGON_RPC_URL ?? DEFAULT_RPC_URL
  checkRpcUrl(url, cluster)
  const connection = deps.connection(url)
  await checkCluster(connection, cluster)
  return connection
}

const apiUrlOf = (deps: CliDeps, flags: Flags) =>
  flags.api ?? deps.env.HORAGON_API_URL ?? DEFAULT_API_URL

/** Exit code: 0 done, 1 refused or failed, 2 usage. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  let parsed: { values: Flags; positionals: string[] }
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true })
  } catch (err) {
    deps.log((err as Error).message)
    deps.log(USAGE)
    return 2
  }
  const [command] = parsed.positionals
  const flags = parsed.values
  if (!command || flags.help) {
    deps.log(USAGE)
    // Asked for (--help): done. No command at all: a usage error.
    return command || flags.help ? 0 : 2
  }
  try {
    switch (command) {
      case 'keygen':
        return keygenCmd(deps, flags)
      case 'fund':
        return await fundCmd(deps, flags)
      case 'replay':
        return await replayCmd(deps, flags)
      case 'run':
        return await runCmd(deps, flags)
      case 'claim':
        return await claimCmd(deps, flags)
      case 'status':
        return await statusCmd(deps, flags)
      default:
        deps.log(`Unknown command ${command}`)
        deps.log(USAGE)
        return 2
    }
  } catch (err) {
    deps.log(`Refused: ${(err as Error).message}`)
    return 1
  }
}

function keygenCmd(deps: CliDeps, flags: Flags): number {
  const name = requireName(flags)
  const { pubkey } = keygen(name, homeOf(deps))
  // The public key only: the secret stays in the file.
  deps.log(pubkey)
  return 0
}

const homeOf = (deps: CliDeps) => deps.env.HORAGON_AGENT_HOME ?? undefined

function keyOf(deps: CliDeps, name: string) {
  const key = homeOf(deps) === undefined ? loadKey(name) : loadKey(name, homeOf(deps))
  if (key) checkAgentKey(key.publicKey.toBase58())
  return key
}

function ledgerFile(deps: CliDeps, name: string) {
  const home = homeOf(deps)
  return home === undefined ? ledgerPath(name) : ledgerPath(name, home)
}

/** One live process per name (ledger.ts lockAgent): taken before the ledger is read. */
function lockFor(deps: CliDeps, name: string) {
  const home = homeOf(deps)
  return lockAgent(home === undefined ? lockPath(name) : lockPath(name, home))
}

async function fundCmd(deps: CliDeps, flags: Flags): Promise<number> {
  const name = requireName(flags)
  const key = keyOf(deps, name)
  if (!key) throw new GuardError(`No key for ${name}: run keygen --name ${name} first.`)
  const connection = await checkedConnection(deps, flags)
  const wallet = key.publicKey
  const lamports = await connection.getBalance(wallet)
  if (lamports < 0.05 * LAMPORTS_PER_SOL) {
    try {
      const sig = await connection.requestAirdrop(wallet, LAMPORTS_PER_SOL)
      deps.log(`Asked devnet for 1 SOL (fees): ${sig}`)
    } catch (err) {
      const msg = (err as Error).message
      if (msg.includes('429') || /too many requests|rate limit/i.test(msg)) {
        deps.log(
          `The devnet airdrop is rate limited (429). Fund the wallet by hand: open https://faucet.solana.com, choose devnet, paste ${wallet.toBase58()}, ask for 1 SOL, then run fund again for the mUSDC.`,
        )
        return 1
      }
      throw err
    }
  } else {
    deps.log(`SOL for fees: ${lamports / LAMPORTS_PER_SOL} (no airdrop needed)`)
  }
  const api = deps.api(apiUrlOf(deps, flags))
  const res = await api.faucet(wallet.toBase58())
  deps.log(`Faucet: ${res.amountUsdc} mUSDC${res.signature ? ` (${res.signature})` : ''}`)
  return 0
}

async function replayCmd(deps: CliDeps, flags: Flags): Promise<number> {
  if (!flags.strategy) throw new GuardError('--strategy <file> is required')
  deps.log(PLAY_MONEY_NOTICE)
  const strategy = await deps.loadStrategy(flags.strategy)
  const config = runConfig({
    perSwap: num(flags['max-per-swap'], '--max-per-swap'),
    perGame: num(flags['max-per-game'], '--max-per-game'),
    swapsPerGame: num(flags['max-swaps'], '--max-swaps'),
    intervalSecs: num(flags.interval, '--interval'),
  })
  const games = loadRecordedGames(flags.fixtures)
  deps.log(`Replay of ${strategy.name} over ${games.length} recorded games, offline.`)
  await replay(games, strategy, config, deps.log)
  return 0
}

async function runCmd(deps: CliDeps, flags: Flags): Promise<number> {
  if (!flags.strategy) throw new GuardError('--strategy <file> is required')
  deps.log(PLAY_MONEY_NOTICE)
  const mode = resolveMode({ live: flags.live, dryRun: flags['dry-run'], practice: flags.practice })
  const config = runConfig({
    perSwap: num(flags['max-per-swap'], '--max-per-swap'),
    perGame: num(flags['max-per-game'], '--max-per-game'),
    swapsPerGame: num(flags['max-swaps'], '--max-swaps'),
    slippageBps: num(flags['slippage-bps'], '--slippage-bps'),
    intervalSecs: num(flags.interval, '--interval'),
  })
  const strategy = await deps.loadStrategy(flags.strategy)
  const name = agentNameFor(flags.name, strategy.name)
  const connection = await checkedConnection(deps, flags)
  const agent = keyOf(deps, name)
  if (mode.live && !agent) {
    throw new GuardError(`--live needs a key: run keygen --name ${name}, then fund --name ${name}.`)
  }
  // Live: one process per name, so the ledger this run reads holds every send of the name.
  const release = mode.live ? lockFor(deps, name) : null
  try {
    let ledger: Ledger
    const path = ledgerFile(deps, name)
    if (mode.live) {
      // An unreadable ledger refuses live mode: the caps could not be counted.
      ledger = fileLedger(path)
    } else {
      let seed: ReturnType<typeof parseLedger> = []
      try {
        seed = fileLedger(path).lines() as ReturnType<typeof parseLedger>
      } catch {
        deps.log('The ledger could not be read; the dry run counts from zero.')
      }
      ledger = memoryLedger(seed)
    }
    const api = deps.api(apiUrlOf(deps, flags))
    deps.log(
      `${mode.live ? 'LIVE' : 'Dry run (nothing is sent)'}: ${name}${agent ? ` ${agent.publicKey.toBase58()}` : ''}, caps ${config.caps.perSwap} mUSDC per swap, ${config.caps.perGame} mUSDC and ${config.caps.swapsPerGame} swaps per game, every ${config.intervalSecs} s${mode.practice ? ', Practice' : ''}.`,
    )
    const runner = new Runner({
      api,
      connection,
      strategy,
      name,
      agent,
      mode,
      config,
      ledger,
      now: deps.now,
      log: deps.log,
    })
    for (;;) {
      try {
        await runner.round()
      } catch (err) {
        deps.log(`${utc(deps.now())} round failed: ${(err as Error).message}`)
      }
      if (!(await deps.wait(config.intervalSecs))) break
    }
    return 0
  } finally {
    release?.()
  }
}

async function claimCmd(deps: CliDeps, flags: Flags): Promise<number> {
  const name = requireName(flags)
  const mode = resolveMode({ live: flags.live })
  const agent = keyOf(deps, name)
  if (!agent) throw new GuardError(`No key for ${name}.`)
  const connection = await checkedConnection(deps, flags)
  const api = deps.api(apiUrlOf(deps, flags))
  if (!mode.live) {
    const built = await api.claims.build({ wallet: agent.publicKey.toBase58(), sponsored: false })
    deps.log(
      built.markets.length === 0
        ? 'Nothing to claim.'
        : `Claimable: ${built.markets.join(', ')}. Run claim --live to sign and send.`,
    )
    return 0
  }
  const release = lockFor(deps, name)
  try {
    const runner = new Runner({
      api,
      connection,
      strategy: { name, decide: () => null },
      name,
      agent,
      mode,
      config: runConfig(),
      ledger: fileLedger(ledgerFile(deps, name)),
      now: deps.now,
      log: deps.log,
    })
    await runner.maybeClaim()
    return 0
  } finally {
    release()
  }
}

async function statusCmd(deps: CliDeps, flags: Flags): Promise<number> {
  const name = requireName(flags)
  const agent = keyOf(deps, name)
  if (!agent) throw new GuardError(`No key for ${name}.`)
  const connection = await checkedConnection(deps, flags)
  const api = deps.api(apiUrlOf(deps, flags))
  const wallet = agent.publicKey.toBase58()
  const [lamports, portfolio] = await Promise.all([
    connection.getBalance(agent.publicKey),
    api.portfolio(wallet),
  ])
  deps.log(`${name} ${wallet}`)
  deps.log(`SOL ${lamports / LAMPORTS_PER_SOL}, mUSDC ${portfolio.usdcBalance ?? 'unknown'}`)
  for (const p of portfolio.positions) {
    deps.log(`  ${p.gameId} ${p.kind} ${p.side}: ${p.shares} shares, cost ${p.costUsdc} mUSDC`)
  }
  let lines: ReturnType<typeof parseLedger> = []
  try {
    lines = fileLedger(ledgerFile(deps, name)).lines() as ReturnType<typeof parseLedger>
  } catch (err) {
    deps.log(`Ledger unreadable: ${(err as Error).message}`)
  }
  const markets = new Map<string, string>()
  for (const s of sendsOf(lines)) if (s.kind === 'swap') markets.set(s.market, s.gameId)
  for (const [market, gameId] of markets) {
    const t = marketTotals(lines, market)
    deps.log(`  ledger ${gameId}: ${t.swaps} swaps, ${Number(t.spentRaw) / 1e6} mUSDC`)
  }
  return 0
}
