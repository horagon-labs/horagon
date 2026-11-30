// "Last night" (R10, culture A4): the morning after, on /. The newest ET night before
// tonight's with a final NBA game, up to six of its games, the ones with a story first. The
// opening price is the model's pre-game % written on chain; the closing price is the last indexed
// price, which stops at the halt, and is printed only when it moved (first-screen spec C14). Pure
// selection plus a loader; best effort, like the first frame.
import type { Game, Night, NightGame } from '@horagon/sdk'
import { etNight } from '@horagon/sdk'
import { isUpset, winnerOpened } from '@horagon/sdk/study'
import { etDay } from '../chrono/time'
import { percent } from '../format'
import { type BoardClient, INITIAL_TIMEOUT_MS } from './initial'

/** How many ET days before tonight's night the strip looks back. */
export const LAST_NIGHT_DAYS = 6
/** At most this many games in the strip. */
export const LAST_NIGHT_ROWS = 6

export interface LastNightRow {
  id: string
  /** The winner market's address: the proof rail opens it on /verify at 375. */
  market: string
  winner: string
  loser: string
  winScore: number
  loseScore: number
  /** The winner's opening price, in basis points. */
  openedBps: number
  /** The winner's side of the last indexed price (0..1); null when none was indexed. */
  closed: number | null
  /** The indexed price differs from the opening one: only then is "closed" said (C14). */
  moved: boolean
  upset: boolean
  overtime: boolean
  tipoff: string
}

export interface LastNight {
  /** The ET date (YYYY-MM-DD). */
  date: string
  rows: LastNightRow[]
  /** Upsets among the night's games with a winner market. */
  upsets: number
  /**
   * Every NBA game of the date was seen over (final, postponed or canceled): the night will gain
   * no game, so its story may be kept across server instances. Absent when not seen.
   */
  settled?: true
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isText = (v: unknown) => typeof v === 'string' && v.length > 0
const isCount = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const isFlag = (v: unknown) => typeof v === 'boolean'

function isRow(v: unknown): v is LastNightRow {
  if (!isObject(v)) return false
  return (
    ['id', 'market', 'winner', 'loser', 'tipoff'].every((k) => isText(v[k])) &&
    ['winScore', 'loseScore', 'openedBps'].every((k) => isCount(v[k])) &&
    (v.closed === null || isCount(v.closed)) &&
    ['moved', 'upset', 'overtime'].every((k) => isFlag(v[k]))
  )
}

/**
 * A kept night read back from JSON (lib/server/api.ts, Next's data cache): the shape `nightOf`
 * builds, checked field by field, never trusted as it is.
 */
export function isLastNight(v: unknown): v is LastNight {
  if (!isObject(v) || !Array.isArray(v.rows)) return false
  return (
    typeof v.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.date) &&
    isCount(v.upsets) &&
    (v.settled === undefined || v.settled === true) &&
    v.rows.length > 0 &&
    v.rows.length <= LAST_NIGHT_ROWS &&
    v.rows.every(isRow)
  )
}

const OVER: ReadonlySet<Game['status']> = new Set(['final', 'postponed', 'canceled'])

/** Every NBA game of `games` is over; with none, nothing is known. */
const allOver = (games: readonly Game[]): boolean => {
  const nba = games.filter((g) => g.league === 'NBA')
  return nba.length > 0 && nba.every((g) => OVER.has(g.status))
}

const nightOf = (date: string, games: readonly Game[]): LastNight | null => {
  const { rows, upsets } = nightRows(games)
  if (rows.length === 0) return null
  return allOver(games) ? { date, rows, upsets, settled: true } : { date, rows, upsets }
}

const isFinalNba = (g: Game) => g.status === 'final' && g.league === 'NBA'

function rowOf(g: Game): LastNightRow | null {
  const m = g.markets.find((x) => x.kind === 'winner')
  if (!m || !isFinalNba(g) || g.homeScore === g.awayScore) return null
  const homeWon = g.homeScore > g.awayScore
  return {
    id: g.id,
    market: m.pubkey,
    winner: homeWon ? g.home : g.away,
    loser: homeWon ? g.away : g.home,
    winScore: Math.max(g.homeScore, g.awayScore),
    loseScore: Math.min(g.homeScore, g.awayScore),
    openedBps: winnerOpened(m.initialPriceBps, homeWon),
    closed: m.price === null ? null : homeWon ? m.price : 1 - m.price,
    moved: m.price !== null && Math.round(m.price * 10_000) !== m.initialPriceBps,
    upset: isUpset(m.initialPriceBps, homeWon),
    overtime: g.period >= 5,
    tipoff: g.scheduledTipoff,
  }
}

/** Upsets (lowest winner opening first), then overtime, then the closest margin, then tip-off. */
function storyOrder(a: LastNightRow, b: LastNightRow): number {
  if (a.upset !== b.upset) return a.upset ? -1 : 1
  if (a.upset && a.openedBps !== b.openedBps) return a.openedBps - b.openedBps
  if (a.overtime !== b.overtime) return a.overtime ? -1 : 1
  const margin = a.winScore - a.loseScore - (b.winScore - b.loseScore)
  if (margin !== 0) return margin
  return Date.parse(a.tipoff) - Date.parse(b.tipoff)
}

/** The night's final NBA games with a winner market, in story order, at most LAST_NIGHT_ROWS. */
export function nightRows(games: readonly Game[]): { rows: LastNightRow[]; upsets: number } {
  const all = games.map(rowOf).filter((r): r is LastNightRow => r !== null)
  all.sort(storyOrder)
  return { rows: all.slice(0, LAST_NIGHT_ROWS), upsets: all.filter((r) => r.upset).length }
}

