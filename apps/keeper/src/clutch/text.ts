// The push notification of the Clutch Window (docs/clutch-window.md 10): away team first, as
// the scorebug shows it, and the web's clock rule (Q4 3:12, OT 2:01, 2OT 0:59). The promise
// "open until our first read of the final" is the web's OPEN_UNTIL_FINAL, word for word.

export const OPEN_UNTIL_FINAL = 'open until our first read of the final'
export const DEPOSIT_BODY = `Play-money pool just got deeper; ${OPEN_UNTIL_FINAL}.`
export const NO_DEPOSIT_BODY = `A close finish in a play-money game; ${OPEN_UNTIL_FINAL}.`

const mmss = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
const periodName = (p: number) => (p <= 4 ? `Q${p}` : p === 5 ? 'OT' : `${p - 4}OT`)

/** `Q4 3:12`, `OT 2:01`, `2OT 0:59`. */
export function clockLabel(period: number, clockSecs: number): string {
  return `${periodName(period)} ${mmss(clockSecs)}`
}

export interface PushPayload {
  v: 1
  title: string
  body: string
  path: string
  tag: string
}

export interface PushTextInput {
  gameId: string
  away: string
  home: string
  awayScore: number
  homeScore: number
  period: number
  clockSecs: number
  /** A deposit was confirmed on chain; anything else gets the no-deposit text. */
  deposited: boolean
}

export function clutchPushText(p: PushTextInput): PushPayload {
  return {
    v: 1,
    title: `${p.away} ${p.awayScore} · ${p.home} ${p.homeScore} · ${clockLabel(p.period, p.clockSecs)}`,
    body: p.deposited ? DEPOSIT_BODY : NO_DEPOSIT_BODY,
    path: `/game/${p.gameId}`,
    tag: `clutch:${p.gameId}`,
  }
}
