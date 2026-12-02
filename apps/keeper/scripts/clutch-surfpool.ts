// Clutch Window measurements on a local chain (docs/clutch-window.md section 16, step 2). It
// drives the SHIPPED keeper code on a fresh chain: `depositReserve` (the deposit transaction with
// its guard swap), the halt bundle exactly as `Keeper.halt` sends it (`haltInstructions` on a
// TxSender, with `ClutchService.haltPlan`, `bundleDone`, `bundled` and `bundleFailed`), the split
// path, the watcher (`ClutchService.read` and `watch`, whose sends run on the `ClutchRunner`),
// `withdrawReserve` and the collector (`collectReserve` through the watcher, and
// `collectInstructions`). The DB is an in-memory PGlite with the real migrations
// (`@horagon/db/testing`), seeded with one game and market row per pool. Every transaction those
// paths sign goes through a recording Connection: its serialized size, the compute units it
// consumed (transaction meta), its token balance changes and, for a refusal, the program and
// error code. A refusal caught in simulation (TxSender simulates first) is then landed with
// skipPreflight, so its code and compute units come from a confirmed transaction too.
//
// Why a keeper script and not a file in tests/integration: that suite's package depends on the
// SDK only (no @horagon/db, no keeper code), and scripts/program-it.sh runs all of its files on
// one chain whose Config belongs to program.test.ts. This run needs a chain of its own, whose
// Config names the throwaway admin as the attestor (the keeper wallet is the attestor).
//
// How to run (a FRESH chain: no Config yet, clock never moved):
//   1. A throwaway admin key on this machine (it prints the public key, nothing else):
//        pnpm --filter @horagon/keeper exec tsx scripts/clutch-surfpool.ts keygen <abs path.json>
//   2. On the Linux host, in a work directory with scripts/clutch-surfnet.sh and a horagon.so:
//        bash -l clutch-surfnet.sh start <that public key> <horagon.so>
//      and a tunnel from here: ssh -N -L 8899:127.0.0.1:8899 -L 8900:127.0.0.1:8900 <alias>
//   3. Here, after pnpm turbo run build --filter=@horagon/keeper... (the SDK's dist):
//        HORAGON_IT_RPC=http://127.0.0.1:8899 HORAGON_IT_ADMIN=<abs path.json> \
//          pnpm --filter @horagon/keeper exec tsx scripts/clutch-surfpool.ts
//      (about 15 minutes; Surfpool confirms a transaction every few seconds).
//      CLUTCH_DEPOSIT_CU / CLUTCH_WITHDRAW_CU replace the limit of the shipped deposit and
//      withdraw transactions (runs 1-4 raised the old 400,000 CU this way); with neither, every
//      budget is the shipped one. The watcher passes of L and O always run at the shipped budget.
//   4. bash -l clutch-surfnet.sh stop on the host, then close the tunnel.
// Writes spikes/results/clutch-surfpool-<iso>.json and prints a compact table. The RPC must be a
// local address: nothing is ever sent to devnet.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type ClutchRow,
  type Db,
  getClutch,
  getGame,
  upsertMarket,
  upsertScheduledGames,
} from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import {
  buildClaimLpResidualsIx,
  buildTradeTransaction,
  CREATE_MARKET_COMPUTE_UNITS,
  decodeLpPosition,
  decodeMarketAccount,
  errorSummary,
  failedProgramError,
  HEAVY_IX_COMPUTE_UNITS,
  HORAGON_PROGRAM_ID,
  HoragonProgram,
  horagonInstructionName,
  LIGHT_IX_COMPUTE_UNITS,
  liveMarket,
  lpPositionAddress,
  type MarketAccount,
  marketIdFor,
  marketName,
  PM_AMM_ERROR_NAMES,
  PM_AMM_PROGRAM_ID,
  PROTOCOL_DAO,
  pmAmmInstructionName,
  quoteSwap,
  type SwapDirection,
  toPoolState,
  tradeAtas,
} from '@horagon/sdk'
import { rescaleReserves } from '@horagon/sdk/math'
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  getAssociatedTokenAddressSync,
  mintTo,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  type SendOptions,
  type SimulateTransactionConfig,
  SYSVAR_CLOCK_PUBKEY,
  SystemProgram,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  type VersionedTransactionResponse,
} from '@solana/web3.js'
import pino from 'pino'
import type { Alerter } from '../src/alerts'
import { ataOf, tokenAmount } from '../src/clutch/chain'
import { collectInstructions } from '../src/clutch/collect'
import { DEFAULT_CLUTCH_SETTINGS } from '../src/clutch/config'
import { haltInstructions, reserveWithdrawInstructions } from '../src/clutch/halt-bundle'
import { type PushJob, PushQueue } from '../src/clutch/push'
import {
  DEPOSIT_COMPUTE_UNITS,
  type DepositJob,
  depositInstructions,
  depositReserve,
  USDC,
  WITHDRAW_COMPUTE_UNITS,
  withdrawReserve,
} from '../src/clutch/reserve'
import { ClutchRunner } from '../src/clutch/runner'
import { ClutchService, type ClutchServiceDeps } from '../src/clutch/service'
import { loadKeypair, REPO_DIR } from '../src/config'
import { base58, ProgramFailure, TxSender } from '../src/executor'
import type { GameState } from '../src/planner'
import { KEEPER_MIN_LAMPORTS, topUpTarget } from '../src/treasury'

const LOCAL_RPC = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/
const SEED = 1_000n * USDC
const DISPUTE_WINDOW_SECS = 60
/** The keeper's defaults (config.ts PRIORITY_MICROLAMPORTS, HALT_PRIORITY_MICROLAMPORTS). */
const PRIORITY = { normal: 10_000, halt: 200_000 }
const MAX_TX_BYTES = 1_232
const MAX_TX_CU = 1_400_000
const AWAY = 'NYK'
/** The deposit band markets of the follow-up run, by YES price. */
const BAND: ReadonlyArray<[string, number]> = [
  ['P35', 0.35],
  ['P40', 0.4],
  ['P45', 0.45],
  ['P55', 0.55],
  ['P60', 0.6],
  ['P65', 0.65],
]
const HOME = 'BOS'

// ---------------------------------------------------------------------------------------------
// Recording: every transaction a shipped sender simulates and sends.

interface Seen {
  signature: string
  raw: Uint8Array
  ixs: string[]
  keys: string[]
  limit: number | null
  simUnits: number | null
  simErr: unknown
  simLogs: string[]
  sent: boolean
}

interface ErrorInfo {
  program: string
  code: number | null
  name: string | null
  ixIndex: number | null
  ix: string | null
  raw: string
}

interface TxRecord {
  market: string | null
  ixs: string[]
  signature: string
  /** sender: sent by the shipped sender; landed: refused in simulation, then landed here. */
  via: 'sender' | 'landed' | 'simulation-only'
  ok: boolean
  error: ErrorInfo | null
  computeUnits: number | null
  computeLimit: number | null
  sizeBytes: number
  feeLamports: number | null
  /** "<owner> <mint>": raw post - pre, non-zero only. */
  deltas: Record<string, string>
  /** Compute units per top-level instruction, from the logs ("<index>:<ix>"). */
  ixUnits: Record<string, number>
}

interface Thrown {
  kind: string
  message: string
  program?: string
  code?: number | null
  name?: string | null
}

interface StepRecord {
  scenario: string
  step: string
  outcome: unknown
  thrown: Thrown | null
  txs: TxRecord[]
}

const labels = new Map<string, string>()
const label = (key: string | undefined) => (key ? (labels.get(key) ?? key.slice(0, 8)) : '?')

function describeIx(programId: PublicKey, data: Uint8Array): string {
  if (programId.equals(ComputeBudgetProgram.programId)) {
    return data[0] === 2 ? 'cu-limit' : data[0] === 3 ? 'cu-price' : 'compute-budget'
  }
  if (programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) return 'ata'
  if (programId.equals(TOKEN_PROGRAM_ID)) return 'token'
  if (programId.equals(PM_AMM_PROGRAM_ID)) return `pm-amm:${pmAmmInstructionName(data) ?? '?'}`
  if (programId.equals(HORAGON_PROGRAM_ID)) return `horagon:${horagonInstructionName(data) ?? '?'}`
  return programId.toBase58().slice(0, 8)
}

/** Units per top-level instruction: the "consumed" line of each depth-1 invoke, in order. */
function unitsPerIx(logLines: readonly string[], ixs: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {}
  const stack: number[] = []
  let top = -1
  for (const line of logLines) {
    const inv = /^Program \S+ invoke \[(\d+)\]$/.exec(line)
    if (inv) {
      const depth = Number(inv[1])
      if (depth === 1) top++
      stack.push(depth)
      continue
    }
    const used = /^Program \S+ consumed (\d+) of \d+ compute units$/.exec(line)
    if (used && stack[stack.length - 1] === 1) out[`${top}:${ixs[top] ?? '?'}`] = Number(used[1])
    if (/^Program \S+ (success|failed)/.test(line)) stack.pop()
  }
  return out
}

function inspect(tx: VersionedTransaction) {
  const keys = tx.message.staticAccountKeys
  let limit: number | null = null
  const ixs: string[] = []
  for (const ix of tx.message.compiledInstructions) {
    const programId = keys[ix.programIdIndex] as PublicKey
    if (programId.equals(ComputeBudgetProgram.programId) && ix.data[0] === 2) {
      limit = Buffer.from(ix.data).readUInt32LE(1)
    }
    ixs.push(describeIx(programId, ix.data))
  }
  return { ixs, limit, keys: keys.map((k) => k.toBase58()) }
}

class Recorder {
  readonly seen: Seen[] = []

