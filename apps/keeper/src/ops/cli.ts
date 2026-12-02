#!/usr/bin/env -S npx tsx
// `horagon-ops`: the commands a person runs (spec 13, 16); `horagon-ops help` prints USAGE.
// Guardian commands sign with `.keys/guardian.json`, admin commands with the upgrade authority
// `.keys/deployer.json`; `--keypair <path>` picks another file. Relative key paths resolve from
// the repo root. Every command that connects to an RPC checks its cluster first (never
// mainnet). A send that ends unresolved is reported as unknown (exit 3) and never retried
// here: run `status` first. A `propose` re-run sends the evidence the earlier one stored, or
// refuses (propose-evidence.ts). `halt` takes the Clutch Window's team liquidity out in the same
// transaction when ATTESTOR_KEYPAIR loads; `clutch-withdraw` signs with that key
// (docs/clutch-window.md 5.3).
import { parseArgs } from 'node:util'
import {
  type ClutchRow,
  connectPostgres,
  type Db,
  FLAG_NAMES,
  getClutch,
  getDraft,
  getHeartbeat,
  listGames,
  logOps,
  readFlags,
  setDraftState,
  setFeatured,
  setFlag,
  setWalletKind,
  updateMarket,
} from '@horagon/db'
import {
  DEVNET_MUSDC_MINT,
  GameIdSchema,
  HoragonProgram,
  LIGHT_IX_COMPUTE_UNITS,
} from '@horagon/sdk'
import { type Connection, type Keypair, PublicKey, SystemProgram } from '@solana/web3.js'
import { type Alerter, logAlerter, personAlertWindow, telegramAlerter } from '../alerts'
import { readSnapshot } from '../clutch/chain'
import { clutchConfigFrom } from '../clutch/config'
import { readReserve } from '../clutch/halt-bundle'
import {
  cliHalt,
  clutchDryRunLines,
  marketIdOnChain,
  type OpsDeps,
  opsWithdraw,
  reserveStatusLine,
} from '../clutch/ops'
import {
  assertCluster,
  type Cluster,
  createLogger,
  loadKeypair,
  makeConnection,
  resolveKeyPath,
  rpcEndpoints,
  telegramSettings,
  timingsFrom,
} from '../config'
import { TxSender } from '../executor'
import { periodsConsistent } from '../feeds/types'
import {
  attemptLookups,
  type ConfirmSource,
  evidenceUri,
  marketOf,
  proposeResult,
  refusalText,
} from '../propose'
import {
  boxScoreUrl,
  disputeWindowArg,
  flagArgs,
  gameDateArg,
  noticeUrl,
  opsArgv,
  opsErrorReport,
  parsePeriods,
  parseScore,
  publicKeyArg,
  solToLamports,
} from './args'
import { backfillBotMemo } from './backfill-bot-memo'
import { DEPLOY_CHECK_BACK_SECS, deployBlockers, deployCheckLines } from './deploy-check'
import {
  type AttemptLookups,
  type DraftWish,
  proposeStatusLine,
  readProposeRecord,
} from './propose-evidence'
import { clutchInvariant, watchdogRun } from './watchdog'

const USAGE = `usage: horagon-ops <command>
  status [--date 2026-11-24]
  propose <gameId> --box-score <url> --score <home>-<away> [--periods 30-25,...] [--replace-evidence]
  propose <gameId> --postponed --notice <url> [--replace-evidence]
  challenge <gameId>
  halt <gameId>
  clutch-withdraw <gameId> [--market <pubkey>]
  clutch-check <gameId>
  featured <gameDate> <gameId>...
  init-config --guardian <pubkey> [--guardian2 <pubkey>] [--window 900]
  pause | resume
  fund-authority <sol>
  team <pubkey>...
  flag on|off <FLAG_NAME>
  backfill-bot-memo
  watchdog
  deploy-check
  help | --help | -h
options:
  --keypair <path>    sign with another key file (a relative path starts at the repo root)
  --market <pubkey>   clutch-withdraw: the pm-AMM market, read from the chain (no DB needed)
  --replace-evidence  let propose overwrite the evidence an earlier propose stored from other
                      inputs. Only for after the earlier propose's signature has expired: it is
                      refused while anything sent earlier may still land.`

