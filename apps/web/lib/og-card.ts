// The share image of a game and of a night (UI v2 M6): the kept face, as `faceModel` draws it,
// with the words a link unfurl carries. Pure, from the API's own shapes: a final game is told
// from its night (GET /nights/{date}, the winner's side) at its Final frame, the frame the
// hero's Final chip shows; a game that is not final gets its pre-game or live face from GET
// /games/{id}, never a result. A share image is cached by whoever unfurls it, so its words hold
// no "in 12 min" or "for 4:10 more": every time is a clock time, or none.
import type { GameDetail, Night, NightGame, NightMoment } from '@horagon/sdk'
import { type MoveCounts, whoMoved } from './agent'
import { winnerOf } from './chrono/board'
import { type FaceInput, faceModel } from './chrono/face'
import { faceFromGame, faceFromNight } from './chrono/face-data'
import { isPractice } from './chrono/practice'
import { isTrading } from './chrono/state'
import { periodLabel } from './chrono/tape'
import { etClock, etDayLabel } from './chrono/time'
import { gameClock, percent } from './format'

/** One share image's face and words. */
export interface KeptCard {
  /** The face, drawn at the card's size by `faceModel`. */
  input: FaceInput
  /** What the big number in the face means ("ATL's chance"); null when it draws none. */
  caption: string | null
  /** The small line over the title: "Final · Fri, Nov 27", "Live", "Tip-off Tue, Nov 24 · 8:30 PM ET". */
  eyebrow: string
  /** "ATL @ BOS"; "Practice · LAC @ MEM" for a Practice replay. */
  title: string
  /** The face's words, then the winner's low, then who moved the price. */
  lines: string[]
  /** The counts after the price's who-moved line, in the machine voice. */
  tally: string | null
  /** A night's own facts: how many results are final, and how often our bot reached its cap. */
  night: string[]
  /**
   * Nothing on the card can change any more: the result is final and the house seed returned.
   * Anything else may change, so an unfurl keeps it only for a minute.
   */
  settled: boolean
}

/** The face's surface on a card: the game dial's marks (§2.4), drawn larger. */
export const CARD_SURFACE = 'game' as const
/** The face's size on a 1200 × 630 card, in px. */
export const CARD_FACE_PX = 440

/** "Q3 6:07", or "Q3" with no clock. */
function clockOf(m: Pick<NightMoment, 'period' | 'clockSecs'>): string {
  if (m.clockSecs === null) return periodLabel(m.period)
  const mm = Math.floor(m.clockSecs / 60)
  const ss = String(m.clockSecs % 60).padStart(2, '0')
  return `${periodLabel(m.period)} ${mm}:${ss}`
}

/**
 * The winner's low on the way (`moments.low`, the price's low while the game was on): "ATL's
 * low: 6% at Q3 6:07, down 53–65". Null when the price never went half a point under the open.
 */
export function lowLine(g: Pick<NightGame, 'winner' | 'moments'>): string | null {
  const low = g.moments.low
  if (!low) return null
  const w = low.winnerScore
  const l = low.loserScore
  const score = w < l ? `down ${w}–${l}` : w > l ? `up ${w}–${l}` : `level at ${w}–${l}`
  return `${g.winner}'s low: ${percent(low.prob)} at ${clockOf(low)}, ${score}`
}

/** A night game's swap counts by who made them (`calls`), for the who-moved words. */
const callsOf = (g: Pick<NightGame, 'calls'>): MoveCounts => ({
  agent: { swaps: g.calls.agent },
  fans: { swaps: g.calls.fans },
  others: { swaps: g.calls.others },
  // Horagon's fleet agents, a part of others (docs/fleet-and-proof.md 4.8).
  ...(g.calls.fleet ? { fleet: { swaps: g.calls.fleet } } : {}),
})

/**
 * "Fri, Nov 27" for an ET date (YYYY-MM-DD): 17:00 UTC (noon ET in winter, 1 PM ET in summer)
 * falls on that ET day all year.
 */
export const nightLabel = (date: string): string =>
  etDayLabel(Math.floor(Date.parse(`${date}T17:00:00Z`) / 1000))

/** The face's own words, with `faceModel`'s who-moved tally left for the card's own lines. */
function faceLines(input: FaceInput): string[] {
  return faceModel({ ...input, words: { ...input.words, moved: null } }, { surface: CARD_SURFACE })
    .lines
}

/**
 * A final night game at its Final frame (§2.3 rows 12-15): the needle and the CloseIndex where
 * the price stood at our first read of the final, the stop-pin and the stood-still wedge when our
 * bot had reached its cap, the result words, the winner's low and who moved the price. No
 * engraving: "Last night" is the hero's, and a share image is read on any later day. Null when
 * the night has no Final frame for it.
 */
export function nightGameCard(g: NightGame, date: string, now: number): KeptCard | null {
  const face = faceFromNight(g, 'final', now)
  if (!face) return null
  const input: FaceInput = { ...face, engraving: null }
  const moved = whoMoved(callsOf(g), false)
  const lines = [...faceLines(input)]
  const low = lowLine(g)
  if (low) lines.push(low)
  // The sentence right after the last price on the card says who moved it (spec 5.3).
  lines.push(moved.lead)
  const done = g.resolution.status === 'finalized' || g.resolution.status === 'recycled'
  return {
    input,
    caption: `${g.winner} at the close`,
    eyebrow: `${done ? 'Final' : 'Trading closed'} · ${nightLabel(date)}`,
    title: `${g.away} @ ${g.home}`,
    lines,
    tally: moved.tally,
    night: [],
    settled: g.resolution.status === 'recycled',
  }
}

