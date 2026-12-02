// The Clutch Window in the keeper's tick (docs/clutch-window.md 6.3):
//   readChain -> clutch.read (reserve, Authority, pool, Clock per NBA winner market)
//   -> halts (bundled with the reserve's withdraw, decided from that read)
//   -> clutch.watch (every tick, whatever the mode) -> the rest of the tick
//   -> clutch.detect (deposits start on the runner) -> clutch.housekeeping (hourly).
// Every method catches its own failures: the reserve never stops a halt or a tick.
import {
  type ClutchRow,
  clutchForMarkets,
  getClutch,
  getGame,
  prunePushRateLimits,
  readFlags,
  sweepPushSubscriptions,
  unsettledClutches,
  updateClutch,
} from '@horagon/db'
import { type ClutchMode, errorSummary } from '@horagon/sdk'
import type { ProgramFailure, SendResult } from '../executor'
import { FailureStreak } from '../loop'
import type { GameState } from '../planner'
import { type ClutchSnapshot, type MarketView, priceOf, readSnapshot } from './chain'
import { collectReserve } from './collect'
import { type ClutchTrigger, clutchCheck, type DetectorInput } from './detector'
import { absenceConfirmed, bundleDecision, type ReserveShares, readReserve } from './halt-bundle'
import type { PushQueue } from './push'
import { type ClutchDeps, depositReserve, withdrawReserve } from './reserve'
import type { ClutchRunner } from './runner'
import { activate, markWithdrawn, type WatchContext, watchStep } from './watcher'

export interface ClutchServiceDeps extends ClutchDeps {
  /** The mode detection runs in: `off` when CLUTCH_MODE or KEEPER_CLUTCH is off or broken. */
  mode: ClutchMode
  runner: ClutchRunner
  push: PushQueue
  /** FLAG_CLUTCH; a failed read counts as off. */
  readFlag?: () => Promise<boolean>
}

export interface HaltPlan {
  reserve: ReserveShares | null
  row: ClutchRow | null
}

/** W1b: two clean "never landed" reads at least this far apart. */
const DEAD_APART_MS = 2_000
/** A withdrawn row's collect step runs at most this often. */
const COLLECT_EVERY_SECS = 600
/** Failed collects in a row (10 min apart) before `clutch-collect-stuck` pages. */
const COLLECT_STUCK_AFTER = 3
const HOUSEKEEPING_EVERY_SECS = 3_600
const WATCH_FAILING_AFTER = 12

const winner = (s: GameState) => (s.market?.kind === 0 ? s.market : null)

export class ClutchService {
  private snap: ClutchSnapshot | null = null
  private readonly deadSince = new Map<string, number>()
  private readonly collectAt = new Map<string, number>()
  private readonly collectFails = new Map<string, number>()
  private readonly streak = new FailureStreak('clutch-watch', WATCH_FAILING_AFTER)
  private housekeptAt = 0

  constructor(readonly d: ClutchServiceDeps) {}

  get runner(): ClutchRunner {
    return this.d.runner
  }

  /** The tick's clutch read; null when it failed (bundling then falls back to the rows). */
  async read(states: readonly GameState[]): Promise<ClutchSnapshot | null> {
    const ids = states.flatMap((s) => {
      const m = winner(s)
      return m && s.onchain ? [BigInt(m.marketId)] : []
    })
    try {
      this.snap = await readSnapshot(
        this.d.sender.connection,
        this.d.program,
        this.d.attestor.publicKey,
        ids,
      )
    } catch (err) {
      this.snap = null
      this.d.log.warn({ error: errorSummary(err).message }, 'clutch read failed')
    }
    return this.snap
  }

  private viewOf(marketId: bigint): MarketView | undefined {
    return this.snap?.markets.get(this.d.program.addresses(marketId).market.toBase58())
  }

  /** What a halt of this market carries (5.2): from the chain first, then the row. */
  async haltPlan(s: GameState, marketId: bigint): Promise<HaltPlan> {
    const market = this.d.program.addresses(marketId).market
    let row: ClutchRow | null | 'unknown'
    try {
      row = await getClutch(this.d.db, market.toBase58())
    } catch {
      row = 'unknown'
    }
    const inFlight = this.d.runner.kindOf(market.toBase58()) === 'deposit'
    let read = this.viewOf(marketId)?.reserve ?? null
    if (row !== null || inFlight || !read) {
      read = await readReserve(this.d.sender.connection, market, this.d.attestor.publicKey).catch(
        () => read,
      )
    }
    const decision = bundleDecision({
      lp: this.d.attestor.publicKey,
      read,
      row,
      depositInFlight: inFlight,
      chainTime: this.snap?.chainTime ?? null,
      endTs: s.onchain?.endTs ?? Number.POSITIVE_INFINITY,
    })
    if (decision.bundle === null && decision.why === 'unread') {
      await this.d.alerts.send(
        `clutch-unread:${s.game.id}`,
        `Halting ${s.game.id} without the team liquidity check (reserve unread); the watcher withdraws it if it is there`,
      )
    }
    return { reserve: decision.bundle, row: row === 'unknown' ? null : row }
  }