/** One game of GET /nights as an A4 row: /nights already tells it from the winner's side. */
const rowOfNight = (g: NightGame): LastNightRow => ({
  id: g.id,
  market: g.market,
  winner: g.winner,
  loser: g.loser,
  winScore: Math.max(g.homeScore, g.awayScore),
  loseScore: Math.min(g.homeScore, g.awayScore),
  openedBps: g.openedBps,
  closed: g.closed,
  moved: g.moved,
  upset: g.upset,
  overtime: g.overtime,
  tipoff: g.scheduledTipoff,
})

/**
 * The A4 rows under the story card (first-screen W3): the story night's other games, from the
 * same GET /nights answer, so a row says "closed" by the same rule the story says "moved" (calls
 * and half a point). R10 story order; the story's own game dropped; LAST_NIGHT_ROWS games in all.
 */
export function rowsOfNight(night: Night, storyId: string): LastNightRow[] {
  return night.games
    .filter((g) => g.id !== storyId)
    .map(rowOfNight)
    .sort(storyOrder)
    .slice(0, LAST_NIGHT_ROWS - 1)
}

/**
 * The night that just ended (first-screen S5): once every game of the ET night stopped, before the
 * 06:00 ET rollover, the story tells tonight's games, from the board's own list. Null when none of
 * them is a final NBA game with a winner market.
 */
export function currentNight(games: readonly Game[], nowSecs: number): LastNight | null {
  const date = etNight(nowSecs)
  const tonight = games.filter(
    (g) => etDay(Math.floor(Date.parse(g.scheduledTipoff) / 1000)) === date,
  )
  return nightOf(date, tonight)
}

const etPrevDay = (date: string) =>
  new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/**
 * The strip's night, or null: the LAST_NIGHT_DAYS ET days before `etNight(now)` are asked all at
 * once under one `timeoutMs` cap (the shape of `lookAhead`), newest first; the first with a final
 * NBA game is the night. A day that fails or is still out when the cap ends stops the search, so
 * an older night never passes for last night. Null too when that night has no winner market.
 * Never throws. `readLastNight` tells a search that stopped apart from one that found nothing.
 */
export async function loadLastNight(
  client: BoardClient,
  nowSecs: number,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<LastNight | null> {
  return (await readLastNight(client, nowSecs, timeoutMs)) ?? null
}

/**
 * `loadLastNight`, told apart: the night; null only when every day answered and none had a final
 * NBA game; undefined when a day failed or was still out at the cap, or when the night found has
 * no winner market to tell. Only null lets a page say no game is final (first-screen §10 empty).
 * Never throws.
 */
export async function readLastNight(
  client: BoardClient,
  nowSecs: number,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<LastNight | null | undefined> {
  let date = etNight(nowSecs)
  const days = Array.from({ length: LAST_NIGHT_DAYS }, () => {
    date = etPrevDay(date)
    const asked = date
    return client.games
      .list({ date: asked })
      .then((games) => ({ date: asked, games }))
      .catch(() => undefined)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), timeoutMs)
  })
  try {
    for (const day of days) {
      const got = await Promise.race([day, late])
      if (got === 'late' || got === undefined) return undefined
      if (!got.games.some(isFinalNba)) continue
      // A final game with no winner market: a night was seen, so it is never "none".
      return nightOf(got.date, got.games) ?? undefined
    }
    return null
  } finally {
    clearTimeout(timer)
  }
}

const dayLabel = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

/** "Wed, Nov 25" for an ET date (YYYY-MM-DD). */
export const nightDayLabel = (date: string): string =>
  dayLabel.format(new Date(`${date}T12:00:00Z`))

/** The ET calendar date of unix second `ts` (no 06:00 rollover, unlike etNight). */
const etCalendarDate = (ts: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ts * 1000))

/** "no upsets", "1 upset", "2 upsets". */
export const upsetCount = (n: number): string =>
  n === 0 ? 'no upsets' : `${n} upset${n === 1 ? '' : 's'}`

/**
 * The strip's eyebrow (first-screen spec C9) in its two parts, the night and its upsets: "Last
 * night · Wed, Nov 25" only when the night is the ET calendar day before today's; "Tonight · …"
 * while it is still the ET night (before the 06:00 ET rollover); otherwise "Last game night · Wed,
 * Nov 25", so a night two days back is never called last night. The culture's "on the dial" is
 * not the first thing a stranger reads (fresh-eyes note 7). The story card shows the upsets only
 * where the night's other rows show with it (note 1).
 */
export function lastNightHeadParts(
  night: Pick<LastNight, 'date' | 'upsets'>,
  nowSecs: number,
): { head: string; upsets: string } {
  const day = nightDayLabel(night.date)
  const upsets = upsetCount(night.upsets)
  if (night.date === etNight(nowSecs)) return { head: `Tonight · ${day}`, upsets }
  if (night.date === etPrevDay(etCalendarDate(nowSecs)))
    return { head: `Last night · ${day}`, upsets }
  return { head: `Last game night · ${day}`, upsets }
}

/** The eyebrow in one line: "Last game night · Wed, Nov 25 · 2 upsets" (C9). */
export function lastNightHeader(
  night: Pick<LastNight, 'date' | 'upsets'>,
  nowSecs: number,
): string {
  const { head, upsets } = lastNightHeadParts(night, nowSecs)
  return `${head} · ${upsets}`
}

/** "CHI 107–105 CHA · opened 26%", plus " · closed 81%" only when the price moved (C14). */
export function lastNightRowText(r: LastNightRow): string {
  const head = `${r.winner} ${r.winScore}–${r.loseScore} ${r.loser} · opened ${percent(r.openedBps / 10_000)}`
  return r.closed === null || !r.moved ? head : `${head} · closed ${percent(r.closed)}`
}
