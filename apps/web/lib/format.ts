// Display helpers. Prices are the home team's win probability (YES); AWAY shows 1 - price.
import type { Game } from '@horagon/sdk'
import { etToday } from '@horagon/sdk/et'

/**
 * The cluster the explorer links point at. `NEXT_PUBLIC_HORAGON_CLUSTER` is HORAGON_CLUSTER, made
 * public by next.config.ts (a cluster name is not a secret); anything but localnet is devnet.
 */
export type Cluster = 'devnet' | 'localnet'
export const CLUSTER: Cluster =
  process.env.NEXT_PUBLIC_HORAGON_CLUSTER === 'localnet' ? 'localnet' : 'devnet'

/** The local validator the explorer is pointed at on localnet (surfpool default). */
const LOCAL_RPC = 'http://127.0.0.1:8899'

/**
 * The public RPC /verify reads by default (R6 part B): the cluster's own, never the server's RPC
 * URL (which may carry a key). The viewer can paste another.
 */
export const PUBLIC_RPC = CLUSTER === 'localnet' ? LOCAL_RPC : 'https://api.devnet.solana.com'

// Edges stay honest while a market trades: under 1 shows "<1", over 99 shows ">99".
export function whole(p: number | null | undefined, unit: string): string {
  if (p === null || p === undefined) return '–'
  const r = Math.round(p * 100)
  if (p > 0 && r < 1) return `<1${unit}`
  if (p < 1 && r > 99) return `>99${unit}`
  return `${r}${unit}`
}

export const cents = (p: number | null | undefined): string => whole(p, '¢')

export const percent = (p: number | null | undefined): string => whole(p, '%')

/** "1234.5" -> "1,234.50". Rounds down, so a balance never shows more than the wallet holds. */
export function usdc(amount: string | number): string {
  const text = typeof amount === 'number' ? String(amount) : amount.trim()
  const m = /^(\d+)(?:\.(\d*))?$/.exec(text)
  if (m) {
    const int = BigInt(m[1] ?? '0').toLocaleString('en-US')
    return `${int}.${(m[2] ?? '').padEnd(2, '0').slice(0, 2)}`
  }
  // Exponent forms and signed values: whole micro-units first (mUSDC has 6 decimals), so a
  // float such as 0.29 * 100 = 28.999... cannot lose a cent, then down to cents.
  const micro = Math.round(Number(text) * 1e6)
  const n = Math.floor(micro / 10_000) / 100
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const mmss = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
const periodName = (p: number) => (p <= 4 ? `Q${p}` : p === 5 ? 'OT' : `${p - 4}OT`)

type ClockFields = Pick<Game, 'status' | 'period' | 'clockSecs' | 'scheduledTipoff'>

/** "Q3 5:12", "Half", "Final/OT", or the local tip-off time before the game. */
export function gameClock(g: ClockFields, timeZone?: string): string {
  switch (g.status) {
    case 'scheduled':
      return new Date(g.scheduledTipoff).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        ...(timeZone ? { timeZone } : {}),
      })
    case 'live':
      if (g.clockSecs === 0 && g.period === 2) return 'Half'
      if (g.clockSecs === 0) return `End ${periodName(g.period)}`
      return g.clockSecs === null
        ? periodName(g.period)
        : `${periodName(g.period)} ${mmss(g.clockSecs)}`
    case 'final':
      return g.period > 4 ? `Final/${periodName(g.period)}` : 'Final'
    case 'postponed':
      return 'Postponed'
    case 'canceled':
      return 'Canceled'
  }
}

/** "1:02:03" until `endTs`, "4:05" under an hour, "Closed" after. */
export function countdown(endTs: number, nowSecs: number): string {
  const left = Math.max(0, Math.floor(endTs - nowSecs))
  if (left === 0) return 'Closed'
  const h = Math.floor(left / 3600)
  const rest = mmss(left % 3600)
  return h > 0 ? `${h}:${rest.padStart(5, '0')}` : rest
}

const HOUR_MS = 3_600_000

/** Tonight: live games, plus games tipping off from 4 h ago to 24 h ahead of the viewer. */
export function isTonight(g: Pick<Game, 'status' | 'scheduledTipoff'>, nowMs: number): boolean {
  if (g.status === 'live') return true
  const t = Date.parse(g.scheduledTipoff)
  return t >= nowMs - 4 * HOUR_MS && t <= nowMs + 24 * HOUR_MS
}

/** The ET date of a game's tip-off: the night GET /games?date= lists it under. */
const tipNight = (g: Pick<Game, 'scheduledTipoff'>): string =>
  etToday(Math.floor(Date.parse(g.scheduledTipoff) / 1000))

/**
 * Tonight's list: the games `isTonight` keeps, and every other game of an ET night one of them
 * belongs to, so each night is listed whole, as GET /games lists it, or not at all. The window's
 * edges cut nights in two: at 10:30 PM ET on 11-30 the 24 h edge left out the 12-01 night's
 * last tip-off (04:00Z), so its heading said 7 games while GET /games listed the night's 8; late
 * in a night the 4 h edge drops its first games the same way.
 */
export function tonightGames<T extends Pick<Game, 'status' | 'scheduledTipoff'>>(
  games: readonly T[],
  nowMs: number,
): T[] {
  const nights = new Set(games.filter((g) => isTonight(g, nowMs)).map(tipNight))
  return games.filter((g) => isTonight(g, nowMs) || nights.has(tipNight(g)))
}

export const shortKey = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`
const explorerQuery = (cluster: Cluster) =>
  cluster === 'localnet'
    ? `cluster=custom&customUrl=${encodeURIComponent(LOCAL_RPC)}`
    : `cluster=${cluster}`
export const explorerTx = (sig: string, cluster: Cluster = CLUSTER) =>
  `https://explorer.solana.com/tx/${sig}?${explorerQuery(cluster)}`
export const explorerAddress = (addr: string, cluster: Cluster = CLUSTER) =>
  `https://explorer.solana.com/address/${addr}?${explorerQuery(cluster)}`

/** The team a side stands for when the game is known (`teams`); HOME or AWAY otherwise. */
export const sideLabel = (side: 'home' | 'away', teams?: { home: string; away: string }) =>
  teams ? teams[side] : side.toUpperCase()