  /** The Connection the shipped senders use: records each simulation and each send. */
  wrap(conn: Connection): Connection {
    const seen = this.seen
    return new Proxy(conn, {
      get(target, prop) {
        if (prop === 'simulateTransaction') {
          return async (tx: VersionedTransaction, config?: SimulateTransactionConfig) => {
            const res = await target.simulateTransaction(tx, config)
            seen.push({
              signature: base58(tx.signatures[0] as Uint8Array),
              raw: tx.serialize(),
              ...inspect(tx),
              simUnits: res.value.unitsConsumed ?? null,
              simErr: res.value.err,
              simLogs: res.value.logs ?? [],
              sent: false,
            })
            return res
          }
        }
        if (prop === 'sendRawTransaction') {
          return async (raw: Uint8Array, opts?: SendOptions) => {
            const sig = await target.sendRawTransaction(raw, opts)
            const s = seen.find((x) => x.signature === sig)
            if (s) s.sent = true
            return sig
          }
        }
        const v = Reflect.get(target, prop, target) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Setup.

function keygen(path: string | undefined): void {
  if (!path) throw new Error('usage: clutch-surfpool.ts keygen <path.json>')
  const k = Keypair.generate()
  // 'wx': never overwrite a key.
  writeFileSync(path, JSON.stringify(Array.from(k.secretKey)), { flag: 'wx', mode: 0o600 })
  console.log(k.publicKey.toBase58())
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const nowSecs = () => Math.floor(Date.now() / 1000)
const stringify = (v: unknown) =>
  JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2)

interface Mkt {
  label: string
  purpose: string
  externalId: string
  gameId: string
  marketId: bigint
  endTs: number
  market: PublicKey
  yesMint: PublicKey
  noMint: PublicKey
}

async function main(): Promise<void> {
  const rpc = process.env.HORAGON_IT_RPC ?? 'http://127.0.0.1:8899'
  if (!LOCAL_RPC.test(rpc)) throw new Error(`a local RPC only, not ${rpc}`)
  const adminPath = process.env.HORAGON_IT_ADMIN
  if (!adminPath) throw new Error('HORAGON_IT_ADMIN: the throwaway admin keypair path (keygen)')
  const startedAt = new Date()
  const conn = new Connection(rpc, 'confirmed')
  const rec = new Recorder()
  const rconn = rec.wrap(conn)

  // The admin is the program's upgrade authority on this chain, and the Config's attestor: the
  // keeper wallet that signs halts and owns the reserve.
  const admin = loadKeypair(adminPath)
  const guardian = Keypair.generate()
  const trader = Keypair.generate()

  const logs: Array<Record<string, unknown>> = []
  const log = pino(
    { level: 'info', base: null },
    {
      write(line: string) {
        const entry = JSON.parse(line) as Record<string, unknown>
        logs.push(entry)
        if ((entry.level as number) >= 40) console.warn(`  log: ${entry.msg} ${line.slice(0, 300)}`)
      },
    },
  )
  const alerts: Array<{ key: string; text: string }> = []
  const alerter: Alerter = {
    send: async (key, text) => {
      alerts.push({ key, text })
      return true
    },
  }

  async function confirm(sig: string): Promise<void> {
    for (let i = 0; i < 120; i++) {
      const s = (await conn.getSignatureStatuses([sig])).value[0]
      if (s?.err) throw new Error(`${sig} failed: ${JSON.stringify(s.err)}`)
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized'))
        return
      await sleep(250)
    }
    throw new Error(`${sig} not confirmed after 30 s`)
  }

  /** Driver transactions (setup, trades, propose, finalize): not part of the measurements. */
  async function sendSetup(
    ixs: TransactionInstruction[],
    payer: Keypair,
    others: Keypair[] = [],
    units = 400_000,
  ): Promise<string> {
    const { blockhash } = await conn.getLatestBlockhash('confirmed')
    const msg = new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: blockhash,
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...ixs],
    }).compileToV0Message()
    const tx = new VersionedTransaction(msg)
    tx.sign([payer, ...others])
    const sig = await conn.sendTransaction(tx)
    await confirm(sig)
    return sig
  }

  async function chainTime(): Promise<number> {
    const info = await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY, 'confirmed')
    if (!info) throw new Error('no Clock sysvar')
    return Number(info.data.readBigInt64LE(32))
  }

  /** surfnet_timeTravel takes milliseconds; the Clock is checked rather than the call trusted. */
  async function travelTo(unixSecs: number): Promise<void> {
    if ((await chainTime()) >= unixSecs) return
    const res = await fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'surfnet_timeTravel',
        params: [{ absoluteTimestamp: unixSecs * 1000 }],
      }),
    })
    const body = (await res.json()) as { error?: unknown }
    if (body.error) throw new Error(`surfnet_timeTravel: ${JSON.stringify(body.error)}`)
    for (let i = 0; i < 40 && (await chainTime()) < unixSecs; i++) await sleep(250)
    if ((await chainTime()) < unixSecs) throw new Error(`the Clock did not reach ${unixSecs}`)
  }

  for (const [k, sol] of [
    [admin, 200],
    [trader, 50],
    [guardian, 2],
  ] as const) {
    await confirm(await conn.requestAirdrop(k.publicKey, sol * 1e9))
  }
  if (await new HoragonProgram({ collateralMint: PublicKey.default }).fetchConfig(conn)) {
    throw new Error('Config already exists: start a fresh chain (clutch-surfnet.sh stop, start)')
  }
  const mint = await createMint(conn, admin, admin.publicKey, null, 6)
  const program = new HoragonProgram({ collateralMint: mint })
  labels.set(admin.publicKey.toBase58(), 'attestor')
  labels.set(trader.publicKey.toBase58(), 'trader')
  labels.set(guardian.publicKey.toBase58(), 'guardian')
  labels.set(program.authority.toBase58(), 'authority')
  labels.set(PROTOCOL_DAO.toBase58(), 'protocol-dao')
  labels.set(mint.toBase58(), 'mUSDC')

  const ata = (owner: PublicKey) =>
    createAssociatedTokenAccountIdempotentInstruction(
      admin.publicKey,
      getAssociatedTokenAddressSync(mint, owner, true),
      owner,
      mint,
    )
  await sendSetup(
    [
      // The Authority PDA pays the rent of every pm-AMM market it creates.
      SystemProgram.transfer({
        fromPubkey: admin.publicKey,
        toPubkey: program.authority,
        lamports: 3e9,
      }),
      ata(program.authority),
      ata(admin.publicKey),
      ata(trader.publicKey),
      // The swap fee account: on devnet it exists; the guard swap does not create it.
      ata(PROTOCOL_DAO),
    ],
    admin,
  )
  await mintTo(conn, admin, mint, program.treasury, admin, 50_000n * USDC)
  await mintTo(conn, admin, mint, ataOf(mint, trader.publicKey), admin, 5_000_000n * USDC)
  await mintTo(conn, admin, mint, ataOf(mint, admin.publicKey), admin, 60_000n * USDC)
  await sendSetup(
    [
      program.ix.initializeConfig({
        admin: admin.publicKey,
        attestor: admin.publicKey,
        guardians: [guardian.publicKey, PublicKey.default],
        disputeWindowSecs: DISPUTE_WINDOW_SECS,
      }),
    ],
    admin,
  )

  // The keeper's pieces, as main.ts builds them, on an in-memory DB.
  const dbh = await createTestDb()
  const db: Db = dbh.db
  const pushes: PushJob[] = []
  const pushQueue = new PushQueue({ db, log, alerts: alerter, send: null })
  const enqueue = pushQueue.enqueue.bind(pushQueue)
  pushQueue.enqueue = (job: PushJob) => {
    pushes.push(job)
    enqueue(job)
  }
  const mainSender = new TxSender({ connections: [rconn], payer: admin, log, alerts: alerter })
  const clutchSender = new TxSender({
    connections: [rconn],
    payer: admin,
    log,
    alerts: alerter,
    maxAttempts: 3,
  })
  // Budget overrides (CLUTCH_DEPOSIT_CU, CLUTCH_WITHDRAW_CU): the shipped 400,000 CU ran out in the
  // first run, so later runs raise the limit of the shipped transactions, unchanged otherwise, to
  // measure what they consume. Each override is written to the results.
  const overrides = {
    depositCu: Number(process.env.CLUTCH_DEPOSIT_CU ?? '') || null,
    withdrawCu: Number(process.env.CLUTCH_WITHDRAW_CU ?? '') || null,
  }
  const shippedSend = clutchSender.send.bind(clutchSender)
  clutchSender.send = (spec) => {
    if (
      overrides.depositCu &&
      spec.label.startsWith('clutch-deposit') &&
      spec.computeUnits === DEPOSIT_COMPUTE_UNITS
    )
      return shippedSend({ ...spec, computeUnits: overrides.depositCu })
    if (
      overrides.withdrawCu &&
      spec.label.startsWith('clutch-withdraw') &&
      spec.computeUnits === WITHDRAW_COMPUTE_UNITS
    )
      return shippedSend({ ...spec, computeUnits: overrides.withdrawCu })
    return shippedSend(spec)
  }
  const runner = new ClutchRunner(log)
  const deps: ClutchServiceDeps = {
    db,
    sender: clutchSender,
    program,
    attestor: admin,
    alerts: alerter,
    log,
    now: nowSecs,
    priority: PRIORITY,
    settings: DEFAULT_CLUTCH_SETTINGS,
    push: pushQueue,
    upcomingSeeds: async () => [],
    topUpTarget,
    minLamports: KEEPER_MIN_LAMPORTS,
    mode: 'on',
    runner,
    readFlag: async () => true,
  }
  const svc = new ClutchService(deps)
  const amount = BigInt(DEFAULT_CLUTCH_SETTINGS.amountUsdc) * USDC
  const guard = BigInt(DEFAULT_CLUTCH_SETTINGS.guardSwapUsdc) * USDC

  // ------------------------------------------------------------------------------------------
  // Steps: a shipped call, then every transaction it signed, settled and measured.

  const steps: StepRecord[] = []
  const observations: Record<string, unknown> = {}
  const marketByKey = new Map<string, string>()

  async function waitTx(sig: string): Promise<VersionedTransactionResponse | null> {
    for (let i = 0; i < 60; i++) {
      const tx = await conn.getTransaction(sig, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      })
      if (tx?.meta) return tx
      await sleep(500)
    }
    return null
  }

  function errorInfo(err: unknown, logLines: string[], ixs: string[]): ErrorInfo {
    const f = failedProgramError(logLines, HORAGON_PROGRAM_ID)
    let ixIndex: number | null = null
    let custom: number | null = null
    if (err && typeof err === 'object' && 'InstructionError' in err) {
      const [i, d] = (err as { InstructionError: [number, unknown] }).InstructionError
      ixIndex = i
      if (d && typeof d === 'object' && 'Custom' in d) custom = (d as { Custom: number }).Custom
    }
    const code = f?.code ?? custom
    const name =
      f?.name ?? (f?.program === 'pm-amm' && code !== null ? PM_AMM_ERROR_NAMES[code] : undefined)
    return {
      program: f?.program ?? (custom === null ? 'runtime' : 'unknown'),
      code,
      name: name ?? null,
      ixIndex,
      ix: ixIndex !== null ? (ixs[ixIndex] ?? null) : null,
      raw: JSON.stringify(err),
    }
  }

  function deltasOf(tx: VersionedTransactionResponse): Record<string, string> {
    const m = new Map<string, bigint>()
    type B = { owner?: string; mint: string; uiTokenAmount: { amount: string } }
    const add = (list: readonly B[] | null | undefined, sign: bigint) => {
      for (const b of list ?? []) {
        const key = `${label(b.owner)} ${label(b.mint)}`
        m.set(key, (m.get(key) ?? 0n) + sign * BigInt(b.uiTokenAmount.amount))
      }
    }
    add(tx.meta?.preTokenBalances, -1n)
    add(tx.meta?.postTokenBalances, 1n)
    return Object.fromEntries([...m].filter(([, v]) => v !== 0n).map(([k, v]) => [k, v.toString()]))
  }

  async function settle(s: Seen): Promise<TxRecord> {
    const market = s.keys.map((k) => marketByKey.get(k)).find((x) => x !== undefined) ?? null
    const base = {
      market,
      ixs: s.ixs,
      signature: s.signature,
      computeLimit: s.limit,
      sizeBytes: s.raw.length,
    }
    let via: TxRecord['via'] = 'sender'
    if (!s.sent) {
      via = 'simulation-only'
      if (s.simErr !== null) {
        try {
          await conn.sendRawTransaction(s.raw, { skipPreflight: true, maxRetries: 5 })
          via = 'landed'
        } catch (err) {
          console.warn(`  could not land ${s.signature}: ${errorSummary(err).message}`)
        }
      }
    }
    const tx = via === 'simulation-only' ? null : await waitTx(s.signature)
    if (!tx?.meta) {
      return {
        ...base,
        via: 'simulation-only',
        ok: s.simErr === null && s.sent,
        error: s.simErr === null ? null : errorInfo(s.simErr, s.simLogs, s.ixs),
        computeUnits: s.simUnits,
        feeLamports: null,
        deltas: {},
        ixUnits: unitsPerIx(s.simLogs, s.ixs),
      }
    }
    return {
      ...base,
      via,
      ok: tx.meta.err === null,
      error: tx.meta.err === null ? null : errorInfo(tx.meta.err, tx.meta.logMessages ?? [], s.ixs),
      computeUnits: tx.meta.computeUnitsConsumed ?? null,
      feeLamports: tx.meta.fee,
      deltas: deltasOf(tx),
      ixUnits: unitsPerIx(tx.meta.logMessages ?? [], s.ixs),
    }
  }

  function thrownOf(err: unknown): Thrown {
    if (err instanceof ProgramFailure) {
      return {
        kind: 'ProgramFailure',
        message: err.message,
        program: err.program,
        code: err.code,
        name: err.errorName ?? null,
      }
    }
    return {
      kind: (err as Error)?.constructor?.name ?? 'Error',
      message: errorSummary(err).message,
    }
  }

  function txLine(t: TxRecord): string {
    const ixs = t.ixs.filter((x) => !x.startsWith('cu-')).join(',')
    const result = t.ok
      ? 'ok'
      : `${t.error?.program ?? '?'} ${t.error?.code ?? ''} ${t.error?.name ?? ''}`.trim()
    const cu = `${t.computeUnits ?? '?'}/${t.computeLimit ?? '?'} CU`
    return `${result.padEnd(30)} ${cu.padEnd(20)} ${`${t.sizeBytes} B`.padEnd(7)} ${t.via.padEnd(8)} ${ixs}`
  }

  async function step<T>(scenario: string, name: string, fn: () => Promise<T>): Promise<T | null> {
    const from = rec.seen.length
    let value: T | null = null
    let thrown: Thrown | null = null
    try {
      value = await fn()
    } catch (err) {
      thrown = thrownOf(err)
    }
    await runner.idle()
    const txs: TxRecord[] = []
    for (const s of rec.seen.slice(from)) txs.push(await settle(s))
    const outcome = value === undefined ? null : value
    steps.push({ scenario, step: name, outcome, thrown, txs })
    const head = `${scenario.padEnd(4)} ${name}`
    const tail = thrown
      ? ` -> threw ${thrown.kind}${thrown.code !== undefined ? ` ${thrown.program} ${thrown.code} ${thrown.name ?? ''}` : `: ${thrown.message}`}`
      : outcome !== null && typeof outcome !== 'object'
        ? ` -> ${String(outcome)}`
        : ''
    console.log(`${head}${tail}`)
    for (const t of txs) console.log(`       ${t.market ?? '-'} ${txLine(t)}`)
    return value
  }

  // ------------------------------------------------------------------------------------------
  // Markets and reads.

  const tag = (Date.now() % 36 ** 6).toString(36)
  const gameDate = new Date().toISOString().slice(0, 10)

  async function openMarket(
    labelText: string,
    purpose: string,
    endTs: number,
    seed = SEED,
  ): Promise<Mkt> {
    const externalId = `c${tag}${labelText.toLowerCase()}`
    const marketId = await marketIdFor('NBA', externalId, 0)
    await sendSetup(
      [
        program.ix.createGameMarket({
          attestor: admin.publicKey,
          marketId,
          kind: 0,
          league: 'NBA',
          externalGameId: externalId,
          home: HOME,
          away: AWAY,
          scheduledTipoff: endTs - 7_800,
          endTs,
          name: marketName({ league: 'NBA', away: AWAY, home: HOME, gameDate, kind: 0 }),
          initialPriceBps: 5_000,
          seedAmount: seed,
        }),
      ],
      admin,
      [],
      CREATE_MARKET_COMPUTE_UNITS,
    )
    const a = program.addresses(marketId)
    const gameId = `nba-${externalId}`
    await upsertScheduledGames(db, [
      {
        id: gameId,
        league: 'NBA',
        externalId,
        gameDate,
        home: HOME,
        away: AWAY,
        scheduledTipoff: new Date((endTs - 7_800) * 1000),
        status: 'live',
        p0: 0.5,
      },
    ])
    await upsertMarket(db, {
      pubkey: a.market.toBase58(),
      gameId,
      kind: 0,
      marketId: marketId.toString(),
      gameMarketPda: a.gameMarket.toBase58(),
      yesMint: a.yesMint.toBase58(),
      noMint: a.noMint.toBase58(),
      initialPriceBps: 5_000,
      endTs: new Date(endTs * 1000),
      seedAmount: seed,
      status: 'open',
    })
    labels.set(a.yesMint.toBase58(), `YES:${labelText}`)
    labels.set(a.noMint.toBase58(), `NO:${labelText}`)
    labels.set(a.market.toBase58(), `market:${labelText}`)
    marketByKey.set(a.market.toBase58(), labelText)
    return {
      label: labelText,
      purpose,
      externalId,
      gameId,
      marketId,
      endTs,
      market: a.market,
      yesMint: a.yesMint,
      noMint: a.noMint,
    }
  }

  async function poolAt(m: Mkt): Promise<{ pool: MarketAccount; t: number }> {
    const [info, clock] = await conn.getMultipleAccountsInfo(
      [m.market, SYSVAR_CLOCK_PUBKEY],
      'confirmed',
    )
    if (!info || !clock) throw new Error(`market ${m.label} unread`)
    return { pool: decodeMarketAccount(info), t: Number(clock.data.readBigInt64LE(32)) }
  }

  const priceOf = async (m: Mkt) => {
    const { pool, t } = await poolAt(m)
    return liveMarket(pool, t).price
  }

  async function lpOf(m: Mkt, owner = admin.publicKey) {
    const info = await conn.getAccountInfo(lpPositionAddress(m.market, owner), 'confirmed')
    if (!info) return null
    const lp = decodeLpPosition(info.data)
    return {
      shares: lp.shares,
      collateralDeposited: lp.collateralDeposited,
      excessYes: lp.excessYes,
      excessNo: lp.excessNo,
    }
  }

  /** The pool, the reserve's LpPosition and the attestor's tokens of this market, now. */
  async function snapshot(m: Mkt) {
    const { pool, t } = await poolAt(m)
    const me = admin.publicKey
    const [u, y, n] = await conn.getMultipleAccountsInfo(
      [ataOf(mint, me), ataOf(m.yesMint, me), ataOf(m.noMint, me)],
      'confirmed',
    )
    const ps = toPoolState(pool)
    const r = rescaleReserves(ps, t)
    return {
      chainTime: t,
      yesPrice: liveMarket(pool, t).price,
      totalLpShares: pool.totalLpShares,
      reserveYesAtT: r.x,
      reserveNoAtT: r.y,
      unclaimedExcessYes: pool.unclaimedExcessYes,
      unclaimedExcessNo: pool.unclaimedExcessNo,
      resolved: pool.resolved,
      winningSide: pool.winningSide,
      reserveLp: await lpOf(m),
      attestor: {
        mUSDC: tokenAmount(u ?? null),
        yes: tokenAmount(y ?? null),
        no: tokenAmount(n ?? null),
      },
    }
  }

  async function swap(m: Mkt, direction: SwapDirection, amountIn: bigint): Promise<string> {
    const { blockhash } = await conn.getLatestBlockhash('confirmed')
    const p = { user: trader.publicKey, market: m.market, collateralMint: mint }
    const keys = { ...p, authority: program.authority }
    const tx = buildTradeTransaction({
      feePayer: trader.publicKey,
      recentBlockhash: blockhash,
      swap: { ...keys, direction, amountIn, minOut: 0n },
      createAtas: tradeAtas(keys),
      computeUnits: MAX_TX_CU,
    })
    tx.sign([trader])
    const sig = await conn.sendTransaction(tx)
    await confirm(sig)
    return sig
  }

  /** Trader swaps until the YES price is within 0.004 of `target` (quoted, then checked). */
  async function moveTo(m: Mkt, target: number): Promise<number | null> {
    for (let i = 0; i < 12; i++) {
      const { pool, t } = await poolAt(m)
      const p = liveMarket(pool, t).price
      if (p === null) throw new Error(`market ${m.label} has no price`)
      if (Math.abs(p - target) <= 0.004) return p
      const direction: SwapDirection = target > p ? 'usdcToYes' : 'usdcToNo'
      const ps = toPoolState(pool)
      const after = (amountIn: bigint) => {
        try {
          return quoteSwap({ pool: ps, direction, amountIn, now: t + 3 }).priceAfter
        } catch {
          return null
        }
      }
      let lo = USDC / 10n
      let hi = 4_000_000n * USDC
      while (hi > lo && after(hi) === null) hi /= 2n
      for (let k = 0; k < 80 && hi - lo > USDC / 100n; k++) {
        const mid = (lo + hi) / 2n
        const pa = after(mid)
        const past = pa === null || (direction === 'usdcToYes' ? pa >= target : pa <= target)
        if (past) hi = mid
        else lo = mid
      }
      let size = (lo + hi) / 2n
      for (let tries = 0; ; tries++) {
        try {
          await swap(m, direction, size)
          break
        } catch (err) {
          if (tries >= 3) throw err
          size /= 2n
        }
      }
    }
    return priceOf(m)
  }

  async function stateOf(m: Mkt): Promise<GameState> {
    const g = await getGame(db, m.gameId)
    if (!g) throw new Error(`no game row ${m.gameId}`)
    return {
      game: g,
      market: g.markets.find((x) => x.kind === 0) ?? null,
      onchain: await program.fetchGameMarket(conn, m.marketId),
      feed: null,
      feedSeenAt: nowSecs(),
      finalSince: null,
      draft: null,
    }
  }

  const job = (m: Mkt, price: number | null): DepositJob => ({
    gameId: m.gameId,
    away: AWAY,
    home: HOME,
    marketId: m.marketId,
    endTs: m.endTs,
    mode: 'on',
    trigger: { period: 4, clockSecs: 180, homeScore: 101, awayScore: 99, price: price ?? 0.5 },
    feedSeenAt: nowSecs,
  })

  const deposit = async (m: Mkt) => {
    const price = await priceOf(m)
    observations[`${m.label}.priceAtDeposit`] = price
    return step(m.label, `depositReserve at YES ${price?.toFixed(3)}`, () =>
      depositReserve(deps, job(m, price)),
    )
  }

  const withdrawJob = (m: Mkt, path: 'watcher' | 'horn' | 'split' | 'late', halted: boolean) =>
    withdrawReserve(deps, { gameId: m.gameId, marketId: m.marketId, endTs: m.endTs, path, halted })

  /** The plain halt, as Keeper.halt sends it when there is no reserve to bundle. */
  const plainHalt = (m: Mkt, rule: string) =>
    mainSender.send({
      label: `halt ${m.gameId} (${rule})`,
      instructions: program.ix.halt(
        { signer: admin.publicKey, marketId: m.marketId },
        admin.publicKey,
      ),
      computeUnits: HEAVY_IX_COMPUTE_UNITS,
      priorityMicroLamports: PRIORITY.halt,
      isDone: async () => {
        const gm = await program.fetchGameMarket(conn, m.marketId)
        return gm !== null && gm.status !== 'open'
      },
    })

  /**
   * Keeper.halt (tick.ts) line for line, with the tick's clutch read first: the bundle decided
   * by ClutchService.haltPlan, sent on the main sender at 1,400,000 CU, then `bundled`; on a
   * ProgramFailure, `bundleFailed` (the runner's split withdraw) and the plain halt. `staleBy`
   * adds shares to the bundled withdraw, the "stale stored shares" case of 5.2, to reach the
   * split path.
   */
  async function keeperHalt(m: Mkt, rule: string, staleBy = 0n): Promise<string> {
    const s = await stateOf(m)
    await svc.read([s])
    const plan = await svc.haltPlan(s, m.marketId)
    observations[`${m.label}.haltPlan`] = plan.reserve
    if (plan.reserve) {
      const reserve = { ...plan.reserve, shares: plan.reserve.shares + staleBy }
      try {
        const res = await mainSender.send({
          label: `halt ${m.gameId} (${rule})`,
          instructions: haltInstructions({
            program,
            signer: admin.publicKey,
            payer: admin.publicKey,
            marketId: m.marketId,
            reserve,
          }),
          computeUnits: HEAVY_IX_COMPUTE_UNITS,
          priorityMicroLamports: PRIORITY.halt,
          isDone: () => svc.bundleDone(m.marketId, plan.row),
        })
        await svc.bundled(m.marketId, res)
        return 'bundled'
      } catch (err) {
        if (!(err instanceof ProgramFailure)) throw err
        observations[`${m.label}.bundleFailure`] = thrownOf(err)
        if (!(await svc.bundleFailed(s, m.marketId, err))) return 'split, already halted'
      }
    }
    await plainHalt(m, rule)
    return plan.reserve ? 'split' : 'plain'
  }

  async function watchPass(ms: readonly Mkt[]): Promise<string> {
    const states = await Promise.all(ms.map(stateOf))
    await svc.read(states)
    await svc.watch(states, new Set())
    await runner.idle()
    return 'watched'
  }

  const row = (m: Mkt): Promise<ClutchRow | null> => getClutch(db, m.market.toBase58())

  /**
   * The standalone withdraw (reserveWithdrawInstructions with its ATAs, as withdrawReserve sends
   * it) simulated at 1,400,000 CU on the pool as it is now, with the reserve's real shares: what
   * the split path, the watcher or ops would consume at this price. Not sent.
   */
  async function simulate(ixs: TransactionInstruction[]) {
    const { blockhash } = await conn.getLatestBlockhash('confirmed')
    const all = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: MAX_TX_CU }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY.normal }),
      ...ixs,
    ]
    const msg = new TransactionMessage({
      payerKey: admin.publicKey,
      recentBlockhash: blockhash,
      instructions: all,
    }).compileToV0Message()
    const tx = new VersionedTransaction(msg)
    tx.sign([admin])
    const res = await conn.simulateTransaction(tx, { commitment: 'confirmed' })
    const names = all.map((ix) => describeIx(ix.programId, ix.data))
    return {
      units: res.value.unitsConsumed ?? null,
      err: res.value.err ?? null,
      bytes: tx.serialize().length,
      ixUnits: unitsPerIx(res.value.logs ?? [], names),
    }
  }

  /**
   * The shipped deposit transaction (depositInstructions) simulated at 1,400,000 CU on the pool
   * as it is now, whole and in parts (without the deposit; without the guard swap): where its
   * compute goes. Not sent.
   */
  async function simDeposit(m: Mkt) {
    const { pool, t } = await poolAt(m)
    const ixs = depositInstructions(deps, pool, amount, guard, t).instructions
    const name = (ix: TransactionInstruction) => describeIx(ix.programId, ix.data)
    return {
      yesPrice: liveMarket(pool, t).price,
      whole: await simulate(ixs),
      atasAndSwap: await simulate(ixs.filter((ix) => name(ix) !== 'pm-amm:depositLiquidity')),
      atasAndDeposit: await simulate(ixs.filter((ix) => name(ix) !== 'pm-amm:swap')),
    }
  }

  async function simWithdraw(m: Mkt) {
    const lp = await lpOf(m)
    if (!lp || lp.shares <= 0n) return null
    const { blockhash } = await conn.getLatestBlockhash('confirmed')
    const msg = new TransactionMessage({
      payerKey: admin.publicKey,
      recentBlockhash: blockhash,
      instructions: [
        ComputeBudgetProgram.setComputeUnitLimit({ units: MAX_TX_CU }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY.halt }),
        ...reserveWithdrawInstructions({
          program,
          marketId: m.marketId,
          reserve: { lp: admin.publicKey, shares: lp.shares },
          payer: admin.publicKey,
          withAtas: true,
        }),
      ],
    }).compileToV0Message()
    const tx = new VersionedTransaction(msg)
    tx.sign([admin])
    const res = await conn.simulateTransaction(tx, { commitment: 'confirmed' })
    return {
      yesPrice: await priceOf(m),
      units: res.value.unitsConsumed ?? null,
      err: res.value.err ?? null,
      bytes: tx.serialize().length,
    }
  }

  // ------------------------------------------------------------------------------------------
  // The run.

  const t0 = await chainTime()
  const endTs = t0 + 3_600
  const specs: Array<[string, string]> = [
    [
      'A',
      '(a) deposit at 0.5; (b) bundle at 0.5; (e) claim after a full withdraw; (a) guard on the emptied pool',
    ],
    ['B', '(b) deposit at 0.5, price to 0.02, bundle'],
    ['C', '(b) deposit at 0.5, price to 0.98, bundle'],
    ['D', '(c) split path: the bundle carries stale shares and fails'],
    ['E', '(d) plain halt from outside the keeper, then the watcher withdraws'],
    ['G', '(e) excess: deposit at 0.30, claim_lp_residuals twice, withdraw while open'],
    ['F1', '(e) withdraw after end_ts, before resolve'],
    ['F2', '(e) deposit at 0.70; the reserve stays in until after resolve'],
    ['H', "(e) after resolve: collect step 'residuals' tx, then the watcher"],
    ['I', '(a) the deposit tx after end_ts (no reserve)'],
    ['J', '(a) deposit at the band edge 0.10; standalone withdraw while open'],
    ['K', '(a) deposit at the band edge 0.90; standalone withdraw while open'],
    ['N', '(e) excess: deposit at 0.30, withdraw at once (no claim_lp_residuals first)'],
    [
      'L',
      '(d) deposit at 0.5, price to 0.02, plain halt from outside, watcher at the SHIPPED withdraw budget',
    ],
    // Follow-up scenarios (run 5): the deposit band, idle pools, the regular seed, extreme-price
    // split and watcher paths, a watcher withdraw past end_ts at 0.02, deposits and a bundle near
    // end_ts, and the collector's 'winnings after 6011' step.
    ...BAND.map(([l, p]): [string, string] => [
      l,
      `(a) deposit band: deposit at ${p.toFixed(2)}, idle withdraw while open`,
    ]),
    [
      'T',
      '(a) idle pool at 0.40, no reserve: the deposit simulated fresh, after 600 s, near end_ts',
    ],
    ['V', '(a) regular seed (300 mUSDC): deposit at 0.5'],
    ['V40', '(a) regular seed (300 mUSDC): deposit at 0.40'],
    ['S', '(c) split path at 0.02: deposit at 0.5, price to 0.02, bundle with stale shares'],
    ['O', '(d) deposit at 0.5, price to 0.98, plain halt from outside, watcher, then a trade'],
    ['R', '(d) deposit at 0.5, price to 0.02, no halt: the watcher withdraws past end_ts'],
    ['Y', '(b) deposit at 0.5, price to 0.02 early, bundle 400 s before end_ts'],
    ['X50', '(a) deposit at 0.5, 420 s before end_ts, pool idle since the start'],
    ['X40', '(a) deposit at 0.40, 420 s before end_ts, pool idle since the start'],
    ['X35', '(a) deposit at 0.35, 420 s before end_ts, pool idle since the start'],
    ['U', '(e) reserve kept through resolve; claim_lp_residuals alone, then the collector'],
  ]
  // F2, H and U keep their reserve through resolution: their end_ts is later, so the watcher pass
  // that withdraws R past end_ts (it acts on every unsettled row) leaves them in.
  const endLate = endTs + 300
  const late = new Set(['F2', 'H', 'U'])
  const regular = new Set(['V', 'V40'])
  const mk: Record<string, Mkt> = {}
  for (const [l, purpose] of specs)
    mk[l] = await openMarket(
      l,
      purpose,
      late.has(l) ? endLate : endTs,
      regular.has(l) ? 300n * USDC : SEED,
    )
  const all = Object.values(mk)
  const M = (l: string) => mk[l] as Mkt
  console.log(`chain time ${t0}, end_ts ${endTs}, ${all.length} markets created`)

  const result = {
    spike: 'clutch-surfpool',
    spec: 'docs/clutch-window.md section 16 step 2',
    startedAt: startedAt.toISOString(),
    finishedAt: '',
    chain: 'local: solana-test-validator (pm-AMM and Metaplex cloned from devnet) + Surfpool fork',
    soSha256: process.env.CLUTCH_SO_SHA256 ?? null,
    programs: { horagon: HORAGON_PROGRAM_ID.toBase58(), pmAmm: PM_AMM_PROGRAM_ID.toBase58() },
    limits: {
      txBytes: MAX_TX_BYTES,
      txCu: MAX_TX_CU,
      deposit: DEPOSIT_COMPUTE_UNITS,
      withdraw: WITHDRAW_COMPUTE_UNITS,
      heavy: HEAVY_IX_COMPUTE_UNITS,
    },
    settings: DEFAULT_CLUTCH_SETTINGS,
    overrides: {
      ...overrides,
      note: 'L: its watcher pass after the halt runs at the shipped WITHDRAW_COMPUTE_UNITS whatever the override',
    },
    markets: Object.fromEntries(
      all.map((m) => [
        m.label,
        { purpose: m.purpose, market: m.market.toBase58(), marketId: m.marketId, endTs: m.endTs },
      ]),
    ),
    steps,
    observations,
    answers: {} as Record<string, unknown>,
    finalRows: {} as Record<string, unknown>,
    alerts,
    pushes: pushes.map((p) => ({ gameId: p.gameId, market: p.market })),
    warnings: logs.filter((l) => (l.level as number) >= 40),
  }

  const out = join(REPO_DIR, 'spikes/results')
  const file = join(out, `clutch-surfpool-${startedAt.toISOString().replace(/[:.]/g, '-')}.json`)
  const save = () => {
    result.finishedAt = new Date().toISOString()
    result.warnings = logs.filter((l) => (l.level as number) >= 40)
    result.pushes = pushes.map((p) => ({ gameId: p.gameId, market: p.market }))
    mkdirSync(out, { recursive: true })
    writeFileSync(file, `${stringify(result)}\n`)
  }

  try {
    // Pools that move before their deposit: G to 0.30, F2 to 0.70.
    await step('G', 'trader moves YES to 0.30', () => moveTo(M('G'), 0.3))
    await step('F2', 'trader moves YES to 0.70', () => moveTo(M('F2'), 0.7))
    await step('J', 'trader moves YES to 0.10', () => moveTo(M('J'), 0.1))
    await step('K', 'trader moves YES to 0.90', () => moveTo(M('K'), 0.9))
    await step('N', 'trader moves YES to 0.30', () => moveTo(M('N'), 0.3))
    const moves: Array<[string, number]> = [
      ...BAND,
      ['T', 0.4],
      ['V40', 0.4],
      ['X40', 0.4],
      ['X35', 0.35],
    ]
    for (const [l, p] of moves)
      await step(l, `trader moves YES to ${p.toFixed(2)}`, () => moveTo(M(l), p))
    // (a) the deposit transaction on open pools: [cu x2, ATA x3, guard swap, deposit_liquidity].
    const extraDeposits = [...BAND.map(([l]) => l), 'V', 'V40', 'S', 'O', 'R', 'U', 'Y']
    for (const l of ['A', 'G', 'F2', 'J', 'K', ...BAND.map(([b]) => b), 'T', 'V', 'V40'])
      observations[`${l}.simDeposit`] = await simDeposit(M(l))
    for (const l of ['A', 'B', 'C', 'D', 'E', 'G', 'F1', 'F2', 'H', 'J', 'K', 'L', 'N'])
      await deposit(M(l))
    for (const l of extraDeposits) await deposit(M(l))
    for (const l of ['A', 'B', 'C', 'D', 'E', 'G', 'F1', 'F2', 'H', 'J', 'K', 'L', 'N'])
      observations[`${l}.afterDeposit`] = await snapshot(M(l))
    for (const l of extraDeposits) observations[`${l}.afterDeposit`] = await snapshot(M(l))
    // The band's standalone withdraw, simulated on the fresh pool (the real one runs idle below).
    for (const [l] of BAND) observations[`${l}.simWithdraw`] = await simWithdraw(M(l))
    // Y moves to 0.02 now and idles until its bundle near end_ts.
    await step('Y', 'trader moves YES to 0.02', () => moveTo(M('Y'), 0.02))
    // I's pool as a deposit would have read it before end_ts (the a3 case below).
    const poolI = await poolAt(M('I'))

    // The standalone withdraw at the band edges, for real, while open.
    for (const l of ['J', 'K']) {
      observations[`${l}.simWithdraw`] = await simWithdraw(M(l))
      await step(l, 'withdrawReserve while open (path watcher)', () =>
        withdrawJob(M(l), 'watcher', false),
      )
    }

    // (b) the bundle at 0.5, 0.02 and 0.98.
    const poolA = await poolAt(M('A'))
    observations['A.beforeHalt'] = await snapshot(M('A'))
    observations['A.simWithdraw'] = await simWithdraw(M('A'))
    await step('A', 'Keeper.halt with the reserve (YES about 0.5)', () =>
      keeperHalt(M('A'), 'final'),
    )
    observations['A.afterHalt'] = await snapshot(M('A'))
    await step('B', 'trader moves YES to 0.02', () => moveTo(M('B'), 0.02))
    observations['B.beforeHalt'] = await snapshot(M('B'))
    observations['B.simWithdraw'] = await simWithdraw(M('B'))
    await step('B', 'Keeper.halt with the reserve (YES about 0.02)', () =>
      keeperHalt(M('B'), 'final'),
    )
    observations['B.afterHalt'] = await snapshot(M('B'))
    await step('C', 'trader moves YES to 0.98', () => moveTo(M('C'), 0.98))
    observations['C.beforeHalt'] = await snapshot(M('C'))
    observations['C.simWithdraw'] = await simWithdraw(M('C'))
    await step('C', 'Keeper.halt with the reserve (YES about 0.98)', () =>
      keeperHalt(M('C'), 'final'),
    )
    observations['C.afterHalt'] = await snapshot(M('C'))

    // H3's worst case for size: a guardian pays and signs the halt, the attestor the withdraw.
    {
      const { blockhash } = await conn.getLatestBlockhash('confirmed')
      const msg = new TransactionMessage({
        payerKey: guardian.publicKey,
        recentBlockhash: blockhash,
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units: HEAVY_IX_COMPUTE_UNITS }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY.halt }),
          ...haltInstructions({
            program,
            signer: guardian.publicKey,
            payer: guardian.publicKey,
            marketId: M('F1').marketId,
            reserve: { lp: admin.publicKey, shares: 2n ** 100n },
          }),
        ],
      }).compileToV0Message()
      const tx = new VersionedTransaction(msg)
      tx.sign([guardian, admin])
      observations.twoSignerBundleBytes = tx.serialize().length
    }

    // (e) a full withdraw closed the LpPosition: claim_lp_residuals after it.
    await step('A', 'claim_lp_residuals after the bundle closed the LpPosition', () =>
      clutchSender.send({
        label: `claim residuals ${M('A').gameId}`,
        instructions: [buildClaimLpResidualsIx({ signer: admin.publicKey, market: M('A').market })],
        computeUnits: HEAVY_IX_COMPUTE_UNITS,
        priorityMicroLamports: PRIORITY.normal,
      }),
    )
    // (a) the deposit transaction, built from the pool read before the halt, on the emptied pool.
    await step('A', 'deposit tx (guard swap) on the emptied pool', () =>
      clutchSender.send({
        label: `clutch-deposit ${M('A').gameId}`,
        instructions: depositInstructions(deps, poolA.pool, amount, guard, poolA.t).instructions,
        computeUnits: DEPOSIT_COMPUTE_UNITS,
        priorityMicroLamports: PRIORITY.normal,
      }),
    )
    await step('A', 'depositReserve on the halted market (precheck)', () =>
      depositReserve(deps, job(M('A'), null)),
    )

    // (c) the split path.
    await step('D', 'Keeper.halt with stale shares (+1): split', () =>
      keeperHalt(M('D'), 'final', 1n),
    )
    observations['D.row'] = await row(M('D'))

    // (e) excess and claim_lp_residuals with nothing pending, on an open pool.
    observations['G.beforeClaim'] = await snapshot(M('G'))
    const claimG = () =>
      clutchSender.send({
        label: `claim residuals ${M('G').gameId}`,
        instructions: [buildClaimLpResidualsIx({ signer: admin.publicKey, market: M('G').market })],
        computeUnits: HEAVY_IX_COMPUTE_UNITS,
        priorityMicroLamports: PRIORITY.normal,
      })
    await step('G', 'claim_lp_residuals (shares held, open pool)', claimG)
    observations['G.afterClaim1'] = await snapshot(M('G'))
    await step('G', 'claim_lp_residuals again at once', claimG)
    observations['G.beforeWithdraw'] = await snapshot(M('G'))
    await step('G', 'withdrawReserve while open (path watcher)', () =>
      withdrawJob(M('G'), 'watcher', false),
    )
    observations['G.afterWithdraw'] = await snapshot(M('G'))

    // (e) N: the entry excess still in the LpPosition, then every share out.
    observations['N.beforeWithdraw'] = await snapshot(M('N'))
    await step('N', 'withdrawReserve while open, excess unclaimed (path watcher)', () =>
      withdrawJob(M('N'), 'watcher', false),
    )
    observations['N.afterWithdraw'] = await snapshot(M('N'))

    // (d) a halt from outside the keeper (H4), then the watcher: W2 withdraw, then W6 collect
    // (redeem_pair). Its extra batch also reads every other unsettled row (A, B, C, D, G).
    await step('E', 'plain halt from outside the keeper (H4)', () => plainHalt(M('E'), 'guardian'))
    observations['E.afterHalt'] = await snapshot(M('E'))
    await step('E', 'watcher pass 1 (W2 withdraw)', () => watchPass([M('E')]))
    observations['E.afterWatch1'] = await snapshot(M('E'))
    await step('*', 'watcher pass 2 (collect: redeem_pair)', () => watchPass([M('E')]))
    for (const l of ['A', 'B', 'C', 'D', 'E', 'G'])
      observations[`${l}.afterRedeem`] = await snapshot(M(l))

    // (d) at an extreme price: an outside halt at YES 0.02, then the watcher's withdraw at the
    // SHIPPED budget (any CLUTCH_WITHDRAW_CU override is off for this pass), then a trade.
    await step('L', 'trader moves YES to 0.02', () => moveTo(M('L'), 0.02))
    observations['L.simWithdrawBeforeHalt'] = await simWithdraw(M('L'))
    await step('L', 'plain halt from outside the keeper (H4) at YES 0.02', () =>
      plainHalt(M('L'), 'guardian'),
    )
    observations['L.afterHalt'] = await snapshot(M('L'))
    observations['L.simWithdrawAfterHalt'] = await simWithdraw(M('L'))
    {
      const saved = overrides.withdrawCu
      overrides.withdrawCu = null
      try {
        await step(
          'L',
          `watcher pass (W2 withdraw) at the shipped ${WITHDRAW_COMPUTE_UNITS} CU`,
          () => watchPass([M('L')]),
        )
      } finally {
        overrides.withdrawCu = saved
      }
    }
    observations['L.afterWatch'] = await snapshot(M('L'))
    observations['L.rowAfterWatch'] = await row(M('L'))
    await step('L', 'trader buys YES with 5 mUSDC on the halted market', () =>
      swap(M('L'), 'usdcToYes', 5n * USDC),
    )
    observations['L.afterTrade'] = await snapshot(M('L'))

    // (c) the split path at 0.02: the runner's withdraw races the plain halt at the shipped budget.
    await step('S', 'trader moves YES to 0.02', () => moveTo(M('S'), 0.02))
    observations['S.simWithdraw'] = await simWithdraw(M('S'))
    await step('S', 'Keeper.halt with stale shares (+1) at YES 0.02: split', () =>
      keeperHalt(M('S'), 'final', 1n),
    )
    observations['S.row'] = await row(M('S'))
    observations['S.afterHalt'] = await snapshot(M('S'))

    // (d) at 0.98: an outside halt, the watcher at the shipped budget, then a trade.
    await step('O', 'trader moves YES to 0.98', () => moveTo(M('O'), 0.98))
    observations['O.simWithdraw'] = await simWithdraw(M('O'))
    await step('O', 'plain halt from outside the keeper (H4) at YES 0.98', () =>
      plainHalt(M('O'), 'guardian'),
    )
    await step('O', `watcher pass (W2 withdraw) at the shipped ${WITHDRAW_COMPUTE_UNITS} CU`, () =>
      watchPass([M('O')]),
    )
    observations['O.rowAfterWatch'] = await row(M('O'))
    await step('O', 'trader buys NO with 5 mUSDC on the halted market', () =>
      swap(M('O'), 'usdcToNo', 5n * USDC),
    )
    observations['O.afterTrade'] = await snapshot(M('O'))

    // R moves to 0.02 now; nothing halts it before end_ts.
    await step('R', 'trader moves YES to 0.02', () => moveTo(M('R'), 0.02))

    // Idle pools: 600 s with no transaction on the band markets and T, then the deposit simulated
    // on T and the band's standalone withdraws for real (path watcher, while open).
    await travelTo((await chainTime()) + 600)
    observations['T.simDepositIdle600'] = await simDeposit(M('T'))
    for (const [l] of BAND) {
      observations[`${l}.simWithdrawIdle600`] = await simWithdraw(M(l))
      await step(l, 'withdrawReserve while open after 600 s idle (path watcher)', () =>
        withdrawJob(M(l), 'watcher', false),
      )
    }

    // Near end_ts: deposits on pools idle since the start, T simulated again, Y's bundle at 0.02.
    await travelTo(endTs - 420)
    observations.chainTimeNearEnd = await chainTime()
    observations['T.simDepositNearEnd'] = await simDeposit(M('T'))
    for (const l of ['X50', 'X40', 'X35']) {
      observations[`${l}.simDeposit`] = await simDeposit(M(l))
      await deposit(M(l))
      observations[`${l}.afterDeposit`] = await snapshot(M(l))
    }
    observations['Y.beforeHalt'] = await snapshot(M('Y'))
    observations['Y.simWithdraw'] = await simWithdraw(M('Y'))
    await step('Y', 'Keeper.halt with the reserve 400 s before end_ts (YES about 0.02)', () =>
      keeperHalt(M('Y'), 'final'),
    )
    observations['Y.afterHalt'] = await snapshot(M('Y'))

    // Past end_ts.
    await travelTo(endTs + 1)
    observations.chainTimeAfterEnd = await chainTime()
    await step('I', 'deposit tx (guard swap) after end_ts', () =>
      clutchSender.send({
        label: `clutch-deposit ${M('I').gameId}`,
        instructions: depositInstructions(deps, poolI.pool, amount, guard, poolI.t).instructions,
        computeUnits: DEPOSIT_COMPUTE_UNITS,
        priorityMicroLamports: PRIORITY.normal,
      }),
    )
    await step('I', 'depositReserve after end_ts (precheck)', () =>
      depositReserve(deps, job(M('I'), null)),
    )
    observations['F1.beforeWithdraw'] = await snapshot(M('F1'))
    await step('F1', 'withdrawReserve after end_ts, before resolve', () =>
      withdrawJob(M('F1'), 'watcher', false),
    )
    observations['F1.afterWithdraw'] = await snapshot(M('F1'))
    observations['F1.row'] = await row(M('F1'))

    // (d) past end_ts, before resolve: the watcher withdraws R (YES about 0.02) and every other
    // active row past its end_ts (the X markets); F2, H and U end later and stay in.
    observations['R.beforeWatch'] = await snapshot(M('R'))
    observations['R.simWithdraw'] = await simWithdraw(M('R'))
    await step('R', 'watcher pass past end_ts, before resolve (W2 withdraw)', () =>
      watchPass([M('R')]),
    )
    observations['R.row'] = await row(M('R'))
    observations['R.afterWatch'] = await snapshot(M('R'))
    await travelTo(endLate + 1)

    // Resolve every market: propose (YES for A, C, F1, F2, H; NO for the others), finalize.
    const yesWins = new Set(['A', 'C', 'F1', 'F2', 'H', 'U', 'X50'])
    for (const m of all) {
      await sendSetup(
        [
          program.ix.proposeResult({
            signer: admin.publicKey,
            marketId: m.marketId,
            outcome: yesWins.has(m.label) ? 'yes' : 'no',
            evidenceHash: createHash('sha256').update(m.externalId).digest(),
            evidenceUri: `https://horagon.invalid/api/v1/evidence/${m.gameId}/winner`,
          }),
        ],
        admin,
        [],
        LIGHT_IX_COMPUTE_UNITS,
      )
    }
    let proposedAt = 0
    for (const m of all) {
      const gm = await program.fetchGameMarket(conn, m.marketId)
      proposedAt = Math.max(proposedAt, gm?.proposedAt ?? 0)
    }
    await travelTo(proposedAt + DISPUTE_WINDOW_SECS + 1)
    for (const m of all) {
      await sendSetup([program.ix.finalize({ marketId: m.marketId })], admin, [], MAX_TX_CU)
    }
    for (const m of all) observations[`${m.label}.resolved`] = await snapshot(m)

    // (e) after resolve: H's collect step 'residuals' as one transaction, then nothing to claim.
    {
      const lpH = await lpOf(M('H'))
      await step('H', "collect tx, step 'residuals' (claim_lp_residuals + claim_winnings)", () =>
        clutchSender.send({
          label: `clutch-collect ${M('H').gameId}`,
          instructions: collectInstructions(
            deps,
            M('H').marketId,
            { lpShares: lpH?.shares ?? null },
            'residuals',
          ),
          computeUnits: HEAVY_IX_COMPUTE_UNITS,
          priorityMicroLamports: PRIORITY.normal,
        }),
      )
      observations['H.afterResidualsStep'] = await snapshot(M('H'))
      await step('H', 'claim_lp_residuals again after resolve (nothing pending)', () =>
        clutchSender.send({
          label: `claim residuals ${M('H').gameId}`,
          // claim_winnings closed the YES and NO ATAs: recreate them, as collectInstructions does.
          instructions: [
            ...[M('H').yesMint, M('H').noMint].map((x) =>
              createAssociatedTokenAccountIdempotentInstruction(
                admin.publicKey,
                ataOf(x, admin.publicKey),
                admin.publicKey,
                x,
              ),
            ),
            buildClaimLpResidualsIx({ signer: admin.publicKey, market: M('H').market }),
          ],
          computeUnits: HEAVY_IX_COMPUTE_UNITS,
          priorityMicroLamports: PRIORITY.normal,
        }),
      )
    }

    // (e) U: claim_lp_residuals alone after resolve (YES and NO stay in the wallet), so the
    // collector's 'residuals' step gets 6011 and its 'winnings' step pays.
    await step('U', 'claim_lp_residuals alone after resolve (outside the collector)', () =>
      clutchSender.send({
        label: `claim residuals ${M('U').gameId}`,
        instructions: [
          ...[M('U').yesMint, M('U').noMint].map((x) =>
            createAssociatedTokenAccountIdempotentInstruction(
              admin.publicKey,
              ataOf(x, admin.publicKey),
              admin.publicKey,
              x,
            ),
          ),
          buildClaimLpResidualsIx({ signer: admin.publicKey, market: M('U').market }),
        ],
        computeUnits: HEAVY_IX_COMPUTE_UNITS,
        priorityMicroLamports: PRIORITY.normal,
      }),
    )
    observations['U.afterClaim'] = await snapshot(M('U'))

    // The watcher after resolve: W2 for F2 and H (withdraw after resolve, or refused), then
    // W6 collect for every withdrawn row (collect.ts's plan). Pass 3 runs 601 s of chain time
    // later, past the collector's 10-minute spacing, for anything that failed.
    await step('*', 'watcher pass 3 after resolve', () => watchPass(all))
    await step('*', 'watcher pass 4 after resolve', () => watchPass(all))
    await travelTo((await chainTime()) + 601)
    await step('*', 'watcher pass 5 after resolve (+601 s)', () => watchPass(all))

    for (const m of all) {
      result.finalRows[m.label] = { row: await row(m), chain: await snapshot(m) }
    }
  } finally {
    result.answers = answers(steps, result.finalRows, observations, all)
    save()
    await runner.idle()
    await dbh.close()
  }
  printSummary(result.answers)
  console.log(`\nwrote ${file}`)
}

