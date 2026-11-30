// The result read's face (first screen v2 §6 item 5): the market's kept face from our record,
// told from the winner's side once a side won (the needle pinned to the winner, the CloseIndex at
// the winner's price when trading closed), else from the home side as every other face. Pure and
// server only: the page draws it with KeptFace, which ships no JS.
import type { FaceInput } from './chrono/face'
import { faceFromGame } from './chrono/face-data'
import { type ResultData, team, winnerOf } from './result-read'

export interface ResultFace {
  input: FaceInput
  /** The face reads the home side's chance (else the away side's). */
  home: boolean
  /** The side named, cleaned: "ATL". */
  side: string
  /** Where the price stood when trading stopped, on the face's side; null while it trades. */
  close: number | null
}

const flip = (p: number | null | undefined): number | null =>
  p === null || p === undefined ? null : 1 - p

export function resultFace(d: ResultData, now: number): ResultFace {
  const market = d.game.markets.find((m) => m.pubkey === d.market)
  const r = d.resolution
  const stopped = r.status !== 'open'
  const base = faceFromGame({
    game: d.game,
    market,
    now,
    proposed: r.status === 'proposed' || r.status === 'challenged' ? r.outcome : null,
    // The last indexed price stops at the halt (NightGame.closed reads the same): the close.
    stopPrice: stopped ? (market?.price ?? null) : null,
    activity: d.game.activity,
    challengeEndsAt: r.challengeEndsAt,
    proposedAt: r.proposedAt,
    closedAt: d.night?.closedAt ?? null,
    firstFinalReadTs: d.night?.firstFinalReadTs ?? null,
    recycled: r.status === 'recycled',
  })
  const w = winnerOf(d)
  const home = w ? w.home : true
  const input: FaceInput = home
    ? base
    : {
        ...base,
        price: flip(base.price),
        model: flip(base.model),
        stopPrice: flip(base.stopPrice),
        entry: flip(base.entry),
        words: { ...base.words, side: team(d.game.away) },
      }
  return {
    input,
    home,
    side: home ? team(d.game.home) : team(d.game.away),
    close: input.stopPrice ?? null,
  }
}
