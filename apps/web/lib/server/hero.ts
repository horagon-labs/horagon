// The first screen's words and picks (first-screen v2 §7, S9): the H1 by tense, the lead, the
// CTA block by state, the cost line, and the hero face's frames, chips, readout and disclosure.
// Pure, from the API's own shapes: every number on the hero comes from GET /nights `moments`,
// GET /games or GET /practice, never typed by hand. Server only: `/` renders the whole first
// screen on the server (0 client JS, R18, R30, R31).
import 'server-only'
import type { Game, NightGame, PracticeResponse } from '@horagon/sdk'
import { boardItem, boardModel, listOrder, openNow, type Upcoming } from '../chrono/board'
import type { FaceInput } from '../chrono/face'
import { faceFromNight, NIGHT_FRAMES, type NightFrame } from '../chrono/face-data'
import { PRACTICE_MINUTES, PRACTICE_RECORDINGS, PRACTICE_SPEED } from '../chrono/practice'
import { etClock, etDay, etDayLabel, etWeekday, inMinutes } from '../chrono/time'
import { PRE_OPEN_SECS } from '../chrono/tracks'
import { gameClock, isTonight, percent } from '../format'
import type { ScreenState } from './first-screen'

const NB = ' '

/** The H1 by tense (§7.1, R29): nothing open (S1, S2, S5), then markets open (S3, S4). */
export const H1_IDLE = "What is your team's chance to win?"
export const H1_OPEN = "What is your team's chance right now?"
/** The fresh-eyes candidate the human 10 s test weighs against H1_IDLE (§7.1). Not rendered. */
export const H1_ALTERNATE = "What did last night's score mean?"

/**
 * The first line under the brand, in every tense: the fan's job in plain words. "0 SOL" is true
 * of every fan: the API sponsors the devnet fee of each allowed call, and the one tap is the
 * faucet's, which funds the play wallet. The H1 stays the question and the LCP element.
 */
export const FAN_JOB = `Second screen: back your team live, 0${NB}SOL, one tap.`

/** The lead (§7.2): what, why trust, how; then the one-sentence lead of S3/S4 (R26). */
export const LEAD_IDLE = [
  "One market per NBA game: its price is the home team's chance to win, beside the score.",
  // One line at 375, so the fan's job above the H1 costs the fold nothing (§7.2, y 755).
  'Each result goes on chain, for you to check.',
  'Get free play money, then hold to call.',
] as const
export const LEAD_OPEN = `Get free play money on Solana${NB}devnet, then hold to call your team.`

/** The cost line under the CTAs (§7.2). */
export const COST_LINE = `Free play money on Solana${NB}devnet · no sign-up · 18+`

/** A market is open (S3, S4): the open tense, the open lead, no hero face (§7.7). */
export const isOpenState = (s: ScreenState): boolean => s === 'preopen' || s === 'live'

export const heroTitle = (s: ScreenState): string => (isOpenState(s) ? H1_OPEN : H1_IDLE)

/**
 * The tense waits at most this long for the board (§7.3, §11.5); the CTA's own box shows its
 * same-size fallback from the first paint until its data streams in (CTA_LATE_MS).
 */
export const CTA_CAP_MS = 400

/** A Practice run counts as on for "Play along now" from this long before its tip-off (§7.3). */
export const PLAY_ALONG_LEAD_SECS = 600

/** The CTA block (§7.3): one primary link and its subline, server-chosen. */
export interface Cta {
  kind: 'open' | 'practice-now' | 'practice-next' | 'tonight' | 'rest'
  label: string
  href: string
  /** Up to two lines under the button; null only when nothing true is known to say. */
  sub: string | null
}

/**
 * The fallback while the CTA's data is out (§10): never more lines than any data line. Its line
 * is static and true whatever the data says (what playing along is), never a check in progress:
 * the slot streams the real CTA into the same box when its data comes in (CTA_LATE_MS), and
 * when it never does, this line stays as true as it was, with the button a link to /practice.
 */
export const CTA_FALLBACK = {
  label: 'Play along',
  sub: `A real NBA game, replayed ${PRACTICE_SPEED}×${NB}faster`,
  href: '/practice',
}

