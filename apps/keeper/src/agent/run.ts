// The reference agent's process (agent-main.ts; systemd user unit `horagon-agent`, started by
// hand). Off unless AGENT_ENABLED=1: then it logs "agent disabled" and returns 0 before reading
// anything else. Otherwise: the config, then the disclosure check (its wallet must be a
// team-burner entry of docs/metrics-wallets.json that docs/fleet-wallets.json does not name as a
// fleet agent, or it alerts, logs and returns 0, dry run or not), every RPC's cluster verified
// (never mainnet), the keeper's database, a TxSender whose payer and only signer is the agent
// keypair, the markets an unplanned exit left disabled, and one round every AGENT_INTERVAL_SECS
// until the stop signal, which also ends the round in progress before its next send. A round fails on its own and is retried on the next; a process silent for
// KEEPER_STALL_SECS exits so systemd restarts it. A clean stop writes a last heartbeat that says
// so. agentMain wraps it for agent-main.ts: a start that fails, or a loop that ends on an error,
// writes one journal line and pages `agent-down` (down.ts), then exits 1.
import type { DbHandle } from '@horagon/db'
import { errorSummary } from '@horagon/sdk'
import type { Connection } from '@solana/web3.js'
import type { Logger } from 'pino'
import { type Alerter, logAlerter, personAlertWindow, telegramAlerter } from '../alerts'
import { BACKUP_RPC_TRIES, createLogger, makeConnection, verifyCluster } from '../config'
import { connectKeeperDb } from '../db'
import { TxSender } from '../executor'
import { faucetClaim } from '../faucet'
import { runStep } from '../loop'
import { StallGuard, watchStall } from '../stall'
import { type AgentDeps, ReferenceAgent } from './agent'
import { type AgentConfig, agentEnabled, agentLogLevel, loadAgentConfig } from './config'
import { type AgentDownOptions, agentDownLine, pageAgentDown } from './down'
import { AGENT_ROLE, teamBurnerListing, WALLETS_FILE } from './listing'

/** The log line of a refused start: the wallet is not disclosed. */
export const UNLISTED_MSG = `agent wallet is not listed as ${AGENT_ROLE} in ${WALLETS_FILE}`

export interface Connected {
  deps: AgentDeps
  close: () => Promise<void>
}

export interface RunOptions {
  /**
   * Stops the loop (SIGTERM in agent-main.ts): the round in progress sends nothing new and ends,
   * and no round follows.
   */
  signal?: AbortSignal
  /** Replaces the log (tests). */
  log?: Logger
  /** Replaces the alerter (tests). */
  alerts?: Alerter
  /** Replaces the RPC, database and sender wiring (tests). */
  connect?: (
    cfg: AgentConfig,
    log: Logger,
    guard: StallGuard,
    alerts: Alerter,
  ) => Promise<Connected>
  /** Stops after this many rounds (tests). */
  maxRounds?: number
  repoDir?: string
  /** Milliseconds: the clock of the stall guard and of the round timing (tests). */
  nowMs?: () => number
  /** Replaces the wait between rounds (tests). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Called once the agent has started (its `agent started` line), before the first round. */
  onStarted?: () => void
}

/** Telegram when it is configured, else the log; every message starts `[<cluster>] [agent]`. */
export function agentAlerter(cfg: AgentConfig, log: Logger): Alerter {
  return cfg.telegram
    ? telegramAlerter({
        ...cfg.telegram,
        log,
        prefix: `[${cfg.cluster}] [agent]`,
        dedupeFor: personAlertWindow,
      })
    : logAlerter(log)
}

/** What connectAgent opens: the RPC connections and the database (tests replace them). */
export interface AgentWiring {
  connection: (url: string, wsUrl: string | undefined, onActivity: () => void) => Connection
  database: (url: string) => DbHandle
}

const PRODUCTION_WIRING: AgentWiring = {
  connection: (url, wsUrl, onActivity) => makeConnection(url, wsUrl, { onActivity }),
  database: (url) => connectKeeperDb(url),
}

