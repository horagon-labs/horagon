// The pinned rules a video follows. None of them is a choice made by hand.
import { isUpset, UPSET_MAX_BPS } from '@horagon/sdk/study'

export { isUpset, UPSET_MAX_BPS }

/** What the hero rule reads of a game. */
export interface HeroCandidate {
  date: string
  id: string
  /** Finished: the game is final and its result is on chain. */
  finished: boolean
  /** The winner's low; null when unknown (the game is skipped). */
  low: { prob: number; period: number; clockSecs: number | null; ts: number } | null
}

/**
 * How late in the game a moment was: higher period first, then less time on the clock. A moment
 * with no clock (a Final read) is the latest of its period.
 */
export function clockOrder(a: HeroCandidate['low'], b: HeroCandidate['low']): number {
  if (!a || !b) return 0
  if (a.period !== b.period) return a.period - b.period
  const ca = a.clockSecs ?? -1
  const cb = b.clockSecs ?? -1
  if (ca !== cb) return cb - ca
  return a.ts - b.ts
}

/**
 * The hero: across the snapshotted nights, the finished game whose eventual winner had the
 * lowest market chance at any point (the winner's low). A tie goes to the later game clock.
 * Null when no game is finished.
 */
export function pickHero<T extends HeroCandidate>(games: readonly T[]): T | null {
  let best: T | null = null
  for (const g of games) {
    if (!g.finished || !g.low) continue
    if (!best?.low) {
      best = g
      continue
    }
    if (g.low.prob < best.low.prob) best = g
    else if (g.low.prob === best.low.prob && clockOrder(g.low, best.low) > 0) best = g
  }
  return best
}
