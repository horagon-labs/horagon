// What a person runs for the Clutch Window (docs/clutch-window.md 5.3): the guardian halt (H3)
// that takes the team liquidity out in the same transaction when it can, `clutch-withdraw`, the
// `status` line and the `clutch-check` dry run. `ops/cli.ts` wires these to the command line;
// they print through `print` and touch the DB only when one is given (null: the DB is down).
import { type ClutchRow, type Db, type GameRow, getClutch, logOps, updateClutch } from '@horagon/db'
import {
  decodeMarketAccount,
  errorSummary,
  HEAVY_IX_COMPUTE_UNITS,
  type HoragonProgram,
} from '@horagon/sdk'
import { type Connection, type Keypair, PublicKey } from '@solana/web3.js'
import { ProgramFailure, type SendResult, type TxSender } from '../executor'
import { type MarketView, priceOf } from './chain'
import type { ClutchSettings } from './config'
import { clutchCheck } from './detector'
import {
  absenceConfirmed,
  bundleDecision,
  haltInstructions,
  type ReserveRead,
  type ReserveShares,
  readReserve,
  reserveWithdrawInstructions,
} from './halt-bundle'
import { WITHDRAW_COMPUTE_UNITS } from './reserve'

/** The halt's priority, as the keeper's and the CLI's plain halt. */
export const OPS_HALT_PRIORITY = 200_000

export interface OpsDeps {
  connection: Pick<Connection, 'getAccountInfoAndContext' | 'getAccountInfo'>
  program: HoragonProgram
  sender: Pick<TxSender, 'send'>
  /** null: the DB could not be reached; the chain work still runs. */
  db: Db | null
  print: (line: string) => void
}

export const withdrawLine = (gameId: string) =>
  `Team liquidity is still in ${gameId}. Withdraw it now: horagon-ops clutch-withdraw ${gameId} (needs ATTESTOR_KEYPAIR).`

export const noReserveLine = (gameId: string) => `No team liquidity left in ${gameId}.`

/** The row of a market, or null when there is none or the DB cannot be read. */
async function rowOf(db: Db | null, market: string): Promise<ClutchRow | null> {
  if (!db) return null
  try {
    return await getClutch(db, market)
  } catch {
    return null
  }
}

/** Whose LpPosition to read: the row's wallet, else the configured attestor. */
export function reserveOwner(row: ClutchRow | null, configured: PublicKey | null): string | null {
  return row?.lpWallet ?? configured?.toBase58() ?? null
}

async function readOrNull(
  d: OpsDeps,
  market: PublicKey,
  owner: PublicKey,
): Promise<ReserveRead | null> {
  try {
    return await readReserve(d.connection, market, owner)
  } catch {
    return null
  }
}

/** Someone else halted already: the plain halt would fail the same way. */
const isBadStatus = (err: ProgramFailure) =>
  err.program === 'horagon' && err.errorName === 'BadStatus'

const hasShares = (r: ReserveRead | null): r is Extract<ReserveRead, { kind: 'present' }> =>
  r?.kind === 'present' && r.shares > 0n

export type CliHaltPlan =
  | { kind: 'bundle'; reserve: ReserveShares; attestor: Keypair }
  | { kind: 'plain'; why: 'none' | 'unread' | 'no-key' }

/** H3's decision: bundle only with shares read on chain and the attestor key that owns them. */
export function cliHaltPlan(
  read: ReserveRead | null,
  owner: PublicKey | null,
  attestor: Keypair | null,
): CliHaltPlan {
  if (owner === null || read === null) return { kind: 'plain', why: 'unread' }
  if (!hasShares(read)) return { kind: 'plain', why: 'none' }
  if (!attestor?.publicKey.equals(owner)) return { kind: 'plain', why: 'no-key' }
  return { kind: 'bundle', reserve: { lp: owner, shares: read.shares }, attestor }
}

export interface CliHaltInput {
  gameId: string
  marketId: bigint
  guardian: Keypair
  attestor: Keypair | null
  /** ATTESTOR_PUBKEY, or the loaded attestor key's: the owner to read without a row. */
  attestorPubkey: PublicKey | null
}

/**
 * H3: the guardian halt. Never refused because of the reserve: without the attestor key, or when
 * the bundle fails, it halts plain and prints the `clutch-withdraw` line.
 */