const OPTIONS = {
  date: { type: 'string' },
  'box-score': { type: 'string' },
  score: { type: 'string' },
  periods: { type: 'string' },
  postponed: { type: 'boolean' },
  notice: { type: 'string' },
  guardian: { type: 'string' },
  guardian2: { type: 'string' },
  window: { type: 'string' },
  keypair: { type: 'string' },
  market: { type: 'string' },
  'replace-evidence': { type: 'boolean' },
} as const

const parse = (argv: string[]) =>
  parseArgs({ args: opsArgv(argv), allowPositionals: true, options: OPTIONS })
type Values = ReturnType<typeof parse>['values']

const env = process.env
const log = createLogger(env.LOG_LEVEL ?? 'warn', 'ops')

function need(name: string): string {
  const v = env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}

function cluster(): Cluster {
  const c = env.HORAGON_CLUSTER ?? 'devnet'
  if (c !== 'devnet' && c !== 'localnet')
    throw new Error('HORAGON_CLUSTER must be devnet or localnet')
  return c
}

/** The keeper's both-or-neither rule: a half-set Telegram pair exits 1, never silently. */
function alerter(): Alerter {
  const telegram = telegramSettings(env)
  return telegram
    ? telegramAlerter({
        ...telegram,
        log,
        prefix: `[${cluster()}]`,
        dedupeFor: personAlertWindow,
      })
    : logAlerter(log)
}

const db = () => connectPostgres(need('DATABASE_URL'), { max: 2 })

/** The RPC and the signer, cluster checked; no DB. */
async function chainSetup(defaultKey: string, keypair: string | undefined) {
  const backup = env.HORAGON_RPC_BACKUP_URL
  // Checks every configured URL (mainnet, RPC_WS_URLS); ops sends through the primary only.
  const [rpc] = rpcEndpoints(
    [need('HORAGON_RPC_URL'), ...(backup ? [backup] : [])],
    env.RPC_WS_URLS,
  )
  if (!rpc) throw new Error('HORAGON_RPC_URL is not set')
  const alerts = alerter()
  const signer = loadKeypair(resolveKeyPath(keypair ?? defaultKey))
  const connection = makeConnection(rpc.url, rpc.wsUrl)
  // Before any other RPC or DB work: never mainnet, and the cluster configured.
  await assertCluster(connection, cluster())
  const program = new HoragonProgram({
    collateralMint: publicKeyArg(
      'HORAGON_COLLATERAL_MINT',
      env.HORAGON_COLLATERAL_MINT ?? DEVNET_MUSDC_MINT.toBase58(),
    ),
  })
  const sender = new TxSender({ connections: [connection], payer: signer, log, alerts })
  return { connection, signer, program, sender }
}

async function setup(defaultKey: string, keypair: string | undefined) {
  return { ...(await chainSetup(defaultKey, keypair)), ...db() }
}

const attestorKeyPath = () => env.ATTESTOR_KEYPAIR ?? '.keys/attestor.json'

/** The attestor key when it loads here, else null (`halt` then halts without the reserve). */
function attestorOrNull(): Keypair | null {
  try {
    return loadKeypair(resolveKeyPath(attestorKeyPath()))
  } catch {
    return null
  }
}

/** ATTESTOR_PUBKEY, else the loaded attestor key's; null when neither is here. */
function attestorPubkey(key: Keypair | null): PublicKey | null {
  if (env.ATTESTOR_PUBKEY) return publicKeyArg('ATTESTOR_PUBKEY', env.ATTESTOR_PUBKEY)
  return key?.publicKey ?? null
}

