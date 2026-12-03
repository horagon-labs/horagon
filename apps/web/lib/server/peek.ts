// Peek, never await (first screen v2 §5.1, R28): a value the layout reads on every route without
// ever waiting for it. `peek()` answers at once from what this process already holds: a fresh or
// up-to-`staleMs` value, else nothing. When the value is past `freshMs`, or missing, it starts one
// background load it does not await. A failed or empty load is remembered for `failMs`, so a down
// API costs no route a timeout and is asked again at most once per `failMs`. `last()` is the last
// good value at any age, for a page whose fresh read was late: never dropped by a failed load.
// Pure: the clock and the loader come in, so the tests drive both.

export interface PeekOptions {
  /** Younger than this, the value is served and no load starts. */
  freshMs: number
  /** Older than this, the value is no longer served (peek gives null until a load lands). */
  staleMs: number
  /** After a failed or empty load, no new load starts for this long (negative caching). */
  failMs: number
  nowMs?: () => number
}

export interface Peek<T> {
  /** The held value (fresh or stale within `staleMs`), or null. Never waits, never throws. */
  peek(): T | null
  /** Starts a load if one is due and resolves once it has settled: the warm-up at start. */
  warm(): Promise<void>
  /**
   * The last good value at any age, or null when no load has ever answered. Never starts a load:
   * the fallback when a fresh read is late, so a page shows a dated snapshot, never an empty state.
   */
  last(): T | null
}

export function peekCache<T>(load: () => Promise<T | null>, opts: PeekOptions): Peek<T> {
  const nowMs = opts.nowMs ?? Date.now
  let held: { value: T; at: number } | null = null
  let failedAt: number | null = null
  let inflight: Promise<void> | null = null

  const due = (t: number) =>
    inflight === null &&
    (held === null || t - held.at >= opts.freshMs) &&
    (failedAt === null || t - failedAt >= opts.failMs)

  const start = (): Promise<void> => {
    const run = (async () => {
      try {
        const value = await load()
        if (value === null) failedAt = nowMs()
        else {
          held = { value, at: nowMs() }
          failedAt = null
        }
      } catch {
        failedAt = nowMs()
      } finally {
        inflight = null
      }
    })()
    inflight = run
    return run
  }

  return {
    peek() {
      const t = nowMs()
      if (due(t)) void start()
      return held !== null && t - held.at < opts.staleMs ? held.value : null
    },
    warm() {
      if (due(nowMs())) return start()
      return inflight ?? Promise.resolve()
    },
    last() {
      return held?.value ?? null
    },
  }
}