export async function cliHalt(
  d: OpsDeps,
  h: CliHaltInput,
): Promise<{ result: SendResult; bundled: boolean }> {
  const a = d.program.addresses(h.marketId)
  const market = a.market.toBase58()
  const row = await rowOf(d.db, market)
  const ownerKey = reserveOwner(row, h.attestorPubkey ?? h.attestor?.publicKey ?? null)
  const owner = ownerKey ? new PublicKey(ownerKey) : null
  const read = owner ? await readOrNull(d, a.market, owner) : null
  const plan = cliHaltPlan(read, owner, h.attestor)
  const plain = () => sendHalt(d, h, null)
  if (plan.kind === 'plain') {
    if (plan.why === 'no-key') {
      d.print(withdrawLine(h.gameId))
      await opsLog(d, { action: 'clutch-unbundled', gameId: h.gameId, market })
    } else if (plan.why === 'unread') {
      d.print(
        `Team liquidity in ${h.gameId} could not be read; check it after the halt: horagon-ops clutch-withdraw ${h.gameId}`,
      )
    }
    return { result: await plain(), bundled: false }
  }
  let result: SendResult
  try {
    result = await sendHalt(d, h, plan)
  } catch (err) {
    if (!(err instanceof ProgramFailure)) throw err
    d.print(
      `The halt with the team liquidity failed (${errorSummary(err).message}); halting without it.`,
    )
    d.print(withdrawLine(h.gameId))
    await opsLog(d, { action: 'clutch-unbundled', gameId: h.gameId, market })
    if (isBadStatus(err)) throw err
    return { result: await plain(), bundled: false }
  }
  if (result.signature && d.db) {
    await safely(() =>
      updateClutch(d.db as Db, market, {
        state: 'withdrawn',
        withdrawSig: result.signature,
        withdrawPath: 'cli',
        withdrawnAt: new Date(),
      }),
    )
  }
  return { result, bundled: true }
}

function sendHalt(
  d: OpsDeps,
  h: CliHaltInput,
  plan: Extract<CliHaltPlan, { kind: 'bundle' }> | null,
): Promise<SendResult> {
  const a = d.program.addresses(h.marketId)
  const me = h.guardian.publicKey
  return d.sender.send({
    label: `halt ${h.gameId} (guardian)`,
    instructions: haltInstructions({
      program: d.program,
      signer: me,
      payer: me,
      marketId: h.marketId,
      reserve: plan?.reserve ?? null,
    }),
    ...(plan ? { signers: [plan.attestor] } : {}),
    computeUnits: plan ? 1_400_000 : HEAVY_IX_COMPUTE_UNITS,
    priorityMicroLamports: OPS_HALT_PRIORITY,
    // A null read (a lagging RPC) proves nothing: only a GameMarket seen not open is halted,
    // and a bundle is done only once its reserve is gone too.
    isDone: async () => {
      const gm = await d.program.fetchGameMarket(d.connection as Connection, h.marketId)
      if (gm === null || gm.status === 'open') return false
      if (!plan) return true
      return absenceConfirmed(await readReserve(d.connection, a.market, plan.reserve.lp), null)
    },
  })
}

/**
 * `clutch-withdraw`: every reserve share out, with the YES and NO ATAs. Idempotent: with no
 * shares it prints the "No team liquidity" line and sends nothing. Null when nothing was sent.
 */
export async function opsWithdraw(
  d: OpsDeps,
  w: { gameId: string; marketId: bigint; attestor: Keypair },
): Promise<SendResult | null> {
  const a = d.program.addresses(w.marketId)
  const me = w.attestor.publicKey
  const read = await readReserve(d.connection, a.market, me)
  if (!hasShares(read)) {
    d.print(noReserveLine(w.gameId))
    return null
  }
  const res = await d.sender.send({
    label: `clutch-withdraw ${w.gameId} (ops)`,
    instructions: reserveWithdrawInstructions({
      program: d.program,
      marketId: w.marketId,
      reserve: { lp: me, shares: read.shares },
      payer: me,
      withAtas: true,
    }),
    computeUnits: WITHDRAW_COMPUTE_UNITS,
    priorityMicroLamports: OPS_HALT_PRIORITY,
    isDone: async () => absenceConfirmed(await readReserve(d.connection, a.market, me), null),
  })
  d.print(`Team liquidity withdrawn from ${w.gameId} (${res.signature ?? 'already on chain'}).`)
  const market = a.market.toBase58()
  const row = await rowOf(d.db, market)
  if (d.db && row && row.state !== 'collected') {
    await safely(() =>
      updateClutch(d.db as Db, market, {
        state: 'withdrawn',
        withdrawSig: row.withdrawSig ?? res.signature,
        withdrawPath: row.withdrawPath ?? 'ops',
        withdrawnAt: row.withdrawnAt ?? new Date(),
      }),
    )
  }
  await opsLog(d, {
    action: 'clutch-withdraw',
    gameId: w.gameId,
    market,
    sig: res.signature,
    detail: { path: 'ops', shares: read.shares.toString() },
  })
  return res
}