const opsDeps = (c: Awaited<ReturnType<typeof chainSetup>>, d: Db | null): OpsDeps => ({
  connection: c.connection,
  program: c.program,
  sender: c.sender,
  db: d,
  print: (line) => console.log(line),
})

type Ctx = Awaited<ReturnType<typeof setup>>

type ProposeArgs = { uri: string; replace: boolean } & (
  | { status: 'postponed'; notice: string }
  | {
      status: 'final'
      box: ReturnType<typeof boxScoreUrl>
      home: number
      away: number
      periods: Array<[number, number]> | null
    }
)

/** Every `propose` flag, checked before anything connects. */
function proposeArgs(gameId: string, v: Values): ProposeArgs {
  if (!GameIdSchema.safeParse(gameId).success) throw new Error(`"${gameId}" is not a game id`)
  const uri = evidenceUri(need('HORAGON_PUBLIC_URL'), cluster(), gameId)
  const replace = v['replace-evidence'] === true
  if (v.postponed) {
    if (v['box-score'] || v.score || v.periods) throw new Error('--postponed takes --notice only')
    return { uri, replace, status: 'postponed', notice: noticeUrl(v.notice) }
  }
  if (v.notice) throw new Error('--notice goes with --postponed')
  const box = boxScoreUrl(v['box-score'])
  const [home, away] = parseScore(v.score ?? '')
  const periods = v.periods ? parsePeriods(v.periods) : null
  if (periods && !periodsConsistent({ periods, homeScore: home, awayScore: away }))
    throw new Error(`--periods do not add up to ${home}-${away}`)
  return { uri, replace, status: 'final', box, home, away, periods }
}

/** `propose`, through the core the keeper shares (propose.ts): same output, refusals and exits. */
async function propose(c: Ctx, gameId: string, a: ProposeArgs): Promise<void> {
  const confirm: ConfirmSource =
    a.status === 'postponed'
      ? { name: 'notice', url: a.notice }
      : {
          name: a.box.source,
          url: a.box.url,
          ...(a.box.warning ? { warning: a.box.warning } : {}),
        }
  const wish: DraftWish =
    a.status === 'postponed'
      ? { gameId, status: 'postponed', notice: a.notice }
      : {
          gameId,
          status: 'final',
          home: a.home,
          away: a.away,
          periods: a.periods,
          sourceUrl: a.box.url,
        }
  const out = await proposeResult(
    {
      db: c.db,
      connection: c.connection,
      program: c.program,
      sender: c.sender,
      signer: c.signer,
      actor: 'guardian',
      say: (line) => console.log(line),
      warn: (line) => console.warn(line),
    },
    { gameId, uri: a.uri, wish, confirm, replace: a.replace },
  )
  if (out.kind !== 'landed') throw new Error(refusalText(gameId, out))
}

async function challenge(c: Ctx, gameId: string): Promise<void> {
  const { market, marketId } = await marketOf(c.db, gameId)
  const gm = await c.program.fetchGameMarket(c.connection, marketId)
  if (gm?.status !== 'proposed') {
    throw new Error(
      `${gameId}: market is ${gm?.status ?? 'missing'}; only a proposal can be challenged`,
    )
  }
  const before = gm.challengeCount
  const res = await c.sender.send({
    label: `challenge ${gameId}`,
    instructions: [c.program.ix.challenge({ guardian: c.signer.publicKey, marketId })],
    computeUnits: LIGHT_IX_COMPUTE_UNITS,
    priorityMicroLamports: 100_000,
    isDone: async () => {
      const after = await c.program.fetchGameMarket(c.connection, marketId)
      return after !== null && after.challengeCount > before
    },
  })
  console.log(
    `challenged ${gameId} (${res.signature ?? 'already on chain'}); the keeper drafts again from the feed`,
  )
  await setDraftState(c.db, gameId, { state: 'rejected' })
  // Status only: the keeper's sync copies the count and sends the round's challenge alert.
  await updateMarket(c.db, market.pubkey, { status: 'challenged' })
  await logOps(c.db, {
    actor: 'guardian',
    action: 'challenge',
    gameId,
    market: market.pubkey,
    sig: res.signature,
    detail: {},
  })
}

