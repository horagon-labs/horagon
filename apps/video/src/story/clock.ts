// A pure filter over a game's saved snapshots, shared by derive (Node) and the films (bundled):
// it imports nothing, so the Remotion bundle never pulls the API's server modules.
/**
 * The snapshots without a post-game read that restarts the clock: after "Q4 0:00" (or an
 * overtime's 0:00) the feed can report one more read of that period at a full clock before Final
 * (ATL @ BOS, ET 11-27: "Q4 12:00" at 87-86). Drawn, it flashed a start-of-quarter clock beside
 * the final score. Only a read of period 4 or later is dropped, after a 0:00 read of its period,
 * when nothing but the same read or Final follows it; every other read is kept as served.
 */
export function steadyClock<T extends { period: number; clockSecs: number | null }>(
  snaps: readonly T[],
): T[] {
  return snaps.filter((s, i) => {
    if (s.period < 4 || s.clockSecs === null || s.clockSecs === 0) return true
    const ended = snaps.slice(0, i).some((x) => x.period === s.period && x.clockSecs === 0)
    const after = snaps.slice(i + 1)
    const lastPlay = after.every(
      (x) => x.clockSecs === null || (x.period === s.period && x.clockSecs === s.clockSecs),
    )
    return !(ended && lastPlay)
  })
}
