// What a kept face is drawn from (first-screen v2 §2.5 Q2): the API's own shapes, read into a
// `FaceInput`. A frame with no source is dropped (null), never faked. Pure.
import type {
  Game,
  GameActivity,
  GameHistory,
  MarketSummary,
  NightGame,
  NightMoments,
  Outcome,
} from '@horagon/sdk'
import { runFlashes } from './clutch'
import { started } from './copy'
import { type FaceInput, OPENING_LATE_SECS } from './face'
import { gameDial } from './game'
import { clamp01, timeLeftFraction } from './geometry'
import type { Run } from './runs'
import { type DialState, isTrading } from './state'
import { isStoppedFace } from './stop'
import { PRE_OPEN_SECS } from './tracks'

/** The hero's frames, in the order the chips show them. */
export const NIGHT_FRAMES = [
  'open',
  'low',
  'firstLead',
  'cap',
  'final',
] as const satisfies readonly (keyof NightMoments)[]
export type NightFrame = (typeof NIGHT_FRAMES)[number]

/** A night game's market state, from its resolution's status (the game itself is final). */
export function nightState(g: Pick<NightGame, 'resolution'>): DialState {
  switch (g.resolution.status) {
    case 'finalized':
    case 'recycled':
      return 'resolved'
    case 'challenged':
      return 'challenged'
    case 'proposed':
      return 'proposed'
    default:
      return 'closed'
  }
}

/**
 * Our model's chance for the winner at `ts`: the last point of the night's model line at or
 * before it; before tip-off (the open frame), the opening price, which is the model's pre-game
 * chance written on chain.
 */
export function nightModelAt(g: Pick<NightGame, 'model' | 'openedBps'>, ts: number): number {
  let best: [number, number] | undefined
  for (const p of g.model) if (p[0] <= ts && (!best || p[0] >= best[0])) best = p
  return best ? best[1] : g.openedBps / 10_000
}

/**
 * Last night's face at one of its frames (the hero, §7): the needle at the winner's price then,
 * ▲ at our model then, the CloseIndex where trading stopped, the stop-pin and wedge on a frame
 * after the cap, "Last night" engraved and no Live blue. Null when the frame has no moment.
 */
export function faceFromNight(g: NightGame, frame: NightFrame, now: number): FaceInput | null {
  const m = g.moments[frame]
  if (!m) return null
  const winnerHome = g.winner === g.home
  const capMoment = g.moments.cap
  const state = nightState(g)
  const tip = Math.floor(Date.parse(g.scheduledTipoff) / 1000)
  return {
    state,
    price: m.prob,
    model: frame === 'open' ? g.openedBps / 10_000 : nightModelAt(g, m.ts),
    // The ring frozen where trading stopped (§2.3 row 12): the share of [open, end_ts] left at
    // `closedAt` (the halt's block time, else the first Final read). The night has no start_ts,
    // so tip-off − 60 min stands in for the open, as on the board: the share is APPROXIMATE,
    // off by however far the market's real start_ts sits from that stand-in (accepted by the
    // controller, S7 round 2; pass the real start_ts once the API serves it). No close read: no
    // share. A final face draws no ring whatever the share (row 15).
    timeLeft: g.closedAt ? frozenShare(tip - PRE_OPEN_SECS, g.endTs, g.closedAt.ts) : 0,
    challengeLeft:
      state === 'proposed'
        ? challengeShare(g.resolution.challengeEndsAt, g.resolution.proposedAt, now)
        : null,
    stopPrice: g.closed,
    stoodStill: m.stoodStill,
    engraving: 'last-night',
    quiet: true,
    words: {
      side: g.winner,
      now,
      gameStatus: 'final',
      endTs: g.endTs,
      closedAt: g.closedAt,
      firstFinalReadTs: g.firstFinalReadTs,
      challengeEndsAt: g.resolution.challengeEndsAt,
      cap:
        capMoment && g.agent.capKind
          ? { period: capMoment.period, clockSecs: capMoment.clockSecs, kind: g.agent.capKind }
          : null,
      result: {
        winner: g.winner,
        winnerScore: winnerHome ? g.homeScore : g.awayScore,
        loserScore: winnerHome ? g.awayScore : g.homeScore,
        recycled: g.resolution.status === 'recycled',
      },
    },
  }
}

/** The frames a night game has, in chip order: only those with a moment. */
export const nightFrames = (g: Pick<NightGame, 'moments'>): NightFrame[] =>
  NIGHT_FRAMES.filter((k) => g.moments[k] !== null)

/** The share of [startTs, endTs] left when trading stopped at `closedTs`: the frozen ring. */
export const frozenShare = (startTs: number, endTs: number, closedTs: number): number =>
  timeLeftFraction(startTs, endTs, closedTs)

/**
 * The share of a proposed result's challenge window still open at `now` (§2.3 row 13): the
 * window is [proposedAt, challengeEndsAt], both read from the API (challengeEndsAt is
 * proposed_at + the on-chain dispute window). Null when either is unknown: no window is guessed.
 */
export function challengeShare(
  challengeEndsAt: number | null | undefined,
  proposedAt: number | null | undefined,
  now: number,
): number | null {
  if (challengeEndsAt == null || proposedAt == null || challengeEndsAt <= proposedAt) return null
  return clamp01((challengeEndsAt - now) / (challengeEndsAt - proposedAt))
}