/** The CTA's data may still stream into its box until this long after the request (§7.3). */
export const CTA_LATE_MS = 6_000

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Nov 18": the ET night a Practice recording was made, from its id; null when unknown. */
export function recordedOn(g: Pick<Game, 'id'>): string | null {
  const espn = /^practice-(\d+)p[0-9a-z]+$/.exec(g.id)?.[1]
  const date = espn ? PRACTICE_RECORDINGS[espn] : undefined
  if (!date) return null
  const [, month, day] = date.split('-').map(Number)
  return `${MONTHS[(month ?? 1) - 1]} ${day}`
}

const tipOf = (g: Pick<Game, 'scheduledTipoff'>): number =>
  Math.floor(Date.parse(g.scheduledTipoff) / 1000)

const REPLAYED = `a real NBA game from earlier this season, replayed ${PRACTICE_SPEED}×${NB}faster`

/**
 * The run that "Play along now" leads to: live, its winner market open, or tipping off within
 * PLAY_ALONG_LEAD_SECS.
 */
export function practiceNow(p: PracticeResponse | null, now: number): Game | null {
  const c = p?.current
  if (!c) return null
  if (c.status === 'live') return c
  if (c.status !== 'scheduled') return null
  const open = c.markets.some((m) => m.kind === 'winner' && m.status === 'open')
  return open || tipOf(c) - now <= PLAY_ALONG_LEAD_SECS ? c : null
}

/** The next Practice tip-off still ahead: the run not yet on, else the process's next slot. */
function practiceNext(p: PracticeResponse | null, now: number): number | null {
  const c = p?.current
  if (c?.status === 'scheduled' && tipOf(c) > now) return tipOf(c)
  return p?.nextAt != null && p.nextAt > now ? p.nextAt : null
}

/** The first market of tonight still to open (tip-off − 60 min), or null. */
function firstOpening(games: readonly Game[], now: number): number | null {
  const opens = games
    .filter((g) => g.status === 'scheduled' && isTonight(g, now * 1000))
    .filter((g) => !g.markets.some((m) => m.kind === 'winner'))
    .map((g) => tipOf(g) - PRE_OPEN_SECS)
    .filter((t) => t > now)
    .sort((a, b) => a - b)
  return opens[0] ?? null
}

/**
 * The NBA games whose winner market is open (GET /games `markets[].status === 'open'`) and still
 * trades, in the board's own order (`listOrder`): live games first, the soonest close on top, then
 * games not started, by tip-off. Practice never counts here. Read from the games themselves, never
 * from the page's tense, which a board later than CTA_CAP_MS leaves at "nothing open".
 */
export function openGames(games: readonly Game[] | undefined, now: number): Game[] {
  return (games ?? [])
    .filter((g) => g.league !== 'PRACTICE')
    .map((g) => boardItem(g, undefined, now))
    .filter((i) => i.market?.status === 'open' && openNow(i))
    .sort(listOrder)
    .map((i) => i.game)
}

/** "MIA @ NYK is on the court, Q1 5:22", or "MIA @ NYK tips off 7:00 PM ET". */
function gameNow(g: Game): string {
  const teams = `${g.away}${NB}@${NB}${g.home}`
  return g.status === 'live'
    ? `${teams} is on the court, ${gameClock(g)}`
    : `${teams} tips off ${etClock(tipOf(g)).replace(' ET', `${NB}ET`)}`
}

export interface CtaData {
  state: ScreenState
  games: readonly Game[] | undefined
  upcoming: Upcoming | null
  /** The board saw no game ahead on any day it asked (InitialBoard `noneAhead`). */
  noneAhead?: boolean
  practice: PracticeResponse | null
  now: number
}

/**
 * The next game night whose first market is still to open: the board's own list first (tonight's
 * games count), then the days it looked ahead. Null only when the board saw none on any day it
 * asked (`noneAhead`); undefined when that is not known (a late or failed read), so no line
 * says the schedule is empty.
 */
