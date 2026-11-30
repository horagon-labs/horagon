// The words every tool shares: chances as percentages, times in UTC and ET, the game clock,
// the play-money line and the reference agent's disclosure. One place, so no tool drifts.
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'

/** Said wherever a value appears. */
export const PLAY_MONEY = 'Play money on Solana devnet: mUSDC has no real value.'

export const AGENT_NAME = 'Reference agent (horagon:bot)'

/** Said wherever a price move is shown. */
export const AGENT_DISCLOSURE = `${AGENT_NAME}, wallet ${REFERENCE_AGENT_WALLET}, is Horagon's own disclosed bot: it trades toward the model so the price has something to follow. Its trades are not fans.`

/** 0.3921 -> "39.2%". */
export function pct(p: number | null | undefined, digits = 1): string {
  return p === null || p === undefined ? 'n/a' : `${(p * 100).toFixed(digits)}%`
}

/** A change of chance in points: 0.031 -> "+3.1 pts". */
export function pts(delta: number): string {
  const v = (delta * 100).toFixed(1)
  return `${delta >= 0 ? '+' : ''}${v} pts`
}

/** Unix seconds -> "2026-11-28T22:00:00Z". */
export function utc(ts: number | null | undefined): string | null {
  if (ts === null || ts === undefined) return null
  return new Date(ts * 1000).toISOString().replace('.000Z', 'Z')
}

const etFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Unix seconds -> "17:00 ET". */
export function et(ts: number): string {
  return `${etFormat.format(new Date(ts * 1000))} ET`
}

/** Period and clock -> "Q3 4:20", "OT1 2:05", "pre-game", "final". */
export function gameClock(period: number, clockSecs: number | null): string {
  if (period <= 0) return 'pre-game'
  const name = period <= 4 ? `Q${period}` : `OT${period - 4}`
  if (clockSecs === null) return period >= 4 ? `${name} (no clock)` : name
  const m = Math.floor(clockSecs / 60)
  const s = String(clockSecs % 60).padStart(2, '0')
  return `${name} ${m}:${s}`
}

/** JSON-safe: bigints become decimal strings, Uint8Arrays hex. */
export function jsonSafe(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => {
      if (typeof v === 'bigint') return v.toString()
      if (v instanceof Uint8Array) return Buffer.from(v).toString('hex')
      return v
    }),
  )
}

/** Words the tools never say (wording rules): what a price is, not what it would pay. */
export const BANNED_WORDS = /\b(bets?|betting|wagers?|odds|gambl\w*|luck\w*)\b|!/i