async function halt(c: Ctx, gameId: string): Promise<void> {
  const { market, marketId } = await marketOf(c.db, gameId)
  const gm = await c.program.fetchGameMarket(c.connection, marketId)
  if (!gm) throw new Error(`${gameId}: no GameMarket on chain`)
  if (gm.status !== 'open') {
    console.log(`${gameId} is already ${gm.status}; nothing to halt`)
    return
  }
  // The team liquidity goes out in the same transaction when the attestor key is here; the halt
  // is never refused for it (clutch/ops.ts).
  const attestor = attestorOrNull()
  const { result: res, bundled } = await cliHalt(opsDeps(c, c.db), {
    gameId,
    marketId,
    guardian: c.signer,
    attestor,
    attestorPubkey: attestorPubkey(attestor),
  })
  const how = bundled ? ' with the team liquidity withdrawn' : ''
  console.log(`halted ${gameId} (${res.signature ?? 'already on chain'})${how}`)
  await updateMarket(c.db, market.pubkey, {
    status: 'halted',
    ...(res.signature ? { haltSig: res.signature } : {}),
  })
  await logOps(c.db, {
    actor: 'guardian',
    action: 'halt',
    gameId,
    market: market.pubkey,
    sig: res.signature,
    detail: bundled ? { reserve: 'withdrawn' } : {},
  })
}

/** `clutch-withdraw`: signs with the attestor key; the market from --market works with no DB. */
async function clutchWithdraw(gameId: string, v: Values): Promise<void> {
  if (!GameIdSchema.safeParse(gameId).success) throw new Error(`"${gameId}" is not a game id`)
  const marketArg = v.market ? publicKeyArg('--market', v.market) : null
  const c = await chainSetup(attestorKeyPath(), v.keypair)
  const h = env.DATABASE_URL ? db() : null
  try {
    let marketId: bigint
    if (marketArg) marketId = await marketIdOnChain(c, marketArg)
    else if (h) marketId = (await marketOf(h.db, gameId)).marketId
    else throw new Error('DATABASE_URL is not set: pass --market <pubkey>')
    await opsWithdraw(opsDeps(c, h?.db ?? null), { gameId, marketId, attestor: c.signer })
  } finally {
    await h?.close()
  }
}

/** `clutch-check`: the detector's answer and the halt's bundle decision now; sends nothing. */
async function clutchCheckRun(d: Db, gameId: string): Promise<void> {
  const { game, market, marketId } = await marketOf(d, gameId)
  const [rpc] = rpcEndpoints([need('HORAGON_RPC_URL')], env.RPC_WS_URLS)
  if (!rpc) throw new Error('HORAGON_RPC_URL is not set')
  const connection = makeConnection(rpc.url, rpc.wsUrl)
  await assertCluster(connection, cluster())
  const row = await getClutch(d, market.pubkey)
  const owner = row ? new PublicKey(row.lpWallet) : attestorPubkey(attestorOrNull())
  if (!owner) throw new Error('set ATTESTOR_PUBKEY (the attestor public key)')
  const snap = await readSnapshot(connection, collateralProgram(), owner, [marketId], {
    withGameMarket: true,
  })
  const view = snap.markets.get(market.pubkey)
  if (!view) throw new Error(`${gameId}: market not read`)
  const cfg = clutchConfigFrom(env)
  const flag = (await readFlags(d)).FLAG_CLUTCH
  const broken = cfg.broken ? ` (${cfg.broken})` : ''
  console.log(`CLUTCH_MODE ${cfg.mode}${broken}, FLAG_CLUTCH ${flag ? 'on' : 'off'}`)
  const lines = clutchDryRunLines({
    game,
    view,
    chainTime: snap.chainTime,
    now: Math.floor(Date.now() / 1000),
    settings: cfg.settings,
    enabled: cfg.mode !== 'off' && !cfg.broken && flag,
    row,
    owner,
  })
  for (const line of lines) console.log(line)
}