export function nextNight(
  d: Pick<CtaData, 'games' | 'upcoming' | 'noneAhead' | 'now'>,
): Upcoming | null | undefined {
  const opens = (d.games ?? [])
    .filter((g) => g.status === 'scheduled' && g.league !== 'PRACTICE')
    .map(tipOf)
    .filter((t) => t - PRE_OPEN_SECS > d.now)
    .sort((a, b) => a - b)
  const first = opens[0]
  if (first !== undefined) {
    const day = etDay(first)
    return { tip: first, count: opens.filter((t) => etDay(t) === day).length }
  }
  if (d.upcoming && d.upcoming.tip - PRE_OPEN_SECS > d.now) return d.upcoming
  return d.games !== undefined && d.noneAhead ? null : undefined
}

/** Said only when the board saw no game ahead on any day it asked (`nextNight` null). */
export const NONE_AHEAD = 'No game night is on the schedule yet.'

/**
 * The CTA block (§7.3, R30), first match wins: an open NBA market, straight to the first live or
 * soonest game of those open; else a Practice run that is on (live, its market open, or about to
 * tip off); else the next tip-off in ET: the Practice run's when it comes first, else the NBA
 * night's. The open count comes from the games, so a late board never hides an open market.
 */
export function ctaOf(d: CtaData): Cta {
  const games = d.games ?? []
  const open = openGames(d.games, d.now)
  const first = open[0]
  if (first) {
    const n = open.length
    const more = n > 1 ? `${n - 1} more on the board` : 'hold to call your team'
    return {
      kind: 'open',
      label: `${n} ${n === 1 ? 'market' : 'markets'} open now · ${first.away}${NB}@${NB}${first.home}`,
      href: `/game/${first.id}`,
      sub: `${gameNow(first)} · ${more}`,
    }
  }
  const run = practiceNow(d.practice, d.now)
  if (run) {
    const on = d.now >= tipOf(run) || run.status === 'live'
    const when = on ? 'on the court now' : `tip-off ${inMinutes(tipOf(run) - d.now)}`
    const day = recordedOn(run)
    const what = `${run.away}${NB}@${NB}${run.home}${day ? `, recorded ${day}` : ''}`
    return {
      kind: 'practice-now',
      label: 'Play along now',
      href: `/game/${run.id}`,
      sub: `${what} · a real NBA game at ${PRACTICE_SPEED}× · ${when}`,
    }
  }
  const ahead = nextNight(d)
  const next = practiceNext(d.practice, d.now)
  // A Practice run leads only when it tips off no later than the next NBA game does.
  if (next !== null && (ahead == null || next <= ahead.tip)) {
    return {
      kind: 'practice-next',
      label: `Play along at ${etClock(next).replace(' ET', `${NB}ET`)}`,
      href: '/practice',
      sub: `${inMinutes(next - d.now)} · ${REPLAYED} · about ${PRACTICE_MINUTES}${NB}min of play`,
    }
  }
  const model = boardModel(d.games ? [...d.games] : undefined, undefined, d.now, [], d.upcoming)
  // The board's headed list (model.list: tonight's ET night, or the next night's when tonight
  // has none), so the CTA's count is the one the board heads, not every night the window touches.
  const tonight = model.list.map((i) => i.game).filter((g) => g.league !== 'PRACTICE')
  const opens = firstOpening(games, d.now)
  if (tonight.length > 0 && d.state === 'later' && opens !== null) {
    const n = tonight.length
    return {
      kind: 'tonight',
      label: `See tonight's ${n} ${n === 1 ? 'game' : 'games'}`,
      href: '#tonight',
      sub: `First tip-off ${etClock(opens + PRE_OPEN_SECS)} · its market opens ${inMinutes(opens - d.now)}`,
    }
  }
  return {
    kind: 'rest',
    label: 'See the next game night',
    href: '#tonight',
    sub: ahead
      ? `Next tip-off ${etDayLabel(ahead.tip)}, ${etClock(ahead.tip)} · market opens ${etClock(ahead.tip - PRE_OPEN_SECS)}`
      : ahead === null
        ? NONE_AHEAD
        : null,
  }
}

// --- The hero face (§7.2, R25, R31) ---

/** The chips' words, in NIGHT_FRAMES order. "Stood still" only when capped. */
export const MOMENT_LABEL: Readonly<Record<NightFrame, string>> = {
  open: 'Open',
  low: 'Low',
  firstLead: 'First lead',
  cap: 'Stood still',
  final: 'Final',
}

