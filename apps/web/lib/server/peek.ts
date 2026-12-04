// Peek, never await (first screen v2 §5.1, R28): a value the layout reads on every route without
// ever waiting for it. `peek()` answers at once from what this process already holds: a fresh or
// up-to-`staleMs` value, else nothing. When the value is past `freshMs`, or missing, it starts one
// background load it does not await. A failed or empty load is remembered for `failMs`, so a down
// API costs no route a timeout and is asked again at most once per `failMs`. `last()` is the last
// good value at any age, for a page whose fresh read was late: never dropped by a failed load.
// A value that is already old by its own `asOf` when it lands (a stale snapshot from a shared
// cache, refreshing behind it) is asked for again after `recheckMs`, not a whole `freshMs`, so the
// newer snapshot is picked up soon. Pure: the clock and the loader come in, so the tests drive both.

export interface PeekOptions<T = unknown> {
  /** Younger than this, the value is served and no load starts. */
  freshMs: number
  /** Older than this, the value is no longer served (peek gives null until a load lands). */
  staleMs: number
  /** After a failed or empty load, no new load starts for this long (negative caching). */
  failMs: number
  /** The value's own read time (unix ms), when it carries one: its age is judged by that. */
  asOfMs?: (value: T) => number
  /**
   * When a value lands already `freshMs` old by its own read time, the next load is due after
   * this long instead (default `failMs`): the shared cache it came from is reading a newer one.
   */
  recheckMs?: number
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
  /**
   * A value read elsewhere (a page's own read of a shared cache): held when nothing is, or when it
   * is no older by its read time than the value held. Starts no load, clears no remembered failure.
   */
  offer(value: T): void
  /** True while a load is in flight; false when none is, as in the `failMs` after a failed one. */
  busy(): boolean
}

export function peekCache<T>(load: () => Promise<T | null>, opts: PeekOptions<T>): Peek<T> {
  const nowMs = opts.nowMs ?? Date.now
  // `at`: when this process got it (its serving age); `next`: when a new load is due.
  let held: { value: T; at: number; next: number } | null = null
  let failedAt: number | null = null
  let inflight: Promise<void> | null = null

  const hold = (value: T) => {
    const at = nowMs()
    const asOf = opts.asOfMs?.(value)
    const old = asOf !== undefined && at - asOf >= opts.freshMs
    held = { value, at, next: at + (old ? (opts.recheckMs ?? opts.failMs) : opts.freshMs) }
  }

  const due = (t: number) =>
    inflight === null &&
    (held === null || t >= held.next) &&
    (failedAt === null || t - failedAt >= opts.failMs)

  const start = (): Promise<void> => {
    const run = (async () => {
      try {
        const value = await load()
        if (value === null) failedAt = nowMs()
        else {
          hold(value)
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
    offer(value) {
      const asOf = opts.asOfMs
      if (held === null || (asOf !== undefined && asOf(value) >= asOf(held.value))) hold(value)
    },
    busy: () => inflight !== null,
  }
}
