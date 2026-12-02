// The Clutch Window's one late-game detector (docs/clutch-window.md 3): a pure function of what
// the tick read. It fires once per market, when a game is close late and the pool can take the
// reserve safely: never between periods or at the horn, never in the last game minute, never
// near end_ts by chain time, never on a market that is halting or not quoted by the Authority.
import type { FeedGame } from '../feeds/types'
import type { ClutchSettings } from './config'

export interface DetectorInput {
  league: string
  /** The market's kind: only the winner market (0). */
  kind: number
  feed: Pick<FeedGame, 'status' | 'period' | 'clockSecs' | 'homeScore' | 'awayScore'> | null
  /** When the keeper last read that frame (unix seconds). */
  feedSeenAt: number | null
  now: number
  /** The YES price read this tick, null when the pool cannot price. */
  price: number | null
  /** The GameMarket status read this tick. */
  gmStatus: string | null
  /** The Authority LpPosition's shares read this tick; null when absent or unread. */
  authorityShares: bigint | null
  /** The planner halts this game this tick. */
  haltPlanned: boolean
  /** The Clock sysvar read this tick (unix seconds); null when unread. */
  chainTime: number | null
  endTs: number
  /** A clutch_deposits row exists for this market (any state). */
  hasRow: boolean
  /** A runner job for this market is in flight. */
  inFlight: boolean
  /** CLUTCH_MODE is on or dry, KEEPER_CLUTCH parsed, and FLAG_CLUTCH read on this tick. */
  enabled: boolean
}

export interface ClutchTrigger {
  period: number
  clockSecs: number
  homeScore: number
  awayScore: number
  price: number
}

export type ClutchCheck = { fires: true; trigger: ClutchTrigger } | { fires: false; reason: string }

/** Every condition in order; the first that fails is the reason (for logs and the dry-run CLI). */
export function clutchCheck(i: DetectorInput, s: ClutchSettings): ClutchCheck {
  const no = (reason: string): ClutchCheck => ({ fires: false, reason })
  if (!i.enabled) return no('off')
  if (!s.leagues.includes(i.league) || i.kind !== 0) return no('not an NBA winner market')
  const f = i.feed
  if (f?.status !== 'live') return no('game not live')
  if (i.feedSeenAt === null || i.now - i.feedSeenAt > s.feedFreshSecs) return no('feed stale')
  if (f.period < 4) return no('before Q4')
  const clock = f.clockSecs
  if (clock === null || clock === 0) return no('clock stopped or at the horn')
  if (clock > s.maxClockSecs) return no('too early in the period')
  if (clock < s.minClockSecs) return no('last game minute')
  if (Math.abs(f.homeScore - f.awayScore) > s.maxMargin) return no('margin too wide')
  if (i.price === null || i.price < s.minPrice || i.price > s.maxPrice)
    return no('price outside the band')
  if (i.gmStatus !== 'open') return no('market not open')
  if (i.authorityShares === null || i.authorityShares <= 0n)
    return no('Authority LpPosition absent')
  if (i.haltPlanned) return no('halt planned')
  if (i.chainTime === null || i.chainTime > i.endTs - s.endGuardSecs)
    return no('too close to end_ts')
  if (i.hasRow) return no('already fired for this market')
  if (i.inFlight) return no('job in flight')
  return {
    fires: true,
    trigger: {
      period: f.period,
      clockSecs: clock,
      homeScore: f.homeScore,
      awayScore: f.awayScore,
      price: i.price,
    },
  }
}

export function clutchFires(i: DetectorInput, s: ClutchSettings): ClutchTrigger | null {
  const c = clutchCheck(i, s)
  return c.fires ? c.trigger : null
}