export interface GameFaceSource {
  game: Game
  /** The winner market, if the game has one. */
  market?: MarketSummary
  now: number
  /** The market's real start_ts once read on chain; tip-off − 60 min stands in until then. */
  startTs?: number | null
  /** The proposed side, from the evidence (the needle turns toward it). */
  proposed?: Outcome | null
  /** Where the price stood when trading stopped (stop.ts stopPrice). */
  stopPrice?: number | null
  /** The holder's average entry, home side (stop.ts entryMark). */
  entry?: number | null
  activity?: Pick<GameActivity, 'agent' | 'fans' | 'others' | 'fleet'>
  history?: GameHistory
  /** The newest fresh run (runs.ts freshRun). */
  run?: Run | null
  challengeEndsAt?: number | null
  /** When the result was proposed on chain (`resolution.proposedAt`): the window's start. */
  proposedAt?: number | null
  /**
   * When trading stopped, and from what (as `NightGame.closedAt`): the closed ring freezes at
   * the share left then. Absent: no close time is known, so no frozen share is drawn.
   */
  closedAt?: { ts: number; from: 'halt' | 'final-read' } | null
  /** The keeper's first Final read (`NightGame.firstFinalReadTs`), for "4 s after". */
  firstFinalReadTs?: number | null
  recycled?: boolean
  stale?: boolean
  loading?: boolean
}

/** The snapshot of `history` at or just before `ts`. */
function snapshotAt(history: GameHistory | undefined, ts: number) {
  let best: GameHistory['snapshots'][number] | undefined
  for (const s of history?.snapshots ?? []) if (s.ts <= ts && (!best || s.ts >= best.ts)) best = s
  return best
}

/**
 * A market's face from the API's game, market, activity and history (the board, the game page,
 * the sheet): the client Dial's own reads (gameDial), plus the v2 parts: opening late, the
 * agent's cap with no price change since, the run words, who moved the price. Home side.
 */
export function faceFromGame(s: GameFaceSource): FaceInput {
  const { game, market, now } = s
  const dial = gameDial(game, market, s.startTs ?? null, s.proposed ?? null, now)
  const tip = Math.floor(Date.parse(game.scheduledTipoff) / 1000)
  const opensAt = (s.startTs ?? null) !== null ? (s.startTs as number) : tip - PRE_OPEN_SECS
  const marketKind: FaceInput['market'] = market
    ? 'open'
    : started(game)
      ? 'never'
      : now >= opensAt + OPENING_LATE_SECS
        ? 'late'
        : 'scheduled'
  const trading = isTrading(dial.state)
  const cappedAt = s.activity?.agent.cappedAt ?? null
  // The price stood still: the agent used its cap and the price has not changed since.
  // No price time is no evidence: a null priceTs never draws a stood-still face.
  const stoodStill =
    trading &&
    market !== undefined &&
    cappedAt !== null &&
    market.priceTs != null &&
    market.priceTs <= cappedAt
  const capSnap = cappedAt !== null ? snapshotAt(s.history, cappedAt) : undefined
  const kind = s.activity?.agent.capKind ?? null
  const run = s.run && runFlashes(s.run.priceFrom, s.run.priceTo) ? s.run : null
  const homeWon = market?.outcome ? market.outcome === 'yes' : game.homeScore > game.awayScore
  const closedAt = s.closedAt ?? null
  // gameDial leaves no time once trading stopped (R5c); a closed face with a known close time
  // freezes its ring, a hairline in ink-muted, at the share of [open, end_ts] left then. Without
  // `startTs` the open is tip-off − 60 min, so the share is approximate (as faceFromNight's).
  const timeLeft =
    dial.state === 'closed' && market && closedAt
      ? frozenShare(opensAt, market.endTs, closedAt.ts)
      : dial.timeLeft
  return {
    state: dial.state,
    loading: s.loading,
    stale: s.stale,
    practice: game.league === 'PRACTICE',
    market: marketKind,
    price: dial.price,
    model: dial.state === 'void' ? null : game.modelProb,
    timeLeft,
    challengeLeft:
      dial.state === 'proposed' ? challengeShare(s.challengeEndsAt, s.proposedAt, now) : null,
    stopPrice: isStoppedFace(dial.state) ? (s.stopPrice ?? null) : null,
    stoodStill,
    entry: s.entry ?? null,
    words: {
      side: game.home,
      now,
      gameStatus: game.status,
      tipoff: tip,
      opensAt,
      endTs: market?.endTs ?? null,
      secsLeft: dial.secsLeft,
      closedAt,
      firstFinalReadTs: s.firstFinalReadTs ?? null,
      challengeEndsAt: s.challengeEndsAt ?? null,
      cap: capSnap && kind ? { period: capSnap.period, clockSecs: capSnap.clockSecs, kind } : null,
      result:
        dial.state === 'resolved'
          ? {
              winner: homeWon ? game.home : game.away,
              winnerScore: homeWon ? game.homeScore : game.awayScore,
              loserScore: homeWon ? game.awayScore : game.homeScore,
              recycled: s.recycled ?? market?.status === 'recycled',
            }
          : null,
      run:
        run && run.priceFrom !== null && run.priceTo !== null
          ? {
              team: run.team === 'home' ? game.home : game.away,
              scored: run.points,
              allowed: 0,
              from: run.priceFrom,
              to: run.priceTo,
            }
          : null,
      moved: s.activity
        ? {
            agent: s.activity.agent.swaps,
            fans: s.activity.fans.swaps,
            others: s.activity.others.swaps,
            fleet: s.activity.fleet?.swaps ?? 0,
          }
        : null,
      voidStatus: game.status === 'canceled' ? 'canceled' : 'postponed',
    },
  }
}