/** The production wiring: verified RPCs, the keeper's database, the agent's own TxSender. */
export async function connectAgent(
  cfg: AgentConfig,
  log: Logger,
  guard: StallGuard,
  alerts: Alerter = agentAlerter(cfg, log),
  wiring: AgentWiring = PRODUCTION_WIRING,
): Promise<Connected> {
  const connections = await verifyCluster(
    cfg.rpcs.map((r) => wiring.connection(r.url, r.wsUrl, () => guard.touch())),
    cfg.cluster,
    {
      log,
      onBackupDown: async (rpc, error) => {
        await alerts.send(
          'rpc-backup-down',
          `Backup RPC ${rpc} failed the cluster check ${BACKUP_RPC_TRIES} times (${error}); the agent runs without it until it restarts.`,
        )
      },
    },
  )
  const { db, close } = wiring.database(cfg.databaseUrl)
  // The agent pays its own fees and signs alone: never the sponsor, never the API.
  const sender = new TxSender({ connections, payer: cfg.agent, log, alerts })
  return {
    deps: {
      db,
      sender,
      wallet: cfg.agent.publicKey,
      collateralMint: cfg.collateralMint,
      alerts,
      log,
      params: cfg.params,
      dryRun: cfg.dryRun,
      now: () => Math.floor(Date.now() / 1000),
      faucet: (wallet) => faucetClaim(cfg.faucetUrl, wallet),
      priorityMicroLamports: cfg.priorityMicroLamports,
    },
    close,
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

/** Runs the agent until `signal` aborts; the exit code. Start-up errors are thrown. */
export async function runAgent(
  env: NodeJS.ProcessEnv = process.env,
  opts: RunOptions = {},
): Promise<number> {
  if (!agentEnabled(env)) {
    ;(opts.log ?? createLogger(agentLogLevel(env), 'agent')).info('agent disabled')
    return 0
  }
  const cfg = loadAgentConfig(env, opts.repoDir ? { repoDir: opts.repoDir } : {})
  const nowMs = opts.nowMs ?? Date.now
  const wait = opts.sleep ?? sleep
  const guard = new StallGuard(cfg.stallSecs, nowMs)
  const log = opts.log ?? createLogger(cfg.logLevel, 'agent', undefined, () => guard.touch())
  const alerts = opts.alerts ?? agentAlerter(cfg, log)
  // The disclosure comes first: no RPC, no database and no send (dry run included) from a
  // wallet that the pre-registered metric does not list as a team burner, or from a fleet
  // agent's wallet. Exit 0, like a disabled agent, so systemd does not start it again.
  const wallet = cfg.agent.publicKey.toBase58()
  const listing = teamBurnerListing(wallet, cfg.walletsFile, cfg.fleetFile)
  if (!listing.listed) {
    log.error({ wallet, reason: listing.reason }, UNLISTED_MSG)
    await alerts.send(
      'agent-unlisted',
      `Reference agent not started: its wallet ${wallet} is not listed as ${AGENT_ROLE} in ${WALLETS_FILE} (${listing.reason})`,
    )
    return 0
  }
  const timer = watchStall(guard, log)
  try {
    const { deps, close } = await (opts.connect ?? connectAgent)(cfg, log, guard, alerts)
    const agent = new ReferenceAgent(deps)
    // A crash or a stall exit, restarted by systemd, does not trade again what it had disabled.
    await agent.resume()
    log.info(
      { wallet: cfg.agent.publicKey.toBase58(), dryRun: cfg.dryRun, cluster: cfg.cluster },
      'agent started',
    )
    opts.onStarted?.()
    let rounds = 0
    while (!opts.signal?.aborted) {
      const started = nowMs()
      const res = await runStep(log, 'agent', () => agent.round(opts.signal), guard)
      if (!res.ok) log.warn({ error: errorSummary(res.error).message }, 'agent round failed')
      rounds++
      if (opts.maxRounds !== undefined && rounds >= opts.maxRounds) break
      guard.touch()
      await wait(Math.max(0, cfg.params.intervalSecs * 1000 - (nowMs() - started)), opts.signal)
    }
    await agent.stop()
    await close()
    log.info({ rounds }, 'agent stopped')
    return 0
  } finally {
    clearInterval(timer)
  }
}

export interface MainOptions extends RunOptions {
  /** The `agent-down` page: its file, clock and fetch (tests). */
  down?: Pick<AgentDownOptions, 'file' | 'nowSecs' | 'fetchImpl'>
  /** Where the one journal line of a failure goes (default console.error). */
  error?: (line: string) => void
}

/**
 * runAgent for agent-main.ts: its exit code, or 1 when it threw. A throw before `agent started`
 * is a failed start (configuration, keypair, cluster refusal, a database that does not answer
 * the read of the last heartbeat); one after it is a loop that ended on an error. Either way:
 * one journal line, redacted (a URL in it may carry an RPC key; the keypair and the database URL
 * are never printed), and the `agent-down` page, at most once every 10 min across restarts. A
 * throw after the stop signal (a stop by hand whose last heartbeat or close failed) writes the
 * line only.
 */
export async function agentMain(env: NodeJS.ProcessEnv, opts: MainOptions = {}): Promise<number> {
  let started = false
  try {
    return await runAgent(env, {
      ...opts,
      onStarted: () => {
        started = true
        opts.onStarted?.()
      },
    })
  } catch (err) {
    const phase = started ? 'run' : 'start'
    const message = errorSummary(err).message
    ;(opts.error ?? console.error)(agentDownLine(phase, message))
    // A stop by hand (the signal came) that ended on an error, such as its last heartbeat or the
    // close: the journal line is enough, the agent was meant to stop.
    if (started && opts.signal?.aborted) return 1
    const log = opts.log ?? createLogger(agentLogLevel(env), 'agent')
    await pageAgentDown(phase, message, { env, log, ...opts.down })
    return 1
  }
}