/** The frames a night game has, in chip order: only those with a moment (never a picked one). */
export const heroFrames = (g: Pick<NightGame, 'moments'>): NightFrame[] =>
  NIGHT_FRAMES.filter((k) => g.moments[k] !== null)

/**
 * The rest frame (R25): the Low, the hook, before the cap. A game with no low (the winner never
 * fell half a point under its open) rests on its cap, then its final, then its open.
 */
export function restFrame(g: Pick<NightGame, 'moments'>): NightFrame | null {
  const order: NightFrame[] = ['low', 'cap', 'final', 'open']
  return order.find((k) => g.moments[k] !== null) ?? null
}

const clockOf = (period: number, clockSecs: number | null) =>
  gameClock({ status: 'live', period, clockSecs, scheduledTipoff: '' })

/** "down 53–65", "up 70–69", "level 68–68": the winner's score first. */
function scoreWords(winnerScore: number, loserScore: number, dash = '–'): string {
  const how = winnerScore > loserScore ? 'up' : winnerScore < loserScore ? 'down' : 'level'
  return `${how} ${winnerScore}${dash}${loserScore}`
}

const capWhat = (g: Pick<NightGame, 'agent'>) => (g.agent.capKind === 'swaps' ? 'trades' : 'budget')

const finalScore = (g: Pick<NightGame, 'homeScore' | 'awayScore'>) =>
  [Math.max(g.homeScore, g.awayScore), Math.min(g.homeScore, g.awayScore)] as const

/** Readout line 2, by moment (§7.2): every value from `moments`. */
export function momentLine(g: NightGame, frame: NightFrame): string {
  const m = g.moments[frame]
  if (!m) return ''
  const p = percent(m.prob)
  switch (frame) {
    case 'open':
      return `Open · ${etClock(m.ts)} · ${p} before tip-off`
    case 'low':
    case 'firstLead': {
      const head = `${MOMENT_LABEL[frame]} · ${clockOf(m.period, m.clockSecs)} · ${g.winner} ${scoreWords(m.winnerScore, m.loserScore)} · ${p}`
      return m.stoodStill ? `${head} · price stood still` : head
    }
    case 'cap':
      return `Stood still · ${clockOf(m.period, m.clockSecs)} · ${p} · our bot had used its ${capWhat(g)} for this game`
    case 'final': {
      const [w, l] = finalScore(g)
      return `Final · ${g.winner} won ${w}–${l} · closed at ${percent(g.closed ?? m.prob)}`
    }
  }
}

/** Readout line 3, by moment: the result, except where line 2 already says it or wraps into it. */
export function momentNote(g: NightGame, frame: NightFrame): string | null {
  if (frame === 'cap' || frame === 'final') return null
  const [w, l] = finalScore(g)
  return `${g.winner} won ${w}–${l}`
}

/** What a screen reader hears for one moment: the radio's description, and the face's label. */
export function momentSpoken(g: NightGame, frame: NightFrame): string {
  const m = g.moments[frame]
  if (!m) return ''
  const chance = `${g.winner}'s chance to win ${percent(m.prob)}`
  switch (frame) {
    case 'open':
      return `Open: ${etClock(m.ts)}, before tip-off, ${chance}`
    case 'low':
    case 'firstLead':
      return `${MOMENT_LABEL[frame]}: ${clockOf(m.period, m.clockSecs)}, ${g.winner} ${scoreWords(m.winnerScore, m.loserScore, ' to ')}, ${chance}${m.stoodStill ? ', the price stood still' : ''}`
    case 'cap':
      return `Stood still: ${clockOf(m.period, m.clockSecs)}, ${chance}, our bot had used its ${capWhat(g)} for this game`
    case 'final': {
      const [w, l] = finalScore(g)
      return `Final: ${g.winner} won ${w} to ${l}, the price closed at ${percent(g.closed ?? m.prob)}`
    }
  }
}

/** Readout line 1, before the ▲ mark: "ATL @ BOS · ATL's chance to win". */
export const readoutHead = (g: Pick<NightGame, 'away' | 'home' | 'winner'>): string =>
  `${g.away}${NB}@${NB}${g.home} · ${g.winner}'s chance to win`

