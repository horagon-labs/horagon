// /verify/[market]'s lookup (R6 part B): the market's game, and the resolution that names the
// market, from API v1 alone. Used by the server shell (for the title) and by the view, so it holds
// no web3.js; the checks are in lib/verify.ts.
import type { GameDetail, NightGame, Resolution } from '@horagon/sdk'
import { etClock, etDay } from './chrono/time'
import type { CheckState } from './verify'

/**
 * The page's lookup: the market's game, the resolution that names the market, and the night's
 * facts of the game once it is final (the result read's movement, first screen v2 §6).
 */
export interface VerifyTarget {
  gameId: string
  away: string
  home: string
  resolution: Resolution
  game: GameDetail
  /** GET /nights/{date}'s entry for this market; null for Practice, before the final, or unread. */
  night: NightGame | null
}

/**
 * What the lookup reads: `GET /markets/{market}`, then `GET /games/{gameId}`, then, for a final
 * NBA game, `GET /nights/{date}` (the ET day of its tip-off).
 */
export interface LookupClient {
  markets: { get: (pubkey: string) => Promise<{ gameId: string }> }
  games: { get: (id: string) => Promise<GameDetail> }
  nights?: (date: string) => Promise<{ games: NightGame[] }>
}

/** The game and resolution of `market`, or null when no Horagon market has that address. */
export async function lookupTarget(
  client: LookupClient,
  market: string,
): Promise<VerifyTarget | null> {
  const { gameId } = await client.markets.get(market)
  const game = await client.games.get(gameId)
  const resolution = game.resolutions.find((r) => r.market === market)
  if (!resolution) return null
  let night: NightGame | null = null
  if (client.nights && game.status === 'final' && game.league !== 'PRACTICE') {
    try {
      const date = etDay(Math.floor(Date.parse(game.scheduledTipoff) / 1000))
      night = (await client.nights(date)).games.find((g) => g.market === market) ?? null
    } catch {
      // The movement then shows what the game and the resolution hold: no time is guessed.
      night = null
    }
  }
  return { gameId, away: game.away, home: game.home, resolution, game, night }
}

/** "2026-11-29 02:05 UTC · 9:05 PM ET". */
const both = (ts: number) =>
  `${new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${etClock(ts)}`

/** The line above the checks: the account's state, and the challenge window's end once proposed. */
export function verifyStatus(
  r: { status: string | null; windowEndsAt: number | null },
  now: number,
): string | null {
  switch (r.status) {
    case 'proposed':
      if (r.windowEndsAt === null) return 'Proposed on chain'
      return `Proposed on chain · the challenge window ${now >= r.windowEndsAt ? 'ended' : 'ends'} ${both(r.windowEndsAt)}`
    case 'finalized':
    case 'recycled':
      return 'Final on chain'
    case 'challenged':
      return 'Under review on chain'
    case 'open':
    case 'halted':
      return 'Not proposed yet'
    default:
      return null
  }
}

/** The word beside a check: a check that could not run reads apart from a failed one. */
export function checkMark(state: CheckState): {
  text: string
  tone: string
  glyph: 'check' | 'cross' | 'dash'
} {
  switch (state) {
    case 'pass':
      return { text: 'Pass', tone: 'text-ink', glyph: 'check' }
    case 'fail':
      return { text: 'Fail', tone: 'text-error', glyph: 'cross' }
    case 'unchecked':
      return { text: 'Not checked', tone: 'text-ink-muted', glyph: 'dash' }
  }
}
