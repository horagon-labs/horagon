// The Clutch Window's jobs run off the tick (docs/clutch-window.md 4.2): the tick never awaits a
// reserve transaction. One job per market at a time; deposits and collects queue one after the
// other, withdraws start at once and never wait behind them. The in-flight map is what the
// detector, the halt and the watcher read to know a job is running.
import { errorSummary } from '@horagon/sdk'
import type { Logger } from 'pino'

export type JobKind = 'deposit' | 'withdraw' | 'collect'

export class ClutchRunner {
  private readonly inFlight = new Map<string, JobKind>()
  private serial: Promise<void> = Promise.resolve()
  private readonly running = new Map<Promise<void>, JobKind>()

  constructor(private readonly log: Logger) {}

  /** The kind of job in flight for `market`, if any. */
  kindOf(market: string): JobKind | undefined {
    return this.inFlight.get(market)
  }

  has(market: string): boolean {
    return this.inFlight.has(market)
  }

  /** Starts `job` for `market`; false (and nothing started) when one is already in flight. */
  start(market: string, kind: JobKind, job: () => Promise<void>): boolean {
    if (this.inFlight.has(market)) return false
    this.inFlight.set(market, kind)
    const run = async () => {
      try {
        await job()
      } catch (err) {
        this.log.error({ market, job: kind, error: errorSummary(err).message }, 'clutch job failed')
      } finally {
        this.inFlight.delete(market)
      }
    }
    let p: Promise<void>
    if (kind === 'withdraw') p = run()
    else {
      p = this.serial.then(run)
      this.serial = p
    }
    this.running.set(p, kind)
    void p.finally(() => this.running.delete(p))
    return true
  }

  /** Resolves once every job started so far has ended. */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running.keys()])
  }

  /** On SIGTERM: waits up to `ms` for the withdraws in flight; the rest is settled from chain. */
  async drain(ms: number): Promise<void> {
    const withdraws = [...this.running].filter(([, k]) => k === 'withdraw').map(([p]) => p)
    if (withdraws.length === 0) return
    await Promise.race([
      Promise.all(withdraws),
      new Promise<void>((r) => setTimeout(r, ms).unref?.()),
    ])
  }
}
