// Game time, for the strategy and the log. NBA regulation: four 12-minute periods.

/** One NBA period, in seconds. */
export const PERIOD_SECS = 720

/** Regulation seconds left; null in overtime, before a period is known, or without a clock. */
export function regulationSecsLeft(period: number, clockSecs: number | null): number | null {
  if (clockSecs === null || period < 1 || period > 4) return null
  return (4 - period) * PERIOD_SECS + Math.max(0, Math.min(PERIOD_SECS, clockSecs))
}

/** "Q2 05:12", "OT1 01:00", "Q4 --:--". */
export function gameClock(period: number, clockSecs: number | null): string {
  const label = period > 4 ? `OT${period - 4}` : `Q${Math.max(period, 0)}`
  if (clockSecs === null) return `${label} --:--`
  const m = Math.floor(clockSecs / 60)
  const s = clockSecs % 60
  return `${label} ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Unix seconds as UTC: 2026-11-28T01:02:03Z. */
export const utc = (secs: number) => `${new Date(secs * 1000).toISOString().slice(0, 19)}Z`
