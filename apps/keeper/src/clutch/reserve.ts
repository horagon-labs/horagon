// The reserve deposit and withdraw (docs/clutch-window.md 4 and 5): team liquidity from the
// attestor's mUSDC, once per market, when a game gets close late. The row is written before any
// send and every signed attempt is on it before its send, so a crash never leads to a second
// deposit: the watcher settles a pending row from chain state. A guard swap of 1 mUSDC rides in
// the deposit transaction, so the deposit reverts on an emptied pool (6004) or after end_ts
// (6002) instead of re-opening a halted market at 50/50.
import {
  appendClutchAttempt,
  type ClutchRow,
  type Db,
  getClutch,
  logOps,
  reserveClutch,
  updateClutch,
} from '@horagon/db'
import {
  buildDepositLiquidityIx,
  buildSwapIx,
  decodeClockSysvar,
  decodeGameMarket,
  decodeLpPosition,
  decodeMarketAccount,
  depthOf,
  errorSummary,
  HEAVY_IX_COMPUTE_UNITS,
  type HoragonProgram,
  liveMarket,
  lpPositionAddress,
  type MarketAccount,
  quoteSwap,
  toPoolState,
  withDeposit,
} from '@horagon/sdk'
import { createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token'
import {
  type Connection,
  type Keypair,
  SYSVAR_CLOCK_PUBKEY,
  type TransactionInstruction,
} from '@solana/web3.js'
import type { Logger } from 'pino'
import type { Alerter } from '../alerts'
import {
  AttemptAborted,
  PreconditionFailed,
  ProgramFailure,
  type SendResult,
  type TxSender,
} from '../executor'
import { ataOf, findLpSignature, tokenAmount, tokenDelta } from './chain'
import type { ClutchSettings } from './config'
import type { ClutchTrigger } from './detector'
import { absenceConfirmed, readReserve, reserveWithdrawInstructions } from './halt-bundle'
import type { PushJob } from './push'
import { clutchPushText } from './text'

export const USDC = 1_000_000n
/**
 * The whole transaction maximum. Measured on a local chain (docs/clutch-window.md 4.3): the
 * deposit with its guard swap consumes 1.07M CU at YES 0.5 and runs out of 1.4M at 0.10/0.90;
 * 400,000 ran out inside the guard swap at every price.
 */
export const DEPOSIT_COMPUTE_UNITS = HEAVY_IX_COMPUTE_UNITS
/**
 * The whole transaction maximum. Measured (5.1): a standalone withdraw consumes 339k-356k CU at
 * YES 0.5 and 563k-575k at 0.02/0.98, so 400,000 left a reserve in a halted pool. Kept at the
 * maximum: the priority fee on the whole limit is 0.00028 SOL at the halt priority (200,000
 * micro-lamports per CU) and 0.0028 SOL at the sender's cap, far under the deposit's 0.2 SOL gate.
 */
export const WITHDRAW_COMPUTE_UNITS = HEAVY_IX_COMPUTE_UNITS
/** pm-AMM MarketAlreadyResolved: a withdraw after `finalize` (measured, 4.3 and 6.2). */
const MARKET_ALREADY_RESOLVED = 6000
/** pm-AMM MarketExpired: a swap at or after end_ts. */
const MARKET_EXPIRED = 6002
/** pm-AMM: InsufficientLiquidity (empty pool) and MarketExpired (at or after end_ts). */
const TRADING_STOPPED = new Set([6004, MARKET_EXPIRED])
/**
 * Precondition reasons (`blocked`) that mean the market stopped trading, or is about to: no push
 * then, because its text promises the market is open until the final.
 */
const STOPPED_REASONS: ReadonlySet<string> = new Set([
  'market not open',
  'Authority LpPosition absent',
  'pool empty',
  'market resolved',
  'too close to end_ts',
])

export interface ClutchDeps {
  db: Db
  /** The runner's sender: attestor as payer, at most 3 attempts. */
  sender: TxSender
  program: HoragonProgram
  attestor: Keypair
  alerts: Alerter
  log: Logger
  now: () => number
  priority: { normal: number; halt: number }
  settings: ClutchSettings
  push: { enqueue(job: PushJob): void }
  /** Seeds of the next 36 h (treasury.ts `upcomingSeeds`). */
  upcomingSeeds: () => Promise<bigint[]>
  /** The treasury's top-up target for those seeds (treasury.ts `topUpTarget`). */
  topUpTarget: (seeds: readonly bigint[]) => bigint
  minLamports: bigint
}

export interface DepositJob {
  gameId: string
  away: string
  home: string
  marketId: bigint
  endTs: number
  mode: 'on' | 'dry'
  trigger: ClutchTrigger
  /** Unix seconds of the newest feed read of this game. */
  feedSeenAt: () => number | null
}

export type DepositOutcome =
  | 'aborted'
  | 'raced'
  | 'dry-run'
  | 'skipped'
  | 'active'
  | 'late'
  | 'failed'
  | 'pending'

/** One read of everything a deposit depends on (4.3 step 1). */
export interface PreRead {
  slot: number
  chainTime: number
  gmStatus: string | null
  authorityShares: bigint | null
  pool: MarketAccount | null
  usdc: bigint
  treasury: bigint
  lamports: bigint
}

const conn = (d: Pick<ClutchDeps, 'sender'>): Connection => d.sender.connection

export async function preRead(d: ClutchDeps, marketId: bigint, minContextSlot?: number) {
  const a = d.program.addresses(marketId)
  const res = await conn(d).getMultipleAccountsInfoAndContext(
    [
      a.gameMarket,
      a.lpPosition,
      a.market,
      SYSVAR_CLOCK_PUBKEY,
      ataOf(d.program.collateralMint, d.attestor.publicKey),
      d.program.treasury,
      d.attestor.publicKey,
    ],
    { commitment: 'confirmed', ...(minContextSlot !== undefined ? { minContextSlot } : {}) },
  )
  const [gm, auth, pool, clock, usdc, treasury, wallet] = res.value
  if (!clock) throw new Error('the Clock sysvar did not answer')
  return {
    slot: res.context.slot,
    chainTime: decodeClockSysvar(clock.data).unixTimestamp,
    gmStatus: gm ? decodeGameMarket(gm, d.program.programId).status : null,
    authorityShares: auth ? decodeLpPosition(auth.data).shares : null,
    pool: pool ? decodeMarketAccount(pool) : null,
    usdc: tokenAmount(usdc ?? null),
    treasury: tokenAmount(treasury ?? null),
    lamports: BigInt(wallet?.lamports ?? 0),
  } satisfies PreRead
}

/** Why a deposit must not go out now (4.3 step 1), or null. */
export function blocked(
  r: PreRead,
  s: ClutchSettings,
  endTs: number,
  fresh: boolean,
): string | null {
  if (r.gmStatus !== 'open') return 'market not open'
  if (r.authorityShares === null || r.authorityShares <= 0n) return 'Authority LpPosition absent'
  if (!r.pool || r.pool.totalLpShares === 0n) return 'pool empty'
  if (r.pool.resolved) return 'market resolved'
  // The detector's band, again on this read: the deposit's compute fit depends on it (2.1).
  const price = liveMarket(r.pool, r.chainTime).price
  if (price === null || price < s.minPrice || price > s.maxPrice) return 'price outside the band'
  if (r.chainTime > endTs - s.endGuardSecs) return 'too close to end_ts'
  if (!fresh) return 'feed stale'
  return null
}

/** 'balance' or 'sol' when the wallet cannot pay; the reserve only uses mUSDC above the top-up need. */
export function shortOf(
  r: PreRead,
  need: bigint,
  amount: bigint,
  minLamports: bigint,
): 'balance' | 'sol' | null {
  if (r.usdc - need < amount) return 'balance'
  if (r.lamports < minLamports) return 'sol'
  return null
}

/** The guard swap: buys the side priced at or under 0.5, with the quote less 5% as minOut. */
export function guardSwap(
  d: Pick<ClutchDeps, 'program' | 'attestor'>,
  pool: MarketAccount,
  amount: bigint,
  t: number,
): { ix: TransactionInstruction; move: number } {
  const price = liveMarket(pool, t).price ?? 0.5
  const direction = price <= 0.5 ? 'usdcToYes' : 'usdcToNo'
  const q = quoteSwap({
    pool: toPoolState(pool),
    direction,
    amountIn: amount,
    now: t,
    slippageBps: 500,
  })
  const ix = buildSwapIx({
    user: d.attestor.publicKey,
    market: d.program.addresses(pool.marketId).market,
    collateralMint: d.program.collateralMint,
    authority: pool.authority,
    direction,
    amountIn: amount,
    minOut: q.minOut,
  })
  return { ix, move: Math.abs(q.priceAfter - q.priceBefore) }
}

/** [ATA mUSDC, ATA YES, ATA NO, guard swap, deposit_liquidity] (4.3 step 4). */
export function depositInstructions(
  d: Pick<ClutchDeps, 'program' | 'attestor'>,
  pool: MarketAccount,
  amount: bigint,
  guard: bigint,
  t: number,
): { instructions: TransactionInstruction[]; guardMove: number } {
  const me = d.attestor.publicKey
  const a = d.program.addresses(pool.marketId)
  const atas = [d.program.collateralMint, a.yesMint, a.noMint].map((mint) =>
    createAssociatedTokenAccountIdempotentInstruction(me, ataOf(mint, me), me, mint),
  )
  const g = guardSwap(d, pool, guard, t)
  const deposit = buildDepositLiquidityIx({
    signer: me,
    market: a.market,
    collateralMint: d.program.collateralMint,
    amount,
  })
  return { instructions: [...atas, g.ix, deposit], guardMove: g.move }
}

function pushJob(j: DepositJob, market: string, deposited: boolean): PushJob {
  return {
    market,
    gameId: j.gameId,
    teams: [j.away, j.home],
    payload: clutchPushText({
      gameId: j.gameId,
      away: j.away,
      home: j.home,
      awayScore: j.trigger.awayScore,
      homeScore: j.trigger.homeScore,
      period: j.trigger.period,
      clockSecs: j.trigger.clockSecs,
      deposited,
    }),
  }
}

/** The whole deposit (4.3, 4.4): one call per firing, run on the runner. */
export async function depositReserve(d: ClutchDeps, j: DepositJob): Promise<DepositOutcome> {
  const s = d.settings
  const amount = BigInt(s.amountUsdc) * USDC
  const guard = BigInt(s.guardSwapUsdc) * USDC
  const market = d.program.addresses(j.marketId).market.toBase58()
  const fresh = () => {
    const at = j.feedSeenAt()
    return at !== null && d.now() - at <= s.feedFreshSecs
  }
  const need = async (r: PreRead) => {
    const target = d.topUpTarget(await d.upcomingSeeds())
    return r.treasury >= target ? 0n : target - r.treasury
  }
  let before: PreRead
  try {
    before = await preRead(d, j.marketId)
  } catch (err) {
    d.log.warn({ gameId: j.gameId, error: errorSummary(err).message }, 'clutch pre-read failed')
    return 'aborted'
  }
  const why = blocked(before, s, j.endTs, fresh())
  if (why) {
    d.log.info({ gameId: j.gameId, why }, 'clutch deposit not sent')
    return 'aborted'
  }
  const row = {
    market,
    gameId: j.gameId,
    lpWallet: d.attestor.publicKey.toBase58(),
    period: j.trigger.period,
    clockSecs: j.trigger.clockSecs,
    homeScore: j.trigger.homeScore,
    awayScore: j.trigger.awayScore,
    amount,
  }
  if (j.mode === 'dry') {
    if (!(await reserveClutch(d.db, { ...row, state: 'skipped', skipReason: 'dry-run' })))
      return 'raced'
    d.log.info({ gameId: j.gameId, trigger: j.trigger }, 'clutch dry run: would deposit')
    d.push.enqueue(pushJob(j, market, false))
    return 'dry-run'
  }
  const short = shortOf(before, await need(before), amount + guard, d.minLamports)
  if (short) {
    if (!(await reserveClutch(d.db, { ...row, state: 'skipped', skipReason: short })))
      return 'raced'
    d.log.warn({ gameId: j.gameId, reason: short }, 'clutch skipped')
    await d.alerts.send(
      `clutch-skipped:${j.gameId}`,
      `Team liquidity skipped for ${j.away}@${j.home}: the keeper wallet is short of ${short === 'sol' ? 'SOL' : 'mUSDC above the treasury top-up need'}`,
    )
    d.push.enqueue(pushJob(j, market, false))
    return 'skipped'
  }
  const pool = before.pool as MarketAccount
  if (!(await reserveClutch(d.db, { ...row, state: 'pending', sentAt: new Date() }))) return 'raced'
  const { instructions, guardMove } = depositInstructions(d, pool, amount, guard, before.chainTime)
  let res: SendResult
  try {
    res = await d.sender.send({
      label: `clutch-deposit ${j.gameId}`,
      instructions,
      computeUnits: DEPOSIT_COMPUTE_UNITS,
      priorityMicroLamports: d.priority.normal,
      precheck: async () => {
        const r = await preRead(d, j.marketId)
        return (
          blocked(r, s, j.endTs, fresh()) ??
          shortOf(r, await need(r), amount + guard, d.minLamports) ??
          true
        )
      },
      onAttempt: async (sig, height) => {
        if (!(await appendClutchAttempt(d.db, market, sig, BigInt(height))))
          throw new Error('the clutch row is no longer pending')
      },
      isDone: async () => {
        const r = await readReserve(
          conn(d),
          d.program.addresses(j.marketId).market,
          d.attestor.publicKey,
        )
        return r.kind === 'present' && r.shares > 0n
      },
    })
  } catch (err) {
    const { out, stopped } = await depositFailed(d, j, market, err)
    // The push says the market is open until the final: never sent once trading has stopped.
    if (!stopped) d.push.enqueue(pushJob(j, market, false))
    return out
  }
  return confirmed(d, j, market, res, before, guardMove)
}

interface FailedDeposit {
  out: DepositOutcome
  /** The failure shows the market had stopped trading (or was about to). */
  stopped: boolean
}

async function depositFailed(
  d: ClutchDeps,
  j: DepositJob,
  market: string,
  err: unknown,
): Promise<FailedDeposit> {
  const fail = (error: string) => updateClutch(d.db, market, { state: 'failed', error })
  if (err instanceof PreconditionFailed && err.sent === 0) {
    await fail(`precondition: ${err.reason}`)
    d.log.info({ gameId: j.gameId, reason: err.reason }, 'clutch deposit stopped before sending')
    return { out: 'failed', stopped: STOPPED_REASONS.has(err.reason) }
  }
  if (err instanceof ProgramFailure) {
    if (err.program === 'pm-amm' && err.code !== null && TRADING_STOPPED.has(err.code)) {
      await fail('guard: trading had stopped')
      d.log.info(
        { gameId: j.gameId, code: err.code },
        'clutch guard swap refused: trading had stopped',
      )
      return { out: 'failed', stopped: true }
    }
    const message = errorSummary(err).message
    await fail(message)
    await d.alerts.send(
      `clutch-failed:${j.gameId}`,
      `Team liquidity deposit for ${j.gameId} was rejected: ${message}`,
    )
    return { out: 'failed', stopped: false }
  }
  // UnresolvedAttempt, gave up, AttemptAborted, a precondition after a send: the row stays
  // pending with its attempts; the watcher decides by signature status and block height.
  const kind = err instanceof AttemptAborted ? 'attempt not recorded' : 'unresolved'
  d.log.warn({ gameId: j.gameId, kind, error: errorSummary(err).message }, 'clutch deposit pending')
  return { out: 'pending', stopped: false }
}

/** After the deposit landed (4.3 steps 5-7). */
async function confirmed(
  d: ClutchDeps,
  j: DepositJob,
  market: string,
  res: SendResult,
  before: PreRead,
  guardMove: number,
): Promise<DepositOutcome> {
  const marketKey = d.program.addresses(j.marketId).market
  const me = d.attestor.publicKey
  let sig = res.signature
  let slot = res.slot ?? null
  if (!sig) {
    const row = await getClutch(d.db, market)
    const found = await findLpSignature(conn(d), {
      lpPosition: lpPositionAddress(marketKey, me),
      lp: me,
      name: 'deposit_liquidity',
      tried: row?.attemptSigs ?? [],
    }).catch(() => null)
    sig = found?.signature ?? null
    slot = found?.slot ?? slot
  }
  let after: PreRead
  let mine: { shares: bigint; slot: number }
  try {
    after = await preRead(d, j.marketId, slot ?? undefined)
    const r = await readReserve(conn(d), marketKey, me, slot ?? undefined)
    if (r.kind !== 'present') throw new Error('reserve LpPosition not seen yet')
    mine = { shares: r.shares, slot: r.slot }
  } catch (err) {
    // The watcher (W1) makes the row active from its own read.
    d.log.warn({ gameId: j.gameId, error: errorSummary(err).message }, 'clutch after-read failed')
    if (sig) await updateClutch(d.db, market, { depositSig: sig })
    d.push.enqueue(pushJob(j, market, true))
    return 'pending'
  }
  const spent = sig
    ? await tokenDelta(conn(d), sig, me, d.program.collateralMint).catch(() => null)
    : null
  await updateClutch(d.db, market, {
    state: 'active',
    depositSig: sig,
    depositSlot: slot !== null ? BigInt(slot) : null,
    lpSeenSlot: BigInt(mine.slot),
    depositedAt: new Date(),
    shares: mine.shares.toString(),
    spentUsdc: spent !== null ? -spent : null,
    ...depthPatch(before, after, d.settings, guardMove, mine.shares),
  })
  await logOps(d.db, {
    actor: 'keeper',
    action: 'clutch-deposit',
    gameId: j.gameId,
    market,
    sig,
    detail: {
      amount: (BigInt(d.settings.amountUsdc) * USDC).toString(),
      shares: mine.shares.toString(),
    },
  })
  const late = after.gmStatus !== 'open' || after.authorityShares === null
  if (late) {
    // Trading had stopped: no push, its text would promise an open market.
    d.log.warn({ gameId: j.gameId }, 'clutch deposit landed after the market stopped trading')
    await d.alerts.send(
      `clutch-late-deposit:${j.gameId}`,
      `Team liquidity landed in ${j.gameId} after its market stopped trading; withdrawing it now`,
    )
    await withdrawReserve(d, {
      gameId: j.gameId,
      marketId: j.marketId,
      endTs: j.endTs,
      path: 'late',
      halted: true,
    })
    return 'late'
  }
  await d.alerts.send(
    `clutch:${j.gameId}`,
    `Team liquidity +${d.settings.amountUsdc} mUSDC in ${j.away}@${j.home} at Q${j.trigger.period} ${j.trigger.clockSecs}s left (${sig ?? 'signature unknown'})`,
  )
  d.push.enqueue(pushJob(j, market, true))
  return 'active'
}

/** The depth measure (4.3 step 6): before and after at one chain time, measured and simulated. */
export function depthPatch(
  before: PreRead,
  after: PreRead,
  s: ClutchSettings,
  guardMove: number,
  reserveShares: bigint,
) {
  if (!before.pool || !after.pool) return {}
  const t = after.chainTime
  const probe = BigInt(s.depthProbeUsdc) * USDC
  const b = depthOf(toPoolState(before.pool), t, probe)
  const a = depthOf(toPoolState(after.pool), t, probe)
  const simPool = withDeposit(toPoolState(before.pool), BigInt(s.amountUsdc) * USDC, t)
  const sim = simPool ? depthOf(simPool, t, probe) : null
  if (!b) return {}
  const pb = liveMarket(before.pool, t).price
  const pa = liveMarket(after.pool, t).price
  const clean =
    after.pool.totalLpShares === before.pool.totalLpShares + reserveShares &&
    pb !== null &&
    pa !== null &&
    Math.abs(pa - pb) <= guardMove + 0.001
  return {
    priceAtDeposit: pb,
    lEffBefore: b.lEff,
    lEffAfter: a?.lEff ?? null,
    impactBeforeBps: b.impactBps,
    impactAfterBps: a?.impactBps ?? null,
    impactAfterSimBps: sim?.impactBps ?? null,
    depthClean: a ? clean : false,
    depthAt: new Date(t * 1000),
  }
}

export interface WithdrawJob {
  gameId: string
  marketId: bigint
  endTs: number
  path: 'watcher' | 'horn' | 'split' | 'late'
  /** The market had halted (or was not open): pages `clutch-withdrawn-late`. */
  halted: boolean
}

/**
 * Every reserve share out (W2, W5, the split path, a late deposit): `withdraw_liquidity` with its
 * ATAs at the halt priority. `withdrawn` is written only from a confirmed signature; an
 * already-done answer leaves the row to the watcher's confirmed read (W3).
 */
export async function withdrawReserve(
  d: ClutchDeps,
  w: WithdrawJob,
): Promise<'withdrawn' | 'none' | 'done' | 'refused'> {
  const marketKey = d.program.addresses(w.marketId).market
  const market = marketKey.toBase58()
  const me = d.attestor.publicKey
  const read = await readReserve(conn(d), marketKey, me)
  if (read.kind !== 'present' || read.shares <= 0n) return 'none'
  let row: ClutchRow | null = null
  try {
    row = await getClutch(d.db, market)
  } catch {}
  let res: SendResult
  try {
    res = await d.sender.send({
      label: `clutch-withdraw ${w.gameId}`,
      instructions: reserveWithdrawInstructions({
        program: d.program,
        marketId: w.marketId,
        reserve: { lp: me, shares: read.shares },
        payer: me,
        withAtas: true,
      }),
      computeUnits: WITHDRAW_COMPUTE_UNITS,
      priorityMicroLamports: d.priority.halt,
      isDone: async () => absenceConfirmed(await readReserve(conn(d), marketKey, me), row),
    })
  } catch (err) {
    if (err instanceof ProgramFailure && (await refusedAsExpired(d, err, w.endTs))) {
      await updateClutch(d.db, market, { state: 'withdrawn', withdrawRefused: true })
      d.log.warn(
        { gameId: w.gameId, error: errorSummary(err).message },
        'clutch withdraw refused after end_ts',
      )
      return 'refused'
    }
    await d.alerts.send(
      `clutch-stuck:${w.gameId}`,
      `Team liquidity is still in ${w.gameId}: the withdraw failed (${errorSummary(err).message}); the keeper retries every tick, or run horagon-ops clutch-withdraw ${w.gameId}`,
    )
    throw err
  }
  if (!res.signature) return 'done'
  await updateClutch(d.db, market, {
    state: 'withdrawn',
    withdrawSig: res.signature,
    withdrawPath: w.path,
    withdrawnAt: new Date(),
  })
  await logOps(d.db, {
    actor: 'keeper',
    action: 'clutch-withdraw',
    gameId: w.gameId,
    market,
    sig: res.signature,
    detail: { path: w.path, shares: read.shares.toString() },
  })
  if (w.halted && (w.path === 'watcher' || w.path === 'late')) {
    await d.alerts.send(
      `clutch-withdrawn-late:${w.gameId}`,
      `Team liquidity was withdrawn from ${w.gameId} after its market had halted (${res.signature})`,
    )
  }
  return 'withdrawn'
}

/**
 * A withdraw refusal that proves no swap can trade the reserve any more: pm-AMM's
 * MarketAlreadyResolved (the code a withdraw gets after `finalize`, measured) or MarketExpired,
 * or another program error with a fresh Clock read at or past end_ts. A runtime failure (the
 * compute limit) is never a refusal, whatever the Clock says: it is retried and pages. The
 * keeper's wall clock is not evidence (devnet's Clock can lag it); anything else is retried.
 */
export async function refusedAsExpired(
  d: Pick<ClutchDeps, 'sender'>,
  err: ProgramFailure,
  endTs: number,
): Promise<boolean> {
  if (
    err.program === 'pm-amm' &&
    (err.code === MARKET_ALREADY_RESOLVED || err.code === MARKET_EXPIRED)
  )
    return true
  if (err.program === 'runtime' || err.code === null) return false
  try {
    const clock = await conn(d).getAccountInfo(SYSVAR_CLOCK_PUBKEY, 'confirmed')
    return clock !== null && decodeClockSysvar(clock.data).unixTimestamp >= endTs
  } catch {
    return false
  }
}