/** The market id of a pm-AMM market read from the chain (`clutch-withdraw --market`). */
export async function marketIdOnChain(
  d: Pick<OpsDeps, 'connection' | 'program'>,
  market: PublicKey,
): Promise<bigint> {
  const info = await d.connection.getAccountInfo(market, 'confirmed')
  if (!info) throw new Error(`no pm-AMM market at ${market.toBase58()}`)
  const m = decodeMarketAccount(info)
  if (!m.authority.equals(d.program.authority))
    throw new Error(`${market.toBase58()} is not a Horagon market`)
  return m.marketId
}

/** `status`: the reserve's shares on chain and its row, in one line. */
export function reserveStatusLine(read: ReserveRead | null, row: ClutchRow | null): string {
  const chain =
    read === null
      ? 'reserve:unread'
      : read.kind === 'present'
        ? `reserve:${read.shares}`
        : 'reserve:none'
  const db = row ? `clutch:${row.state}${row.withdrawPath ? `/${row.withdrawPath}` : ''}` : ''
  return [chain, db].filter(Boolean).join('  ')
}

async function opsLog(
  d: OpsDeps,
  e: { action: string; gameId: string; market: string; sig?: string | null; detail?: object },
): Promise<void> {
  if (!d.db) return
  const db = d.db
  await safely(() =>
    logOps(db, {
      actor: 'ops',
      action: e.action,
      gameId: e.gameId,
      market: e.market,
      sig: e.sig ?? null,
      detail: (e.detail ?? {}) as Record<string, unknown>,
    }),
  )
}

/** A DB write after the chain work: a failure is printed, never thrown. */
async function safely(write: () => Promise<unknown>): Promise<void> {
  try {
    await write()
  } catch (err) {
    console.warn(`DB write skipped: ${errorSummary(err).message}`)
  }
}

/** `clutch-check`: what the detector and a halt would do now. Reads only; sends nothing. */
export function clutchDryRunLines(p: {
  game: Pick<
    GameRow,
    'league' | 'status' | 'period' | 'clockSecs' | 'homeScore' | 'awayScore' | 'feedUpdatedAt'
  >
  view: MarketView
  chainTime: number
  now: number
  settings: ClutchSettings
  /** CLUTCH_MODE not off, KEEPER_CLUTCH valid and FLAG_CLUTCH on. */
  enabled: boolean
  row: ClutchRow | null
  /** The attestor (the reserve's owner). */
  owner: PublicKey
}): string[] {
  const { game: g, view: v } = p
  const endTs = v.gm?.endTs ?? v.pool?.endTs ?? 0
  const check = clutchCheck(
    {
      league: g.league,
      kind: 0,
      feed: {
        status: g.status as 'live',
        period: g.period,
        clockSecs: g.clockSecs,
        homeScore: g.homeScore,
        awayScore: g.awayScore,
      },
      feedSeenAt: g.feedUpdatedAt ? Math.floor(g.feedUpdatedAt.getTime() / 1000) : null,
      now: p.now,
      price: priceOf(v, p.chainTime),
      gmStatus: v.gm?.status ?? null,
      authorityShares: v.authorityShares,
      haltPlanned: false,
      chainTime: p.chainTime,
      endTs,
      hasRow: p.row !== null,
      inFlight: false,
      enabled: p.enabled,
    },
    p.settings,
  )
  const bundle = bundleDecision({
    lp: p.owner,
    read: v.reserve,
    row: p.row,
    depositInFlight: false,
    chainTime: p.chainTime,
    endTs,
  })
  return [
    check.fires
      ? `detector: would fire (Q${check.trigger.period} ${check.trigger.clockSecs}s, ${check.trigger.awayScore}-${check.trigger.homeScore}, price ${check.trigger.price.toFixed(3)})`
      : `detector: would not fire (${check.reason})`,
    bundle.bundle
      ? `halt now: bundle withdraw of ${bundle.bundle.shares} shares`
      : `halt now: plain (${bundle.why})`,
    reserveStatusLine(v.reserve, p.row),
    'dry run: nothing was sent',
  ]
}