// ---------------------------------------------------------------------------------------------
// The answers to section 16's questions, from the records.

function answers(
  steps: StepRecord[],
  finalRows: Record<string, unknown>,
  obs: Record<string, unknown>,
  markets: readonly Mkt[],
): Record<string, unknown> {
  const txs = steps.flatMap((s) => s.txs.map((t) => ({ ...t, scenario: s.scenario, step: s.step })))
  const of = (scenario: string, prefix: string) =>
    txs.filter((t) => t.scenario === scenario && t.step.startsWith(prefix))
  const has = (t: TxRecord, ix: string) => t.ixs.includes(ix)
  const brief = (t: TxRecord | undefined) =>
    t
      ? {
          market: t.market,
          ok: t.ok,
          error: t.error ? `${t.error.program} ${t.error.code} ${t.error.name ?? ''}`.trim() : null,
          via: t.via,
          cu: t.computeUnits,
          limit: t.computeLimit,
          bytes: t.sizeBytes,
          signature: t.signature,
        }
      : null
  const margin = (t: TxRecord) => ({
    cuMargin: t.computeUnits !== null ? MAX_TX_CU - t.computeUnits : null,
    cuOfLimit: t.computeUnits !== null && t.computeLimit ? t.computeUnits / t.computeLimit : null,
    byteMargin: MAX_TX_BYTES - t.sizeBytes,
  })
  const maxBy = (list: TxRecord[]) =>
    list.reduce<TxRecord | undefined>(
      (a, b) => (a === undefined || (b.computeUnits ?? 0) > (a.computeUnits ?? 0) ? b : a),
      undefined,
    )
  const deposits = txs.filter((t) => has(t, 'pm-amm:depositLiquidity'))
  const bundles = txs.filter((t) => has(t, 'horagon:halt') && has(t, 'pm-amm:withdrawLiquidity'))
  const plainHalts = txs.filter(
    (t) => has(t, 'horagon:halt') && !has(t, 'pm-amm:withdrawLiquidity'),
  )
  const withdraws = txs.filter(
    (t) =>
      has(t, 'pm-amm:withdrawLiquidity') &&
      !has(t, 'horagon:halt') &&
      !has(t, 'pm-amm:claimWinnings'),
  )
  const redeems = txs.filter((t) => has(t, 'pm-amm:redeemPair'))
  const collects = txs.filter((t) => has(t, 'pm-amm:claimWinnings'))
  const claims = txs.filter(
    (t) => t.ixs.filter((x) => !x.startsWith('cu-')).join() === 'pm-amm:claimLpResiduals',
  )

  const usdc = (list: TxRecord[]) =>
    list.reduce((n, t) => n + BigInt(t.deltas['attestor mUSDC'] ?? '0'), 0n)
  const net = (label: string) => usdc(txs.filter((t) => t.market === label && t.ok))
  const back = (label: string) =>
    usdc([...redeems, ...collects].filter((t) => t.market === label && t.ok))

  const excessOf = (l: string) => {
    type Snap = {
      totalLpShares: bigint
      reserveYesAtT: number
      reserveNoAtT: number
      unclaimedExcessYes: bigint
      unclaimedExcessNo: bigint
      reserveLp: { shares: bigint; excessYes: bigint; excessNo: bigint } | null
    }
    const before = obs[`${l}.beforeWithdraw`] as Snap | undefined
    const after = obs[`${l}.afterWithdraw`] as Snap | undefined
    const beforeClaim = obs[`${l}.beforeClaim`] as Snap | undefined
    const afterClaim = obs[`${l}.afterClaim1`] as Snap | undefined
    const w = of(l, 'withdrawReserve').find((t) => has(t, 'pm-amm:withdrawLiquidity'))
    if (!before?.reserveLp || !w) return { measured: false }
    const share = Number(before.reserveLp.shares) / Number(before.totalLpShares)
    const gotYes = Number(w.deltas[`attestor YES:${l}`] ?? '0')
    const gotNo = Number(w.deltas[`attestor NO:${l}`] ?? '0')
    const poolYes = before.reserveYesAtT * share
    const poolNo = before.reserveNoAtT * share
    const exYes = Number(before.reserveLp.excessYes)
    const exNo = Number(before.reserveLp.excessNo)
    const closer = (got: number, pool: number, ex: number) =>
      ex === 0
        ? 'no excess on this side'
        : Math.abs(got - pool - ex) < Math.abs(got - pool)
          ? 'pool share + excess'
          : 'pool share only'
    return {
      measured: true,
      excessBeforeWithdraw: { yes: exYes, no: exNo },
      received: { yes: gotYes, no: gotNo },
      poolShareEstimate: { yes: poolYes, no: poolNo },
      withdrawLooksLike: { yes: closer(gotYes, poolYes, exYes), no: closer(gotNo, poolNo, exNo) },
      marketUnclaimedExcess: {
        beforeWithdraw: { yes: before.unclaimedExcessYes, no: before.unclaimedExcessNo },
        afterWithdraw: after
          ? { yes: after.unclaimedExcessYes, no: after.unclaimedExcessNo }
          : null,
      },
      claimLpResidualsZeroedExcess:
        beforeClaim?.reserveLp && afterClaim?.reserveLp
          ? {
              before: { yes: beforeClaim.reserveLp.excessYes, no: beforeClaim.reserveLp.excessNo },
              after: { yes: afterClaim.reserveLp.excessYes, no: afterClaim.reserveLp.excessNo },
            }
          : null,
    }
  }
  const excess = { G: excessOf('G'), N: excessOf('N') }

  return {
    a: {
      depositOnOpenPool: deposits
        .filter((t) => t.scenario !== 'I' && !t.step.includes('emptied'))
        .map((t) => ({
          ...brief(t),
          price: obs[`${t.market}.priceAtDeposit`] ?? null,
          spent: t.deltas['attestor mUSDC'] ?? null,
        })),
      guardOnEmptiedPool: brief(of('A', 'deposit tx (guard swap) on the emptied pool')[0]),
      guardAfterEnd: brief(of('I', 'deposit tx (guard swap) after end_ts')[0]),
      depositReserveOnHalted:
        steps.find((s) => s.step.startsWith('depositReserve on the halted'))?.outcome ?? null,
      depositReserveAfterEnd:
        steps.find((s) => s.scenario === 'I' && s.step.startsWith('depositReserve after'))
          ?.outcome ?? null,
    },
    b: {
      bundles: bundles.map((t) => ({
        ...brief(t),
        ...margin(t),
        yesPriceBeforeHalt:
          (obs[`${t.market}.beforeHalt`] as { yesPrice?: number } | undefined)?.yesPrice ?? null,
      })),
      haltOutcomes: Object.fromEntries(
        steps
          .filter((s) => s.step.startsWith('Keeper.halt'))
          .map((s) => [s.scenario, s.outcome ?? s.thrown]),
      ),
      plainHalts: plainHalts.map(brief),
      twoSignerBundleBytes: obs.twoSignerBundleBytes ?? null,
      computeBudgetSetting: HEAVY_IX_COMPUTE_UNITS,
    },
    c: {
      bundleFailure: obs['D.bundleFailure'] ?? null,
      txs: of('D', 'Keeper.halt').map(brief),
      row: obs['D.row'] ?? null,
    },
    d: {
      txs: of('E', 'watcher pass 1').map(brief),
      rowAfter: (finalRows.E as { row?: unknown } | undefined)?.row ?? null,
    },
    e: {
      withdrawAfterEndBeforeResolve: {
        outcome:
          steps.find((s) => s.scenario === 'F1' && s.step.startsWith('withdrawReserve after'))
            ?.outcome ?? null,
        thrown:
          steps.find((s) => s.scenario === 'F1' && s.step.startsWith('withdrawReserve after'))
            ?.thrown ?? null,
        txs: of('F1', 'withdrawReserve after').map(brief),
      },
      withdrawAfterResolve: withdraws
        .filter((t) => (t.market === 'F2' || t.market === 'H') && t.scenario === '*')
        .map(brief),
      collectWithdrawStepAfterResolve: collects
        .filter((t) => has(t, 'pm-amm:withdrawLiquidity'))
        .map(brief),
      excess,
      claimAfterFullWithdraw: brief(of('A', 'claim_lp_residuals after')[0]),
      claimNothingOpenPool: of('G', 'claim_lp_residuals').map(brief),
      claimNothingAfterResolve: brief(of('H', 'claim_lp_residuals again')[0]),
      claims: claims.map(brief),
      redeems: redeems.map((t) => ({ ...brief(t), mUSDC: t.deltas['attestor mUSDC'] ?? null })),
      collects: collects.map((t) => ({
        ...brief(t),
        step: t.step,
        ixs: t.ixs.filter((x) => !x.startsWith('cu-')),
        mUSDC: t.deltas['attestor mUSDC'] ?? null,
      })),
      perMarket: Object.fromEntries(
        markets.map((m) => {
          const f = finalRows[m.label] as
            | { row: ClutchRow | null; chain: { attestor: unknown; reserveLp: unknown } }
            | undefined
          return [
            m.label,
            {
              state: f?.row?.state ?? null,
              withdrawPath: f?.row?.withdrawPath ?? null,
              withdrawRefused: f?.row?.withdrawRefused ?? null,
              spentUsdc: f?.row?.spentUsdc ?? null,
              collectedUsdc: f?.row?.collectedUsdc ?? null,
              redeemAndCollectUsdcFromMeta: back(m.label),
              attestorUsdcNetFromMeta: net(m.label),
              attestorTokensLeft: f?.chain.attestor ?? null,
              reserveLpLeft: f?.chain.reserveLp ?? null,
              error: f?.row?.error ?? null,
            },
          ]
        }),
      ),
    },
    followUp: {
      idleDepositT: {
        fresh: obs['T.simDeposit'] ?? null,
        idle600: obs['T.simDepositIdle600'] ?? null,
        nearEnd: obs['T.simDepositNearEnd'] ?? null,
      },
      bandWithdrawIdle600: Object.fromEntries(
        BAND.map(([l]) => [
          l,
          {
            simFresh: obs[`${l}.simWithdraw`] ?? null,
            simIdle600: obs[`${l}.simWithdrawIdle600`] ?? null,
            real: of(l, 'withdrawReserve while open after').map(brief),
          },
        ]),
      ),
      splitAt002: {
        bundleFailure: obs['S.bundleFailure'] ?? null,
        txs: of('S', 'Keeper.halt').map(brief),
        row: obs['S.row'] ?? null,
      },
      outsideHalt: Object.fromEntries(
        ['L', 'O'].map((l) => [
          l,
          {
            watcher: of(l, 'watcher pass').map(brief),
            row: obs[`${l}.rowAfterWatch`] ?? null,
            tradeOnHalted:
              steps.find((s) => s.scenario === l && s.step.includes('on the halted market'))
                ?.thrown ?? 'landed',
          },
        ]),
      ),
      watcherPastEndR: {
        txs: of('R', 'watcher pass past end_ts').map(brief),
        row: obs['R.row'] ?? null,
      },
      bundleNearEndY: of('Y', 'Keeper.halt').map(brief),
      collectsHU: collects
        .filter((t) => t.market === 'H' || t.market === 'U')
        .map((t) => ({
          ...brief(t),
          step: t.step,
          ixs: t.ixs.filter((x) => !x.startsWith('cu-')),
        })),
    },
    budgets: {
      deposit: { limit: DEPOSIT_COMPUTE_UNITS, max: brief(maxBy(deposits.filter((t) => t.ok))) },
      standaloneWithdraw: {
        limit: WITHDRAW_COMPUTE_UNITS,
        max: brief(maxBy(withdraws.filter((t) => t.ok))),
        simulatedAtPrice: Object.fromEntries(
          Object.entries(obs)
            .filter(([k]) => k.endsWith('.simWithdraw'))
            .map(([k, v]) => [k.split('.')[0], v]),
        ),
      },
      redeem: { limit: 200_000, max: brief(maxBy(redeems.filter((t) => t.ok))) },
      bundle: { limit: HEAVY_IX_COMPUTE_UNITS, max: brief(maxBy(bundles.filter((t) => t.ok))) },
      collect: { limit: HEAVY_IX_COMPUTE_UNITS, max: brief(maxBy(collects.filter((t) => t.ok))) },
      largestTx: brief(
        txs.reduce<TxRecord | undefined>(
          (a, b) => (a === undefined || b.sizeBytes > a.sizeBytes ? b : a),
          undefined,
        ),
      ),
    },
  }
}