function collateralProgram(): HoragonProgram {
  return new HoragonProgram({
    collateralMint: publicKeyArg(
      'HORAGON_COLLATERAL_MINT',
      env.HORAGON_COLLATERAL_MINT ?? DEVNET_MUSDC_MINT.toBase58(),
    ),
  })
}

interface InitConfigArgs {
  attestor: PublicKey
  guardians: [PublicKey, PublicKey]
  disputeWindowSecs: number
}

function initConfigArgs(v: Values): InitConfigArgs {
  return {
    attestor: publicKeyArg('ATTESTOR_PUBKEY', need('ATTESTOR_PUBKEY')),
    guardians: [
      publicKeyArg('--guardian', v.guardian),
      v.guardian2 ? publicKeyArg('--guardian2', v.guardian2) : PublicKey.default,
    ],
    disputeWindowSecs: disputeWindowArg(v.window),
  }
}

async function initConfig(c: Ctx, a: InitConfigArgs): Promise<void> {
  const { attestor, guardians, disputeWindowSecs } = a
  if (await c.program.fetchConfig(c.connection)) {
    console.log(`config ${c.program.config.toBase58()} is already initialized; nothing sent`)
    return
  }
  const res = await c.sender.send({
    label: 'initialize_config',
    instructions: [
      c.program.ix.initializeConfig({
        admin: c.signer.publicKey,
        attestor,
        guardians,
        disputeWindowSecs,
      }),
    ],
    computeUnits: LIGHT_IX_COMPUTE_UNITS,
    priorityMicroLamports: 10_000,
    isDone: async () => (await c.program.fetchConfig(c.connection)) !== null,
  })
  console.log(`config ${c.program.config.toBase58()} (${res.signature ?? 'already on chain'})`)
  await logOps(c.db, {
    actor: 'admin',
    action: 'init-config',
    sig: res.signature,
    detail: {
      attestor: attestor.toBase58(),
      guardians: guardians.map((g) => g.toBase58()),
      disputeWindowSecs,
    },
  })
}

async function setPaused(c: Ctx, paused: boolean): Promise<void> {
  const config = await c.program.fetchConfig(c.connection)
  if (!config) throw new Error('the Config is not initialized: run init-config')
  if (config.creationPaused === paused) {
    console.log(`creation is already ${paused ? 'paused' : 'running'}; nothing sent`)
    return
  }
  const res = await c.sender.send({
    label: paused ? 'pause creation' : 'resume creation',
    instructions: [
      c.program.ix.updateConfig({ admin: c.signer.publicKey, creationPaused: paused }),
    ],
    computeUnits: LIGHT_IX_COMPUTE_UNITS,
    priorityMicroLamports: 10_000,
    isDone: async () => (await c.program.fetchConfig(c.connection))?.creationPaused === paused,
  })
  console.log(`creation ${paused ? 'paused' : 'resumed'} (${res.signature ?? 'already on chain'})`)
  await logOps(c.db, {
    actor: 'admin',
    action: paused ? 'pause' : 'resume',
    sig: res.signature,
    detail: {},
  })
}

/**
 * Sends SOL to the Authority PDA, which pays the rent of every market it creates (spec 6.3,
 * about 0.0354 SOL each). `claim_winnings` later closes the Authority's YES/NO ATAs, so about
 * 0.003 SOL of rent per market comes back to the Authority PDA. At most 10 SOL per call
 * (`solToLamports`' max), checked before anything connects.
 */
