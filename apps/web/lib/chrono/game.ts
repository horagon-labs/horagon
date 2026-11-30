// The game screen's dial (spec 4.2, 4.3): the state table, the needle (a proposal turns it
// toward the proposed side), and the time ring from the market's real start_ts once the market
// state has loaded; tip-off - 60 min stands in until then, as on the board.
import type { Game, GameActivity, MarketSummary, Outcome } from '@horagon/sdk'
import { effectiveTime } from '@horagon/sdk/math'
import { timeLeftFraction } from './geometry'
import { type MoveTick, moveTicks } from './moves'
import {
  type DialState,
  deriveDialState,
  dialLabel,
  isTrading,
  needlePrice,
  secsToClose,
  stillTrades,
} from './state'
import { PRE_OPEN_SECS } from './tracks'

export interface GameDial {
  state: DialState
  /** The home side's price for the needle; null for no needle. */
  price: number | null
  /** Share of the market's life still ahead, 0-1. */
  timeLeft: number
  /** Seconds of trading left; null without a market. */
  secsLeft: number | null
  /** The dial's spoken sentence (spec 2.6). */
  label: string
}

type GameFields = Pick<
  Game,
  'status' | 'home' | 'away' | 'homeScore' | 'awayScore' | 'modelProb' | 'scheduledTipoff'
>

/** Where the time ring starts: the market's real start_ts, else tip-off - 60 min. */
export const ringStart = (game: Pick<Game, 'scheduledTipoff'>, startTs: number | null): number =>
  startTs ?? Math.floor(Date.parse(game.scheduledTipoff) / 1000) - PRE_OPEN_SECS

/**
 * The dial's move ticks (M4): the winner market's moves on the same time ring gameDial draws.
 * None without a market.
 */
export const dialTicks = (
  game: Pick<Game, 'scheduledTipoff'> & { activity?: Pick<GameActivity, 'moves'> },
  market: Pick<MarketSummary, 'endTs'> | undefined,
  startTs: number | null,
): MoveTick[] =>
  market ? moveTicks(game.activity?.moves, ringStart(game, startTs), market.endTs) : []

export function gameDial(
  game: GameFields,
  market: MarketSummary | undefined,
  startTs: number | null,
  proposed: Outcome | null,
  now: number,
): GameDial {
  const state = deriveDialState(game, market, now)
  const price = needlePrice(state, market, proposed)
  const secsLeft = secsToClose(market, now)
  // No time is left once trading stopped (R5c): a close at the final read, before end_ts,
  // leaves no ring that reads as time still to trade; nor for a game that started with no market.
  const timeLeft = !stillTrades(state, game, market !== undefined)
    ? 0
    : market
      ? timeLeftFraction(
          ringStart(game, startTs),
          market.endTs,
          effectiveTime(now, market.priceTs ?? 0),
        )
      : 1
  const label = dialLabel({
    game,
    outcome: market?.outcome ?? null,
    price,
    modelProb: game.modelProb,
    state,
    secsLeft,
  })
  return { state, price, timeLeft, secsLeft, label }
}

/** The crown trades in these states; Sell on the PositionCard shows only then. */
export const canTrade = (state: DialState): boolean => isTrading(state)

/**
 * The crown, inline or as the sheet, stays while the market trades, and also while a send is in
 * flight. Its result stays while the market is closed or halted, the states a mid-send close
 * lands in: such a close must not take the success line, or the R2 link to a transaction that
 * may still land, with it. Sending stays off then (checkTrade says why). Once the market moves on
 * to its result, the old line goes with the crown (N2).
 */
export const crownShown = (
  state: DialState,
  t: { stage: unknown; done: unknown; error: unknown },
): boolean =>
  canTrade(state) ||
  t.stage !== null ||
  ((state === 'closed' || state === 'halted') &&
    (t.done !== null || (t.error !== undefined && t.error !== null)))