/** A compact view of the answers; every figure is in the JSON. */
function printSummary(a: Record<string, unknown>): void {
  type Brief = {
    market: string | null
    ok: boolean
    error: string | null
    cu: number | null
    limit: number | null
    bytes: number
  }
  const line = (name: string, b: Brief | null | undefined) =>
    console.log(
      `  ${name.padEnd(44)} ${b ? `${b.market ?? '-'} ${b.ok ? 'ok' : (b.error ?? 'failed')}, ${b.cu ?? '?'}/${b.limit ?? '?'} CU, ${b.bytes} B` : 'not measured'}`,
    )
  const g = (path: string) =>
    path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], a)
  console.log('\nanswers (every figure is in the JSON):')
  for (const b of (g('a.depositOnOpenPool') as Brief[] | undefined) ?? [])
    line('(a) deposit on an open pool', b)
  line('(a) guard swap on the emptied pool', g('a.guardOnEmptiedPool') as Brief)
  line('(a) guard swap after end_ts', g('a.guardAfterEnd') as Brief)
  for (const b of (g('b.bundles') as Brief[] | undefined) ?? []) line('(b) halt bundle', b)
  console.log(
    `  ${'(b) two-signer bundle (H3), size only'.padEnd(44)} ${String(g('b.twoSignerBundleBytes'))} B`,
  )
  for (const b of (g('c.txs') as Brief[] | undefined) ?? []) line('(c) split path', b)
  for (const b of (g('d.txs') as Brief[] | undefined) ?? [])
    line('(d) watcher pass on the halted market', b)
  for (const b of (g('e.withdrawAfterEndBeforeResolve.txs') as Brief[] | undefined) ?? [])
    line('(e) withdraw after end_ts', b)
  for (const b of (g('e.withdrawAfterResolve') as Brief[] | undefined) ?? [])
    line('(e) withdraw after resolve (W2)', b)
  line('(e) claim_lp_residuals after a full withdraw', g('e.claimAfterFullWithdraw') as Brief)
  for (const b of (g('e.claimNothingOpenPool') as Brief[] | undefined) ?? [])
    line('(e) claim_lp_residuals, open pool', b)
  line('(e) claim_lp_residuals after resolve, nothing', g('e.claimNothingAfterResolve') as Brief)
  for (const b of (g('e.redeems') as Brief[] | undefined) ?? []) line('(e) redeem_pair', b)
  for (const b of (g('e.collects') as Brief[] | undefined) ?? []) line('(e) collect', b)
  console.log(`  (e) excess: ${stringify(g('e.excess'))}`)
  console.log(
    `  budgets: standalone withdraw simulated ${stringify(g('budgets.standaloneWithdraw.simulatedAtPrice'))}`,
  )
  for (const [m, v] of Object.entries((g('e.perMarket') as Record<string, unknown>) ?? {}))
    console.log(
      `  (e) ${m.padEnd(3)} ${JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))}`,
    )
}

const [, , command, arg] = process.argv
if (command === 'keygen') keygen(arg)
else
  await main().catch((err: unknown) => {
    console.error(errorSummary(err).message)
    process.exitCode = 1
  })
