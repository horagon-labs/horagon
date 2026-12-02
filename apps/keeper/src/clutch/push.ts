// The Clutch Window's Web Push sender (docs/clutch-window.md 10). A job pages through the
// subscriptions that follow either team, claims each one's single push for the market in the DB
// before sending (so a restart or a second job never sends twice), and sends with concurrency 4.
// Every result is mapped to `{ statusCode, hash8 }` before anything is logged: a push error
// carries the endpoint, which is never logged or passed on. Only allowlisted push services are
// ever fetched (SSRF), checked again here whatever the API stored.
import { createHash } from 'node:crypto'
import {
  claimPush,
  type Db,
  deletePushById,
  logOps,
  type PushTarget,
  pushTargetsPage,
  updateClutch,
} from '@horagon/db'
import { errorSummary, isPushServiceUrl } from '@horagon/sdk'
import type { Logger } from 'pino'
import webpush from 'web-push'
import type { Alerter } from '../alerts'
import type { VapidConfig } from './config'
import type { PushPayload } from './text'

export interface PushJob {
  market: string
  gameId: string
  /** [away, home]. */
  teams: [string, string]
  payload: PushPayload
}

export type PushStatus = number | 'timeout' | 'error'

/** Sends one notification; never throws, never returns the endpoint. */
export type PushSend = (
  target: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  topic: string,
) => Promise<PushStatus>

export interface PushTotals {
  targets: number
  sent: number
  gone: number
  rejected: number
  failed: number
}

/** The first 8 hex digits of sha256(endpoint): all a log ever says about a subscription. */
export const hash8 = (endpoint: string) =>
  createHash('sha256').update(endpoint).digest('hex').slice(0, 8)

/** `c` and the first 31 characters of the market: one live notification per market. */
export const pushTopic = (market: string) => `c${market.slice(0, 31)}`

const TTL_SECS = 300
const TIMEOUT_MS = 10_000

/** The web-push sender with the VAPID keys; errors become a status, nothing more. */
export function webPushSend(vapid: VapidConfig): PushSend {
  return async (target, payload, topic) => {
    try {
      const res = await webpush.sendNotification(target, payload, {
        TTL: TTL_SECS,
        urgency: 'high',
        topic,
        timeout: TIMEOUT_MS,
        vapidDetails: {
          subject: vapid.subject,
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        },
      })
      return res.statusCode
    } catch (err) {
      return statusOf(err)
    }
  }
}

/** A WebPushError's status code; a timeout or any other failure as a word. */
export function statusOf(err: unknown): PushStatus {
  const code = (err as { statusCode?: unknown } | null)?.statusCode
  if (typeof code === 'number') return code
  const text = `${(err as { code?: unknown } | null)?.code ?? ''} ${(err as Error | null)?.message ?? ''}`
  return /timed? ?out|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(text) ? 'timeout' : 'error'
}

export interface PushQueueDeps {
  db: Db
  log: Logger
  alerts: Alerter
  /** Null: push is off (VAPID not set); jobs are logged and dropped. */
  send: PushSend | null
  concurrency?: number
  pageSize?: number
}

export class PushQueue {
  private readonly queue: PushJob[] = []
  private busy: Promise<void> | null = null

  constructor(private readonly d: PushQueueDeps) {}

  get on(): boolean {
    return this.d.send !== null
  }

  /** Queues a job; nobody awaits a push. */
  enqueue(job: PushJob): void {
    if (!this.d.send) {
      this.d.log.info({ gameId: job.gameId }, 'push off: nothing sent')
      return
    }
    this.queue.push(job)
    this.busy ??= this.drainQueue().finally(() => {
      this.busy = null
    })
  }

  /** Resolves once the queue is empty. */
  async idle(): Promise<void> {
    while (this.busy) await this.busy
  }

  private async drainQueue(): Promise<void> {
    for (let job = this.queue.shift(); job; job = this.queue.shift()) {
      try {
        await this.run(job)
      } catch (err) {
        this.d.log.error(
          { gameId: job.gameId, error: errorSummary(err).message },
          'push job failed',
        )
      }
    }
  }

  /** One job: every page of targets, then the totals on the row and in ops. */
  async run(job: PushJob): Promise<PushTotals> {
    const totals: PushTotals = { targets: 0, sent: 0, gone: 0, rejected: 0, failed: 0 }
    const size = this.d.pageSize ?? 500
    let after = 0
    for (;;) {
      const page = await pushTargetsPage(this.d.db, job.teams, job.market, after, size)
      if (page.length === 0) break
      after = page[page.length - 1]?.id ?? after
      await this.pool(page, (t) => this.one(job, t, totals))
      if (page.length < size) break
    }
    await this.report(job, totals)
    return totals
  }

  private async pool(rows: PushTarget[], fn: (t: PushTarget) => Promise<void>): Promise<void> {
    let next = 0
    const worker = async () => {
      for (let i = next++; i < rows.length; i = next++) await fn(rows[i] as PushTarget)
    }
    await Promise.all(Array.from({ length: this.d.concurrency ?? 4 }, worker))
  }

  private async one(job: PushJob, t: PushTarget, totals: PushTotals): Promise<void> {
    const h = hash8(t.endpoint)
    if (!isPushServiceUrl(t.endpoint)) {
      await deletePushById(this.d.db, t.id)
      totals.gone++
      this.d.log.warn({ hash8: h }, 'push endpoint not on the allowlist; deleted')
      return
    }
    if (!(await claimPush(this.d.db, t.id, job.market))) return
    totals.targets++
    const send = this.d.send as PushSend
    const status = await send(
      { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
      JSON.stringify(job.payload),
      pushTopic(job.market),
    )
    if (typeof status === 'number' && status >= 200 && status < 300) totals.sent++
    else if (status === 404 || status === 410) {
      await deletePushById(this.d.db, t.id)
      totals.gone++
    } else if (status === 400 || status === 403 || status === 413) totals.rejected++
    else totals.failed++
    if (!(typeof status === 'number' && status < 300))
      this.d.log.info({ statusCode: status, hash8: h, gameId: job.gameId }, 'push not delivered')
  }

  private async report(job: PushJob, t: PushTotals): Promise<void> {
    this.d.log.info({ gameId: job.gameId, ...t }, 'clutch push')
    try {
      await updateClutch(this.d.db, job.market, {
        pushTargets: t.targets,
        pushSent: t.sent,
        pushGone: t.gone,
      })
      await logOps(this.d.db, {
        actor: 'keeper',
        action: 'clutch-push',
        gameId: job.gameId,
        market: job.market,
        detail: { ...t },
      })
    } catch (err) {
      this.d.log.warn(
        { gameId: job.gameId, error: errorSummary(err).message },
        'push totals not saved',
      )
    }
    if (t.rejected > 0 && t.rejected * 2 > t.targets) {
      await this.d.alerts.send(
        'push-rejected',
        `Push services rejected ${t.rejected} of ${t.targets} pings for ${job.gameId} (400/403/413): most likely the VAPID keys or subject; check VAPID_* in the keeper env`,
      )
    }
  }
}