async function fundAuthority(c: Ctx, amount: string, lamports: number): Promise<void> {
  const res = await c.sender.send({
    label: 'fund authority',
    instructions: [
      SystemProgram.transfer({
        fromPubkey: c.signer.publicKey,
        toPubkey: c.program.authority,
        lamports,
      }),
    ],
    computeUnits: 10_000,
    priorityMicroLamports: 10_000,
  })
  console.log(
    `sent ${amount} SOL to the Authority ${c.program.authority.toBase58()} (${res.signature})`,
  )
  await logOps(c.db, {
    actor: 'admin',
    action: 'fund-authority',
    sig: res.signature,
    detail: { lamports },
  })
}

async function status(db: Db, date: string | undefined): Promise<void> {
  const from = date
    ? new Date(`${gameDateArg(date, '--date')}T00:00:00Z`)
    : new Date(Date.now() - 12 * 3600_000)
  const to = new Date(from.getTime() + 48 * 3600_000)
  const hb = await getHeartbeat(db, 'keeper')
  console.log(
    hb
      ? `keeper heartbeat ${Math.round((Date.now() - hb.ts.getTime()) / 1000)} s ago ${JSON.stringify(hb.info)}`
      : 'keeper heartbeat: none',
  )
  const chain = statusChain()
  for (const g of await listGames(db, { from, to })) {
    const m = g.markets.find((x) => x.kind === 0)
    const d = await getDraft(db, g.id)
    console.log(
      [
        g.id,
        `${g.away}@${g.home}`,
        g.scheduledTipoff.toISOString(),
        g.status,
        `${g.awayScore}-${g.homeScore}`,
        g.featured ? 'featured' : '',
        m ? `market:${m.status}` : 'no market',
        m && m.challengeCount > 0 ? `challenges:${m.challengeCount}` : '',
        d ? `draft:${d.status}/${d.state}` : '',
      ]
        .filter(Boolean)
        .join('  '),
    )
    if (m) {
      const line = await chain.reserve(m.pubkey, await getClutch(db, m.pubkey))
      if (line) console.log(`  ${line}`)
    }
    const record = await readProposeRecord(db, g.id)
    if (record === null) continue
    // The same check `propose --replace-evidence` makes. The chain is read for the signature,
    // the block height and the challenge round; when it cannot be, the check says so (and a
    // record that needs the chain reads "may still land").
    const round = m ? await chain.round(m.marketId, m.challengeCount) : 0
    const line = await proposeStatusLine(
      record,
      round,
      chain.lookups,
      Math.floor(Date.now() / 1000),
    )
    if (line) console.log(line)
  }
}

/**
 * What `status` reads from the chain for a propose record, connected only when one is needed.
 * Without HORAGON_RPC_URL the lookups fail, which the pending check treats as "may still land".
 */
function statusChain(): {
  lookups: AttemptLookups
  round(marketId: string, dbRound: number): Promise<number>
  reserve(market: string, row: ClutchRow | null): Promise<string | null>
} {
  let connection: Promise<Connection> | undefined
  const connect = (): Promise<Connection> => {
    connection ??= (async () => {
      const [rpc] = rpcEndpoints([need('HORAGON_RPC_URL')], env.RPC_WS_URLS)
      if (!rpc) throw new Error('HORAGON_RPC_URL is not set')
      const conn = makeConnection(rpc.url, rpc.wsUrl)
      await assertCluster(conn, cluster())
      return conn
    })()
    return connection
  }
  return {
    lookups: {
      status: async (sig) => attemptLookups(await connect()).status(sig),
      blockHeight: async () => attemptLookups(await connect()).blockHeight(),
    },
    // The Clutch Window reserve on chain (and its row); nothing without a row or ATTESTOR_PUBKEY.
    reserve: async (market, row) => {
      const owner = row ? new PublicKey(row.lpWallet) : attestorPubkey(null)
      if (!owner) return null
      try {
        const read = await readReserve(await connect(), new PublicKey(market), owner)
        return reserveStatusLine(read, row)
      } catch {
        return reserveStatusLine(null, row)
      }
    },
    // The challenge round on chain; the indexed one when the chain cannot be read.
    round: async (marketId, dbRound) => {
      try {
        const program = new HoragonProgram({
          collateralMint: publicKeyArg(
            'HORAGON_COLLATERAL_MINT',
            env.HORAGON_COLLATERAL_MINT ?? DEVNET_MUSDC_MINT.toBase58(),
          ),
        })
        const gm = await program.fetchGameMarket(await connect(), BigInt(marketId))
        return gm ? gm.challengeCount : dbRound
      } catch {
        return dbRound
      }
    },
  }
}

