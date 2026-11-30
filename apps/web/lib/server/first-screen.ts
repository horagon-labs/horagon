// The first screen's state and layout (first-screen spec §3), picked on the server from the first
// frame's data. `firstScreen` is the page's one layout decision: whether the idle face takes the
// dial's slot and what fills it (the story card, or the R10 strip when /nights misses and no hero
// shows the strip already: one placement per state), or the Night dial keeps it with the compact
// story under the board; which night the story tells (`toldNight` tells a night seen to be absent
// from one that did not load); and whether a Practice run leads the face. app/page.tsx only
// renders it. The page hands the state to
// the board, which re-checks on every poll whether that face still fits, by the same `marketOpen`
// and `nightOver` (lib/chrono/board.ts faceGone).
import type { Game, Night, NightGame, PracticeResponse } from '@horagon/sdk'
import { boardItem, marketOpen, movedFromOpen, nightOver } from '../chrono/board'
import { practiceLive } from '../chrono/practice'
import { isTonight } from '../format'
import { currentNight, type LastNight } from './last-night'

/**
 * S1 rest (the 24 h list is empty), S2 later (listed, nothing open), S3 pre-open (a market open,
 * no game on the court), S4 live, S5 after (every game of the night stopped).
 */
export type ScreenState = 'rest' | 'later' | 'preopen' | 'live' | 'after'

export function screenState(games: readonly Game[] | undefined, now: number): ScreenState {
  // No first frame: the board loads in the browser, with no market known to be open.
  if (games === undefined) return 'later'
  const listed = games.filter((g) => isTonight(g, now * 1000))
  if (marketOpen(games, now)) {
    return listed.some((g) => g.status === 'live') ? 'live' : 'preopen'
  }
  if (nightOver(games, now)) return 'after'
  return listed.length > 0 ? 'later' : 'rest'
}

/** The idle face (story card) takes the dial slot in S1, S2 and S5 (§3). */
const idleState = (s: ScreenState): boolean => s === 'rest' || s === 'later' || s === 'after'

/**
 * The night the story tells (§3 S5, §6): in S5 the night that just ended, from the board's own
 * games (`currentNight`); otherwise, or when none of tonight's games is a final NBA game with a
 * winner market, `lastNight` (R10's newest final night before tonight's). Null with neither. The
 * page loads the story for this night's date.
 */
export function storyNight(
  games: readonly Game[] | undefined,
  now: number,
  lastNight: LastNight | null,
): LastNight | null {
  return (screenState(games, now) === 'after' && currentNight(games ?? [], now)) || lastNight
}

/**
 * What the page knows of the night the story tells (first-screen §10): `found`; `none`, only when
 * the board answered and every day before tonight's answered with no final NBA game (the hero's
 * empty card); `unknown` when a read was late or failed, so nothing is said about absence.
 */
export type ToldNight = { kind: 'found'; night: LastNight } | { kind: 'none' } | { kind: 'unknown' }

/**
 * `storyNight` over reads told apart: `lastNight` is null only for an observed absence and
 * undefined when it did not load (lib/server/api.ts initialLastNight); `games` undefined when the
 * board did not answer, so tonight's own finals were not seen either.
 */
export function toldNight(
  games: readonly Game[] | undefined,
  now: number,
  lastNight: LastNight | null | undefined,
): ToldNight {
  const night = storyNight(games, now, lastNight ?? null)
  if (night) return { kind: 'found', night }
  return games !== undefined && lastNight === null ? { kind: 'none' } : { kind: 'unknown' }
}

export interface FirstScreenData {
  /** The board's first frame (undefined: the API did not answer in time) and its clock. */
  games: readonly Game[] | undefined
  now: number
  /** R10's newest final night before tonight's, or null. */
  lastNight: LastNight | null
  /** The story `initialStory` found for `storyNight`'s date; null on a /nights miss. */
  story: { night: Night; game: NightGame } | null
  /** GET /practice (R8); null with FLAG_PRACTICE off or no answer. */
  practice: PracticeResponse | null
  /**
   * The first screen's hero shows the night (the page's own state is idle): the night's strip is
   * then the hero's on a /nights miss, so the board never shows it too (one placement per state).
   */
  hero?: boolean
}

/** How `/` lays out its first frame (§3); app/page.tsx renders exactly this. */
export interface FirstScreen {
  state: ScreenState
  /** The night the story tells (`storyNight`), or null when there is none to tell. */
  night: LastNight | null
  /**
   * The idle face and its foot take the dial's slot: S1, S2 or S5 with a night to tell. Otherwise
   * the Night dial keeps it (S3, S4, or no night) and the compact story follows the board.
   */
  idle: boolean
  /**
   * What fills the idle face: the story card, or the R10 strip on a /nights miss while no hero
   * shows it; null when not idle.
   */
  face: 'story' | 'strip' | null
  /**
   * The R10 strip follows the board in the open foot: a /nights miss, and no hero showing the
   * strip already.
   */
  openStrip: boolean
  /** The Practice run that leads the idle face (S6): live, or scheduled and past its tip-off. */
  lead: Game | null
  /**
   * A run leads the face, so the face's story card is compact below lg (full from lg), and the
   * foot leaves the run's own line to the card.
   */
  compact: boolean
}

export function firstScreen(d: FirstScreenData): FirstScreen {
  const state = screenState(d.games, d.now)
  const night = storyNight(d.games, d.now, d.lastNight)
  // With the hero showing the night, a /nights miss leaves the strip to the hero: no idle face,
  // and the Night dial keeps its slot.
  const face =
    !idleState(state) || night === null ? null : d.story ? 'story' : d.hero ? null : 'strip'
  const idle = face !== null
  const lead = idle ? practiceLive(d.practice, d.now) : null
  return {
    state,
    night,
    idle,
    face,
    openStrip: night !== null && d.story === null && !d.hero,
    lead,
    compact: lead !== null,
  }
}

/**
 * W9: AgentNote ("Until fans trade, a disclosed Horagon agent sets prices from our win model, within per-game caps")
 * renders only while that claim shows: the story night had reference-agent calls on any of its
 * games, or a listed market (the 24 h list, open or stopped) moved from its open tonight. A flat
 * night with nothing open, or markets still at their opening prices, gets no note.
 */
export function agentNoteHolds(
  games: readonly Game[] | undefined,
  now: number,
  night: Night | null | undefined,
): boolean {
  if (night?.games.some((g) => g.calls.agent > 0)) return true
  return (games ?? []).some((g) => {
    if (!isTonight(g, now * 1000)) return false
    const m = boardItem(g, undefined, now).market
    return m !== undefined && movedFromOpen(m)
  })
}