  /** The bundle's isDone: halted and the reserve proven gone. */
  async bundleDone(marketId: bigint, row: ClutchRow | null): Promise<boolean> {
    const gm = await this.d.program.fetchGameMarket(this.d.sender.connection, marketId)
    if (gm === null || gm.status === 'open') return false
    const market = this.d.program.addresses(marketId).market
    return absenceConfirmed(
      await readReserve(this.d.sender.connection, market, this.d.attestor.publicKey),
      row,
    )
  }

  /** A bundle landed: its signature withdrew the reserve. `alreadyDone` marks nothing. */
  async bundled(marketId: bigint, res: SendResult): Promise<void> {
    if (!res.signature) return
    const market = this.d.program.addresses(marketId).market.toBase58()
    try {
      await updateClutch(this.d.db, market, {
        state: 'withdrawn',
        withdrawSig: res.signature,
        withdrawPath: 'halt',
        withdrawnAt: new Date(),
      })
    } catch (err) {
      this.d.log.warn(
        { market, error: errorSummary(err).message },
        'clutch row not marked withdrawn',
      )
    }
  }

  /**
   * The split path (5.4): the bundle failed. The reserve's withdraw starts at once on the runner;
   * true when the caller must send the plain halt (any failure but BadStatus).
   */
  async bundleFailed(s: GameState, marketId: bigint, err: ProgramFailure): Promise<boolean> {
    this.startWithdraw(s.game.id, marketId, s.onchain?.endTs ?? 0, 'split', true)
    await this.d.alerts.send(
      `clutch-halt-split:${s.game.id}`,
      `The halt of ${s.game.id} with its team liquidity failed (${errorSummary(err).message}); halting plain and withdrawing the reserve separately`,
    )
    return !(err.program === 'horagon' && err.errorName === 'BadStatus')
  }

  private startWithdraw(
    gameId: string,
    marketId: bigint,
    endTs: number,
    path: 'watcher' | 'horn' | 'split' | 'late',
    halted: boolean,
  ): boolean {
    const market = this.d.program.addresses(marketId).market.toBase58()
    return this.d.runner.start(market, 'withdraw', async () => {
      await withdrawReserve(this.d, { gameId, marketId, endTs, path, halted })
    })
  }

  /** Every unsettled row, every tick (6.1). Never throws. */
  async watch(
    states: readonly GameState[],
    haltedIds: ReadonlySet<string>,
    nowMs = Date.now(),
  ): Promise<void> {
    let failed: unknown = null
    try {
      await this.watchRows(states, haltedIds, nowMs)
    } catch (err) {
      failed = err
      this.d.log.warn({ error: errorSummary(err).message }, 'clutch watch failed')
    }
    const alert = this.streak.record(failed === null ? { ok: true } : { ok: false, error: failed })
    if (alert) await this.d.alerts.send('clutch-watch-failing', alert.text)
  }

  private async watchRows(
    states: readonly GameState[],
    haltedIds: ReadonlySet<string>,
    nowMs: number,
  ) {
    const rows = await unsettledClutches(this.d.db)
    if (rows.length === 0) return
    const byMarket = new Map(
      states.flatMap((s) => {
        const m = winner(s)
        return m ? [[m.pubkey, s] as const] : []
      }),
    )
    const missing = rows.filter((r) => !this.snap?.markets.has(r.market) || !byMarket.has(r.market))
    // One failure never stops the pass: the extra read and each row fail alone, and the first
    // failure is rethrown at the end so the streak counts the tick.
    let failed: { err: unknown } | null = null
    let extra: ClutchSnapshot | null = null
    try {
      extra = await this.extraViews(missing)
    } catch (err) {
      failed = { err }
    }
    for (const row of rows) {
      try {
        await this.watchRow(row, byMarket.get(row.market), extra, haltedIds, nowMs)
      } catch (err) {
        failed ??= { err }
        this.d.log.warn(
          { gameId: row.gameId, error: errorSummary(err).message },
          'clutch watch row failed',
        )
      }
    }
    if (failed) throw failed.err
  }