/**
 * When a night's slate is surely over: 17:00 UTC the next day, which is noon ET in winter and 1 PM
 * ET in summer, long after the latest NBA final of the date. Until then GET /nights/{date} may
 * still grow, since it lists only the games that are already final.
 */
export const nightOverAt = (date: string): number =>
  Math.floor(Date.parse(`${date}T17:00:00Z`) / 1000) + 86_400

/**
 * The night's share image: its story game (the hero's pick), and the night's own counts. The
 * night lists only its final games, so the counts name them as final games, never as the whole
 * slate; the card is settled only once the slate is surely over (nightOverAt), every listed
 * result is final on chain and the story's house seed is returned. Before that, a later final
 * can add a game or change the story, so an unfurl keeps it for a minute.
 */
export function nightCard(night: Night, story: NightGame, now: number): KeptCard | null {
  const card = nightGameCard(story, night.date, now)
  if (!card) return null
  const total = night.games.length
  const final = night.games.filter(
    (g) => g.resolution.status === 'finalized' || g.resolution.status === 'recycled',
  ).length
  const capped = night.games.filter((g) => g.agent.cappedAt !== null).length
  return {
    ...card,
    eyebrow: `Night of ${nightLabel(night.date)} · ${total} final ${total === 1 ? 'game' : 'games'}`,
    night: [
      `${final} of ${total} ${total === 1 ? 'result' : 'results'} final on chain`,
      `Our bot reached its per-game cap in ${capped} of ${total}`,
    ],
    settled: card.settled && final === total && now >= nightOverAt(night.date),
  }
}

/**
 * A game from GET /games/{id} (the board's and the game page's own reads): before tip-off, live,
 * halted, or stopped with no night record yet. The needle is the home side's price; the words
 * name every time as a clock time.
 */
export function gameKeptCard(g: GameDetail, now: number): KeptCard {
  const market = winnerOf(g)
  const resolution = market ? g.resolutions.find((r) => r.market === market.pubkey) : undefined
  const face = faceFromGame({
    game: g,
    market,
    now,
    activity: g.activity,
    proposedAt: resolution?.proposedAt ?? null,
    challengeEndsAt: resolution?.challengeEndsAt ?? null,
  })
  // No countdown on a cached image: "closes in 4:12" and "for 12:41 more" leave the words.
  const input: FaceInput = {
    ...face,
    words: { ...face.words, secsLeft: null, challengeEndsAt: null },
  }
  const model = faceModel(input, { surface: CARD_SURFACE })
  const lines = [...faceLines(input)]
  const tip = Math.floor(Date.parse(g.scheduledTipoff) / 1000)
  if (model.row === 'scheduled' && input.words.opensAt != null) {
    lines[0] = `Trading opens ${etClock(input.words.opensAt)}`
  } else if (model.row === 'market-open') {
    lines[0] = `Market open · tip-off ${etClock(tip)}`
  }
  // Before a market: our model's chance, the ▲ on the face, in words, and what the price will be.
  if (model.row === 'scheduled' && input.model != null) {
    lines.push(`Our model: ${g.home} ${percent(input.model)} to win`)
    lines.push('Until fans trade, our disclosed bot sets the price from this model.')
  }
  const trading = isTrading(input.state)
  const moved = market ? whoMoved(g.activity, trading) : null
  if (moved) lines.push(moved.lead)
  const started = g.status === 'live' || g.status === 'final'
  const eyebrow = started
    ? `${g.away} ${g.awayScore}–${g.homeScore} ${g.home} · ${gameClock(g)}`
    : `Tip-off ${etDayLabel(tip)} · ${etClock(tip)}`
  return {
    input,
    caption: model.number?.percent ? `${g.home}'s chance` : null,
    eyebrow,
    title: `${isPractice(g) ? 'Practice · ' : ''}${g.away} @ ${g.home}`,
    lines,
    tally: moved?.tally ?? null,
    night: [],
    settled: false,
  }
}

/**
 * A game's share image: a final NBA game from its night record when the night lists it (the
 * Final frame), else the game's own face. A game that is not final never reads the night.
 */
export function gameCardOf(g: GameDetail, night: Night | null, now: number): KeptCard {
  if (g.status === 'final' && night) {
    const ng = night.games.find((x) => x.id === g.id)
    const card = ng ? nightGameCard(ng, night.date, now) : null
    if (card) return card
  }
  return gameKeptCard(g, now)
}

/**
 * A card served because a read failed or was late (the brand card, or a final game without its
 * Final frame): nobody keeps it, so the next request for the same URL (the unfurler's retry, the
 * CDN's next miss) draws the card it stands in for.
 */
export const UNREAD_CACHE_CONTROL = 'no-store'

/** The unfurl's cache: a settled card for a year, anything that can still change for a minute. */
export const cardCacheControl = (card: Pick<KeptCard, 'settled'>): string =>
  card.settled
    ? 'public, immutable, no-transform, max-age=31536000'
    : 'public, no-transform, max-age=60'