/** The face's aria-label, from the same `moments` as the chips and the readout (one source). */
export function faceLabel(g: NightGame, when: string): string {
  const frames = heroFrames(g).map((f) => momentSpoken(g, f))
  return `${g.away} at ${g.home}, ${when}. ${frames.join('. ')}.`
}

/**
 * The disclosure (§5.3, §7.2): who moved the price, in the sentence right after it, from the
 * night's own call counts (`calls`), never a fixed claim.
 */
export function disclosure(g: Pick<NightGame, 'calls'>, short = false): string {
  const { agent, fans, others } = g.calls
  // Horagon's fleet agents, a part of `others` (docs/fleet-and-proof.md 4.8): named, never "bots".
  const fleet = Math.min(g.calls.fleet ?? 0, others)
  const until = short ? '' : ' until fans arrive'
  if (agent + fans + others === 0) {
    return `No call moved this market, so its price stayed at our win model's opening chance. Our disclosed bot (horagon:bot) trades toward that model${until}.`
  }
  if (fans === 0 && others === 0) {
    return `Every move on this dial was our disclosed bot's (horagon:bot), trading toward our win model${until}. It never counts as a fan.`
  }
  // Fans first: a fan count is never outranked by the agents' (the lane's fan-first rule), and
  // every agent stays named as one.
  const rest = others - fleet > 0 ? `; other bots ${others - fleet}` : ''
  const ours = fleet > 0 ? `; Horagon's disclosed fleet agents ${fleet}` : ''
  const never = fleet > 0 ? 'No agent counts as a fan.' : 'Bots never count as fans.'
  return `Fans made ${fans} of the ${agent + fans + others} calls on this dial. Our disclosed bot (horagon:bot) made ${agent}, trading toward our win model${ours}${rest}. ${never}`
}

/**
 * The face of one frame (§7.2): S7's `faceFromNight`, with the final frame's needle pinned at
 * the winner's 100 once the result is final on chain (the CloseIndex keeps where it closed), and
 * "Last night" engraved only when the night is last night.
 */
export function heroFace(
  g: NightGame,
  frame: NightFrame,
  now: number,
  lastNight: boolean,
): FaceInput | null {
  const input = faceFromNight(g, frame, now)
  if (!input) return null
  const pinned = frame === 'final' && input.state === 'resolved'
  return {
    ...input,
    price: pinned ? 1 : input.price,
    engraving: lastNight ? 'last-night' : null,
  }
}

/**
 * The hero has a face to draw for `g` (components/first-screen.tsx HeroFace): a rest frame and at
 * least one frame with a face. Without one the hero shows the night's strip, so / decides the
 * strip's one placement from this before it renders (app/page.tsx).
 */
export const heroDraws = (g: NightGame, now: number): boolean =>
  restFrame(g) !== null && heroFrames(g).some((f) => heroFace(g, f, now, false) !== null)

/** "last night's", "tonight's", "Wednesday's": whose result the secondary link checks. */
export function nightWhose(head: string, date: string): string {
  if (head.startsWith('Last night')) return "last night's"
  if (head.startsWith('Tonight')) return "tonight's"
  return `${etWeekday(Date.parse(`${date}T17:00:00Z`) / 1000, 'long')}'s`
}

/** The secondary link (§7.2): to the story's own /verify. */
export const checkLine = (whose: string): string => `Check ${whose} result yourself`
/** Its fallback while the night loads: never longer than any night's line (§10). */
export const CHECK_FALLBACK = 'Check the result yourself'

/**
 * The empty hero (§10): every one of the last six ET days answered, and none had a final NBA game
 * (lastNight null, never a late or failed read).
 */
export const HERO_EMPTY_TITLE = 'No games are final yet this week'

/**
 * Its one sentence, from `nextNight`: the next first market's time; "not on the schedule" only
 * when the board saw no game ahead; nothing when that is not known.
 */
export function heroEmptyLine(next: Upcoming | null | undefined, now: number): string | null {
  if (next === undefined) return null
  if (next === null) return 'The next game night is not on the schedule yet.'
  const opens = next.tip - PRE_OPEN_SECS
  return `The first market of ${etDayLabel(next.tip)} opens ${etClock(opens)}, ${inMinutes(Math.max(60, opens - now))}.`
}