  private async watchRow(
    row: ClutchRow,
    s: GameState | undefined,
    extra: ClutchSnapshot | null,
    haltedIds: ReadonlySet<string>,
    nowMs: number,
  ): Promise<void> {
    const view = this.snap?.markets.get(row.market) ?? extra?.markets.get(row.market)
    const chainTime = this.snap?.chainTime ?? extra?.chainTime
    if (!view || chainTime === undefined) return
    const gm = s?.onchain ?? view.gm ?? null
    const ctx: WatchContext = {
      view,
      gameId: row.gameId,
      gmStatus: gm?.status ?? null,
      endTs: gm?.endTs ?? view.pool?.endTs ?? Number.POSITIVE_INFINITY,
      chainTime,
      feed: s?.feed ?? null,
      haltedNow: haltedIds.has(row.gameId),
      inFlight: this.d.runner.has(row.market),
      attempts: 'unknown',
      deadBefore: false,
    }
    if (row.state === 'pending' && !ctx.inFlight) await this.attemptState(row, ctx, nowMs)
    await this.apply(row, ctx)
  }

  /** Rows whose market the tick did not read: one batch with their GameMarkets. */
  private async extraViews(rows: readonly ClutchRow[]): Promise<ClutchSnapshot | null> {
    if (rows.length === 0) return null
    const ids: bigint[] = []
    for (const r of rows) {
      const id = await this.marketIdOf(r)
      if (id !== null) ids.push(id)
    }
    return readSnapshot(this.d.sender.connection, this.d.program, this.d.attestor.publicKey, ids, {
      withGameMarket: true,
    })
  }

  private readonly ids = new Map<string, bigint>()

  /** The market id of a row's market, from the DB (cached). */
  private async marketIdOf(row: ClutchRow): Promise<bigint | null> {
    const known = this.ids.get(row.market)
    if (known !== undefined) return known
    const g = await getGame(this.d.db, row.gameId)
    const m = g?.markets.find((x) => x.pubkey === row.market)
    if (!m) return null
    const id = BigInt(m.marketId)
    this.ids.set(row.market, id)
    return id
  }

  /** W1 and W1b: the attempt signatures' status and the block height, read now. */
  private async attemptState(row: ClutchRow, ctx: WatchContext, nowMs: number): Promise<void> {
    if (row.attemptSigs.length === 0) return
    const conn = this.d.sender.connection
    const res = await conn.getSignatureStatuses(row.attemptSigs, { searchTransactionHistory: true })
    if (res.value.some((s) => s && s.err === null && s.confirmationStatus !== 'processed')) {
      ctx.attempts = 'confirmed'
      return
    }
    const height = await conn.getBlockHeight('confirmed')
    const dead =
      res.value.every((s) => s === null) &&
      row.lastValidHeight !== null &&
      BigInt(height) > row.lastValidHeight
    if (!dead) {
      this.deadSince.delete(row.market)
      return
    }
    ctx.attempts = 'dead'
    const first = this.deadSince.get(row.market)
    if (first === undefined) this.deadSince.set(row.market, nowMs)
    ctx.deadBefore = first !== undefined && nowMs - first >= DEAD_APART_MS
  }

  private async apply(row: ClutchRow, ctx: WatchContext): Promise<void> {
    const step = watchStep(row, ctx)
    const marketId = ctx.view.marketId
    switch (step.kind) {
      case 'activate':
        await activate(this.d, row, ctx, step.shares)
        // The same pass then checks W2 with the row active.
        await this.apply(
          { ...row, state: 'active', depositedAt: row.depositedAt ?? new Date() },
          ctx,
        )
        return
      case 'fail':
        await updateClutch(this.d.db, row.market, { state: 'failed', error: step.error })
        this.deadSince.delete(row.market)
        return
      case 'withdraw':
        this.startWithdraw(ctx.gameId, marketId, ctx.endTs, step.path, step.halted)
        return
      case 'withdrawn-seen':
        await markWithdrawn(this.d, row, ctx)
        return
      case 'settle':
        await updateClutch(this.d.db, row.market, { settledAt: new Date() })
        return
      case 'collect': {
        const t = ctx.chainTime
        if (t - (this.collectAt.get(row.market) ?? 0) < COLLECT_EVERY_SECS) return
        this.collectAt.set(row.market, t)
        this.d.runner.start(row.market, 'collect', () => this.collect(row, marketId))
        return
      }
      default:
        return
    }
  }