/** `watchdog`'s chain-only Clutch Window check; skipped (with a line) when not configured. */
async function clutchWatchdog(alerts: Alerter): Promise<void> {
  const owner = attestorPubkey(null)
  if (!env.HORAGON_RPC_URL || !owner) {
    console.log('clutch-invariant skipped: HORAGON_RPC_URL or ATTESTOR_PUBKEY not set')
    return
  }
  try {
    const [rpc] = rpcEndpoints([env.HORAGON_RPC_URL], env.RPC_WS_URLS)
    if (!rpc) return
    const connection = makeConnection(rpc.url, rpc.wsUrl)
    await assertCluster(connection, cluster())
    const paged = await clutchInvariant(connection, collateralProgram(), owner, alerts)
    if (paged.length > 0) console.log(`clutch-invariant: ${paged.length} market(s) paged`)
  } catch (err) {
    console.error(`clutch-invariant could not run: ${err instanceof Error ? err.message : err}`)
  }
}

/** Runs `body` with the DB, closing it whatever happens. */
async function withDb(body: (db: Db) => Promise<void>): Promise<void> {
  const h = db()
  try {
    await body(h.db)
  } finally {
    await h.close()
  }
}

async function run(argv: string[]): Promise<void> {
  const { positionals, values } = parse(argv)
  const [command, ...args] = positionals
  const guardianKey = '.keys/guardian.json'
  const adminKey = '.keys/deployer.json'
  switch (command) {
    case 'status':
      return withDb((db) => status(db, values.date))
    case 'featured': {
      const [rawDate, ...ids] = args
      if (!rawDate || ids.length === 0 || ids.length > 4)
        throw new Error('usage: featured <gameDate> <gameId>... (1 to 4)')
      const date = gameDateArg(rawDate, 'gameDate')
      for (const id of ids)
        if (!GameIdSchema.safeParse(id).success) throw new Error(`"${id}" is not a game id`)
      return withDb(async (db) => {
        await setFeatured(db, date, ids)
        await logOps(db, { actor: 'admin', action: 'featured', detail: { date, ids } })
        console.log(`featured on ${date}: ${ids.join(', ')}`)
      })
    }
    case 'team': {
      // Team wallets (spec 6.4) are left out of every metric.
      if (args.length === 0) throw new Error('usage: team <pubkey>...')
      const wallets = args.map((a, i) => publicKeyArg(`pubkey ${i + 1}`, a).toBase58())
      return withDb(async (db) => {
        for (const w of wallets) await setWalletKind(db, w, 'team')
        await logOps(db, { actor: 'admin', action: 'team', detail: { wallets } })
        console.log(`team wallets: ${wallets.join(', ')}`)
      })
    }
    case 'flag': {
      // Tier 2 feature flags (spec 3.3); the API reads them on every request.
      const { name, on } = flagArgs(args)
      return withDb(async (db) => {
        await setFlag(db, name, on, 'ops')
        const flags = await readFlags(db)
        console.log(`${name} is now ${on ? 'on' : 'off'}`)
        for (const n of FLAG_NAMES) console.log(`  ${n.padEnd(20)} ${flags[n] ? 'on' : 'off'}`)
      })
    }
    case 'backfill-bot-memo': {
      // trades.bot_memo of the rows indexed before the column existed; safe to run again.
      const [rpc] = rpcEndpoints([need('HORAGON_RPC_URL')], env.RPC_WS_URLS)
      if (!rpc) throw new Error('HORAGON_RPC_URL is not set')
      const connection = makeConnection(rpc.url, rpc.wsUrl)
      await assertCluster(connection, cluster())
      return withDb(async (db) => {
        const result = await backfillBotMemo({
          db,
          getTransactions: (sigs) =>
            connection.getTransactions(sigs, {
              maxSupportedTransactionVersion: 0,
              commitment: 'confirmed',
            }),
          log: (line) => console.log(line),
        })
        await logOps(db, { actor: 'admin', action: 'backfill-bot-memo', detail: { ...result } })
        console.log(
          `done: ${result.read} read, ${result.bots} with the bot memo, ${result.left} left`,
        )
      })
    }
    case 'watchdog': {
      // Exit 2 while the keeper heartbeat is stale during a game window (watchdog.ts).
      const alerts = alerter()
      // Then the Clutch Window check, chain only (clutch-invariant); it runs even when the DB
      // part throws.
      try {
        await withDb(async (db) => {
          process.exitCode = await watchdogRun(db, alerts, Math.floor(Date.now() / 1000), log)
        })
      } finally {
        await clutchWatchdog(alerts)
      }
      return
    }
    case 'deploy-check': {
      // ops/deploy-keeper.sh runs it on the VPS before a deploy restarts the keeper (exit 2:
      // refused unless --force). The keeper's own window: KEEPER_TIMINGS over the defaults.
      const timings = timingsFrom(env.KEEPER_TIMINGS)
      return withDb(async (db) => {
        const now = Math.floor(Date.now() / 1000)
        const games = await listGames(db, {
          from: new Date((now - DEPLOY_CHECK_BACK_SECS) * 1000),
          to: new Date((now + timings.createLeadSecs + 1) * 1000),
          leagues: ['NBA'],
        })
        const blockers = deployBlockers(games, now, timings)
        for (const line of deployCheckLines(blockers, now)) console.log(line)
        process.exitCode = blockers.length > 0 ? 2 : 0
      })
    }
    case 'clutch-withdraw': {
      const gameId = args[0]
      if (!gameId) throw new Error('usage: clutch-withdraw <gameId> [--market <pubkey>]')
      return clutchWithdraw(gameId, values)
    }
    case 'clutch-check': {
      const gameId = args[0]
      if (!gameId) throw new Error('usage: clutch-check <gameId>')
      return withDb((d) => clutchCheckRun(d, gameId))
    }
    case 'help':
      console.log(USAGE)
      return
    case 'propose':
    case 'challenge':
    case 'halt': {
      const gameId = args[0]
      if (!gameId) throw new Error(`usage: ${command} <gameId>`)
      const proposal = command === 'propose' ? proposeArgs(gameId, values) : null
      const c = await setup(guardianKey, values.keypair)
      try {
        if (proposal) await propose(c, gameId, proposal)
        else if (command === 'challenge') await challenge(c, gameId)
        else await halt(c, gameId)
      } finally {
        await c.close()
      }
      return
    }
    case 'init-config':
    case 'pause':
    case 'resume':
    case 'fund-authority': {
      // Arguments are checked before anything connects.
      const init = command === 'init-config' ? initConfigArgs(values) : null
      const amount = args[0] ?? ''
      const lamports = command === 'fund-authority' ? solToLamports(amount) : 0
      const c = await setup(adminKey, values.keypair)
      try {
        if (init) await initConfig(c, init)
        else if (command === 'fund-authority') await fundAuthority(c, amount, lamports)
        else await setPaused(c, command === 'pause')
      } finally {
        await c.close()
      }
      return
    }
    default:
      throw new Error(command ? `unknown command "${command}"\n${USAGE}` : USAGE)
  }
}

run(process.argv.slice(2)).then(
  // Exit explicitly: an idle socket must not keep a oneshot unit (the watchdog) running.
  () => process.exit(process.exitCode ?? 0),
  (err) => {
    const report = opsErrorReport(err)
    for (const line of report.lines) console.error(line)
    process.exit(report.exitCode)
  },
)