  /** One collect job; `clutch-collect-stuck` pages after COLLECT_STUCK_AFTER failures in a row. */
  private async collect(row: ClutchRow, marketId: bigint): Promise<void> {
    try {
      const fresh = (await getClutch(this.d.db, row.market)) ?? row
      await collectReserve(this.d, fresh, marketId)
      this.collectFails.delete(row.market)
    } catch (err) {
      const n = (this.collectFails.get(row.market) ?? 0) + 1
      this.collectFails.set(row.market, n)
      if (n >= COLLECT_STUCK_AFTER) {
        await this.d.alerts.send(
          `clutch-collect-stuck:${row.gameId}`,
          `Team liquidity in ${row.gameId} was not collected after ${n} tries (${errorSummary(err).message}); the keeper keeps trying every 10 min, see runbook N`,
        )
      }
      throw err
    }
  }

  /** The detector over this tick's states (3); deposits start on the runner. Never throws. */
  async detect(
    states: readonly GameState[],
    plannedHalts: ReadonlySet<string>,
    now: number,
    feedSeenAt: (gameId: string) => number | null,
  ): Promise<void> {
    if (this.d.mode === 'off') return
    try {
      let flag = false
      try {
        flag = await (this.d.readFlag ?? (async () => (await readFlags(this.d.db)).FLAG_CLUTCH))()
      } catch {}
      if (!flag) return
      const firing: Array<{ s: GameState; input: DetectorInput }> = []
      for (const s of states) {
        const input = this.detectorInput(s, plannedHalts, now)
        if (input && clutchCheck(input, this.d.settings).fires) firing.push({ s, input })
      }
      if (firing.length === 0) return
      const rows = await clutchForMarkets(
        this.d.db,
        firing.map((f) => f.s.market?.pubkey ?? ''),
      )
      const taken = new Set(rows.map((r) => r.market))
      for (const { s, input } of firing) {
        const c = clutchCheck(
          { ...input, hasRow: taken.has(s.market?.pubkey ?? '') },
          this.d.settings,
        )
        if (c.fires) this.startDeposit(s, c.trigger, feedSeenAt)
      }
    } catch (err) {
      this.d.log.warn({ error: errorSummary(err).message }, 'clutch detect failed')
    }
  }

  private detectorInput(
    s: GameState,
    plannedHalts: ReadonlySet<string>,
    now: number,
  ): DetectorInput | null {
    const m = winner(s)
    if (!m || !s.onchain || !this.snap) return null
    const view = this.viewOf(BigInt(m.marketId))
    if (!view) return null
    return {
      league: s.game.league,
      kind: m.kind,
      feed: s.feed,
      feedSeenAt: s.feedSeenAt,
      now,
      price: priceOf(view, this.snap.chainTime),
      gmStatus: s.onchain.status,
      authorityShares: view.authorityShares,
      haltPlanned: plannedHalts.has(s.game.id),
      chainTime: this.snap.chainTime,
      endTs: s.onchain.endTs,
      hasRow: false,
      inFlight: this.d.runner.has(m.pubkey),
      enabled: true,
    }
  }

  private startDeposit(
    s: GameState,
    trigger: ClutchTrigger,
    feedSeenAt: (gameId: string) => number | null,
  ): void {
    const m = winner(s)
    if (!m || !s.onchain || this.d.mode === 'off') return
    const mode = this.d.mode
    const job = {
      gameId: s.game.id,
      away: s.game.away,
      home: s.game.home,
      marketId: BigInt(m.marketId),
      endTs: s.onchain.endTs,
      mode,
      trigger,
      feedSeenAt: () => feedSeenAt(s.game.id),
    }
    this.d.runner.start(m.pubkey, 'deposit', async () => {
      const out = await depositReserve(this.d, job)
      this.d.log.info({ gameId: s.game.id, outcome: out }, 'clutch deposit job')
    })
  }

  /** At most hourly: the 90-day push sweep and the push rate-limit prune. Never throws. */
  async housekeeping(now: number): Promise<void> {
    if (now - this.housekeptAt < HOUSEKEEPING_EVERY_SECS) return
    this.housekeptAt = now
    try {
      const swept = await sweepPushSubscriptions(this.d.db, 90)
      const pruned = await prunePushRateLimits(this.d.db, 7_200)
      if (swept > 0 || pruned > 0) this.d.log.info({ swept, pruned }, 'push housekeeping')
    } catch (err) {
      this.d.log.warn({ error: errorSummary(err).message }, 'push housekeeping failed')
    }
  }

  /** SIGTERM: in-flight withdraws get `withdrawMs`, the push queue `pushMs`. */
  async stop(withdrawMs = 10_000, pushMs = 5_000): Promise<void> {
    await this.d.runner.drain(withdrawMs)
    await Promise.race([
      this.d.push.idle(),
      new Promise<void>((r) => setTimeout(r, pushMs).unref?.()),
    ])
  }
}
