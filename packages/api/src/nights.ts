// GET /api/v1/nights/{date} (first-screen story, spec W1): each final NBA game of one ET date with
// a winner market, told from the winner's side, so the first screen reads one answer instead of
// a /history per game. The opening and closing price, whether the price moved, the low, the
// model and price lines (at most NIGHT_POINTS each, low and high kept) and who traded. Practice
// (league PRACTICE) never counts. First screen v2 S8 adds the night's facts: the reference
// agent's cap (activity.ts agentCap, from the caps of the night's era, AGENT_CAP_ERAS), the
// hero's frames (`nightMoments`, pinned rules over the full history, never picked), the first
// Final read, the halt's block time (halt-time.ts) and the evidence hash. `nightGame` and
// `nightMoments` are pure; `nightFor` reads the DB and the halt times.
import {
  type Db,
  type GameWithMarkets,
  latestPrices,
  listGames,
  listMarketTrades,
  listPricePoints,
  listSnapshotsOf,
  type PricePointRow,
  type SnapshotRow,
  type TradeRow,
  walletsWithBotMemo,
} from '@horagon/db'
import {
  etDayRange,
  type MarketStatus,
  NIGHT_POINTS,
  type Night,
  type NightGame,
  type NightLow,
  type NightMoment,
  type NightMoments,
  type NightPoint,
} from '@horagon/sdk'
import { isUpset, winnerOpened } from '@horagon/sdk/study'
import { gameActivity } from './activity'
import { challengeEndsAt } from './dispute-window'
import type { HaltTimes } from './halt-time'
import { fleetTally } from './proof'

export { NIGHT_POINTS }

/** A price this close to the opening one (half a point) has not moved. */
export const MOVED_MIN = 0.005

const secs = (d: Date) => Math.floor(d.getTime() / 1000)

/**
 * At most `max` points of `points` (time order kept): the first and the last, the lowest and the
 * highest, every index in `keep`, then evenly spaced ones. A line that fits is returned whole.
 */
export function downsample(
  points: readonly NightPoint[],
  keep: readonly number[] = [],
  max = NIGHT_POINTS,
): NightPoint[] {
  if (points.length <= max) return [...points]
  let lo = 0
  let hi = 0
  points.forEach(([, p], i) => {
    if (p < (points[lo] as NightPoint)[1]) lo = i
    if (p > (points[hi] as NightPoint)[1]) hi = i
  })
  const last = points.length - 1
  const chosen = new Set([0, last, lo, hi, ...keep.filter((i) => i >= 0 && i <= last)])
  // Even steps over the rest, until `max`: each step adds an index not chosen yet.
  const room = max - chosen.size
  for (let k = 1; k <= room; k++) chosen.add(Math.round((k * last) / (room + 1)))
  for (let i = 1; chosen.size < max && i < last; i++) chosen.add(i)
  return [...chosen].sort((a, b) => a - b).map((i) => points[i] as NightPoint)
}

export interface NightInput {
  game: GameWithMarkets
  /** This game's snapshots, oldest first. */
  snapshots: readonly SnapshotRow[]
  /** The winner market's price points, oldest first. */
  prices: readonly PricePointRow[]
  /** The winner market's last indexed price. */
  latest: { price: number } | undefined
  /** The winner market's swaps. */
  trades: TradeRow[]
  /** Wallets that sent a `horagon:bot` swap on any market. */
  memoWallets: ReadonlySet<string>
  /** The on-chain challenge window, or null when it could not be read. */
  windowSecs: number | null
  /** The winner market's halt block time (halt-time.ts); null or absent when unknown. */
  haltTs?: number | null
}

/** A snapshot the keeper wrote once the game was final: the feed's clock is gone. */
const isFinalState = (s: SnapshotRow) => s.clockSecs === null && s.period >= 4

/** The game at one moment, from the winner's side. */
export interface MomentScore {
  period: number
  clockSecs: number | null
  winnerScore: number
  loserScore: number
}

export interface MomentInput {
  /** The winner's price points from the open to the first Final read, oldest first. */
  price: readonly NightPoint[]
  /** The snapshots with a game clock up to the first Final read, oldest first. */
  live: ReadonlyArray<MomentScore & { ts: number }>
  /** The winner's opening price, 0..1. */
  opened: number
  /** The first Final read, with the final score; null when the feed never gave one. */
  final: (MomentScore & { ts: number }) | null
  /** The winner's side of the last indexed price (it stops at the halt). */
  closed: number | null
  /** The agent's cap (activity.ts agentCap); null: not capped. */
  cappedAt: number | null
  /** Block times of every swap on the market by a wallet other than the agent's. */
  otherTrades: readonly number[]
}

const scoreOf = (s: MomentScore): MomentScore => ({
  period: s.period,
  clockSecs: s.clockSecs,
  winnerScore: s.winnerScore,
  loserScore: s.loserScore,
})

/** Before tip-off: the market's open. */
const PREGAME: MomentScore = { period: 0, clockSecs: null, winnerScore: 0, loserScore: 0 }

/**
 * The hero's frames of one night game (first screen v2 §7), by pinned rules over the full price
 * line and the live snapshots, all from the winner's side:
 * - open: the market's first indexed price, at the opening price;
 * - low: the lowest price from tip-off to the first Final read (ties: the earliest), only when
 *   at least MOVED_MIN under the open (else the open is the low, and no frame is added);
 * - firstLead: the first snapshot after the low with the winner ahead, only when it was not ahead
 *   at the low; its price is the one that score stood at, the last price point before the score
 *   next changed (the market's answer to the lead, not the instant before it);
 * - cap: `cappedAt`, only when capped; the price the agent left there, the last point from the
 *   cap on before any other wallet's swap;
 * - final: the first Final read and the final score, at the closing price.
 * A moment is `stoodStill` when it is at or after the cap and no other wallet swapped between
 * the cap and it (for the final, up to the halt). The low then falls after the cap only when the
 * capping swap set it, and the rest frame (the low, R25) shows that the price stood still.
 */
export function nightMoments(i: MomentInput): NightMoments {
  const { cappedAt } = i
  const stoodStill = (ts: number) =>
    cappedAt !== null && ts >= cappedAt && !i.otherTrades.some((t) => t > cappedAt && t <= ts)
  const tip = i.live[0]
  /** The game at `ts`: the last live snapshot at or before it; before tip-off, the open. */
  const scoreAt = (ts: number): MomentScore => {
    const s = i.live.filter((x) => x.ts <= ts).at(-1)
    return s ? scoreOf(s) : PREGAME
  }
  const moment = (ts: number, prob: number, score: MomentScore): NightMoment => ({
    ts,
    prob,
    ...score,
    stoodStill: stoodStill(ts),
  })

  const first = i.price[0]
  const open = first ? moment(first[0], i.opened, scoreAt(first[0])) : null

  let low: NightMoment | null = null
  if (tip) {
    let best: NightPoint | undefined
    for (const p of i.price) if (p[0] >= tip.ts && (!best || p[1] < best[1])) best = p
    if (best && i.opened - best[1] >= MOVED_MIN) low = moment(best[0], best[1], scoreAt(best[0]))
  }

  let firstLead: NightMoment | null = null
  if (low && low.winnerScore <= low.loserScore) {
    const after = low.ts
    const k = i.live.findIndex((s) => s.ts > after && s.winnerScore > s.loserScore)
    const lead = i.live[k]
    if (lead) {
      const changed = i.live
        .slice(k + 1)
        .find((s) => s.winnerScore !== lead.winnerScore || s.loserScore !== lead.loserScore)
      const end = changed?.ts ?? Number.POSITIVE_INFINITY
      const stood = i.price.filter(([t]) => t < end).at(-1)
      if (stood) firstLead = moment(lead.ts, stood[1], scoreOf(lead))
    }
  }

  let cap: NightMoment | null = null
  if (cappedAt !== null) {
    const next = Math.min(...i.otherTrades.filter((t) => t > cappedAt))
    const left =
      i.price.filter(([t]) => t >= cappedAt && t < next).at(-1) ??
      i.price.filter(([t]) => t <= cappedAt).at(-1)
    if (left) cap = moment(cappedAt, left[1], scoreAt(cappedAt))
  }

  let final: NightMoment | null = null
  if (i.final) {
    const prob = i.closed ?? i.price.at(-1)?.[1] ?? i.opened
    final = {
      ts: i.final.ts,
      prob,
      ...scoreOf(i.final),
      stoodStill: stoodStill(Number.POSITIVE_INFINITY),
    }
  }

  return { open, low, firstLead, cap, final }
}

/**
 * The night's view of one game, or null when it is not a final NBA game with a winner market and
 * a winner. The model line runs from tip-off to the first Final snapshot (score fixes written
 * later are not drawn); the price line from the open to that same moment.
 */
export function nightGame(i: NightInput): NightGame | null {
  const g = i.game
  const m = g.markets.find((x) => x.kind === 0)
  if (!m || g.status !== 'final' || g.homeScore === g.awayScore) return null
  const homeWon = g.homeScore > g.awayScore
  const side = (p: number) => (homeWon ? p : 1 - p)

  const played = i.snapshots.filter((s) => s.period >= 1 && s.modelProb !== null)
  const finalAt = played.find(isFinalState)
  const cut = finalAt ? secs(finalAt.ts) : Number.POSITIVE_INFINITY
  const kept = played.filter((s) => secs(s.ts) <= cut)
  const live = kept.filter((s) => s.clockSecs !== null)

  const scoreAt = (s: SnapshotRow) => ({
    period: s.period,
    clockSecs: s.clockSecs,
    winnerScore: homeWon ? s.homeScore : s.awayScore,
    loserScore: homeWon ? s.awayScore : s.homeScore,
  })

  // The model's low while the game was on (the Final snapshot has no clock); ties: the earliest.
  let modelLow = -1
  for (let k = 0; k < kept.length; k++) {
    const s = kept[k] as SnapshotRow
    if (s.clockSecs === null) continue
    const best = kept[modelLow]
    if (!best || side(s.modelProb as number) < side(best.modelProb as number)) modelLow = k
  }

  const priceLine: NightPoint[] = i.prices
    .filter((p) => secs(p.ts) <= cut)
    .map((p) => [secs(p.ts), side(p.price)])

  const activity = gameActivity(i.trades, i.memoWallets, undefined, {
    market: m.pubkey,
    tipoff: secs(g.scheduledTipoff),
    period: g.period,
  })
  // Horagon's fleet agents, a part of `others`: present only when one traded this market.
  const fleet = fleetTally(i.trades)
  const calls = {
    fans: activity.fans.swaps,
    fanWallets: activity.fans.wallets,
    agent: activity.agent.swaps,
    others: activity.others.swaps,
    ...(fleet ? { fleet: fleet.swaps } : {}),
  }
  const total = calls.fans + calls.agent + calls.others
  const openedBps = winnerOpened(m.initialPriceBps, homeWon)
  const closed = i.latest ? side(i.latest.price) : null
  const moved = total > 0 && closed !== null && Math.abs(closed - openedBps / 10_000) >= MOVED_MIN

  // Once the price moved, the low is the price's while the game was on, with the score then.
  let priceLow = -1
  const first = live[0]
  if (moved && first) {
    for (let k = 0; k < priceLine.length; k++) {
      const [t, prob] = priceLine[k] as NightPoint
      const best = priceLine[priceLow]
      if (t >= secs(first.ts) && (!best || prob < best[1])) priceLow = k
    }
  }

  let low: NightLow | null = null
  const lowPrice = priceLine[priceLow]
  const lowModel = kept[modelLow]
  if (lowPrice) {
    const [t, prob] = lowPrice
    const at = live.filter((s) => secs(s.ts) <= t).at(-1) ?? (first as SnapshotRow)
    low = { ts: t, prob, ...scoreAt(at), from: 'price' }
  } else if (lowModel) {
    low = {
      ts: secs(lowModel.ts),
      prob: side(lowModel.modelProb as number),
      ...scoreAt(lowModel),
      from: 'model',
    }
  }

  const firstFinalReadTs = finalAt ? secs(finalAt.ts) : null
  const { cappedAt, capKind } = activity.agent
  const moments = nightMoments({
    price: priceLine,
    live: live.map((s) => ({ ts: secs(s.ts), ...scoreAt(s) })),
    opened: openedBps / 10_000,
    final:
      firstFinalReadTs === null
        ? null
        : {
            ts: firstFinalReadTs,
            period: g.period,
            clockSecs: null,
            winnerScore: homeWon ? g.homeScore : g.awayScore,
            loserScore: homeWon ? g.awayScore : g.homeScore,
          },
    closed,
    cappedAt,
    otherTrades: i.trades
      .filter((t) => t.wallet !== activity.agent.wallet)
      .map((t) => secs(t.blockTime)),
  })
  const haltTs = i.haltTs ?? null

  const periodStarts: number[] = []
  for (const s of kept) {
    while (periodStarts.length < s.period) periodStarts.push(secs(s.ts))
  }

  return {
    id: g.id,
    home: g.home,
    away: g.away,
    homeScore: g.homeScore,
    awayScore: g.awayScore,
    winner: homeWon ? g.home : g.away,
    loser: homeWon ? g.away : g.home,
    scheduledTipoff: g.scheduledTipoff.toISOString(),
    period: g.period,
    market: m.pubkey,
    endTs: secs(m.endTs),
    openedBps,
    closed,
    moved,
    upset: isUpset(m.initialPriceBps, homeWon),
    overtime: g.period >= 5,
    low,
    periodStarts,
    model: downsample(
      kept.map((s) => [secs(s.ts), side(s.modelProb as number)]),
      [modelLow],
    ),
    price: downsample(priceLine, [priceLow]),
    calls,
    agent: {
      swaps: activity.agent.swaps,
      volumeUsdc: activity.agent.volumeUsdc,
      lastTs: activity.lastAgentTradeTs,
      cappedAt,
      capKind,
    },
    moments,
    firstFinalReadTs,
    haltTs,
    closedAt:
      haltTs !== null
        ? { ts: haltTs, from: 'halt' }
        : firstFinalReadTs !== null
          ? { ts: firstFinalReadTs, from: 'final-read' }
          : null,
    resolution: {
      market: m.pubkey,
      status: m.status as MarketStatus,
      proposedAt: m.proposedAt === null ? null : secs(m.proposedAt),
      challengeEndsAt: challengeEndsAt(m.status, m.proposedAt, i.windowSecs),
      evidenceHash: m.evidenceHash,
    },
  }
}

/** Nights served while a halted market's block time is still unread (halt-time.ts retries it). */
const haltPendingNights = new WeakSet<Night>()

/**
 * True when `night` (from nightFor) has a halted winner market whose halt block time could not be
 * read yet: the route caches such a night briefly, so the halt time shows once it is final.
 */
export function haltPending(night: Night): boolean {
  return haltPendingNights.has(night)
}

/**
 * One ET night (`date`, YYYY-MM-DD): its final NBA games with a winner market, by tip-off. Five
 * reads for the whole night, whatever its size; the challenge window only while a result is
 * proposed; the halt block times of its halted markets (halt-time.ts reads each once).
 */
export async function nightFor(
  db: Db,
  date: string,
  disputeWindow: () => Promise<number | null>,
  haltTimes: HaltTimes = async () => new Map(),
): Promise<Night> {
  const listed = await listGames(db, {
    ...etDayRange(date),
    statuses: ['final'],
    leagues: ['NBA'],
  })
  const winners = new Map(
    listed.flatMap((g) => {
      const m = g.markets.find((x) => x.kind === 0)
      return m ? [[g.id, m.pubkey] as const] : []
    }),
  )
  const keys = [...winners.values()]
  const proposed = listed.some((g) => g.markets.some((m) => m.status === 'proposed'))
  const haltSigs = new Map(
    listed.flatMap((g) => {
      const m = g.markets.find((x) => x.kind === 0)
      return m?.haltSig ? [[m.pubkey, m.haltSig] as const] : []
    }),
  )
  const [snapshots, prices, latest, trades, windowSecs, halts] = await Promise.all([
    listSnapshotsOf(db, [...winners.keys()]),
    listPricePoints(db, keys),
    latestPrices(db, keys),
    listMarketTrades(db, keys),
    proposed ? disputeWindow() : Promise.resolve(null),
    haltSigs.size > 0
      ? haltTimes([...haltSigs.values()])
      : Promise.resolve(new Map<string, number>()),
  ])
  const memoWallets = await walletsWithBotMemo(db, [...new Set(trades.map((t) => t.wallet))])
  const games = listed.flatMap((game) => {
    const key = winners.get(game.id)
    const g = nightGame({
      game,
      snapshots: snapshots.filter((s) => s.gameId === game.id),
      prices: prices.filter((p) => p.market === key),
      latest: key === undefined ? undefined : latest.get(key),
      trades: trades.filter((t) => t.market === key),
      memoWallets,
      windowSecs,
      haltTs: halts.get(haltSigs.get(key ?? '') ?? '') ?? null,
    })
    return g ? [g] : []
  })
  const night: Night = { date, upsets: games.filter((g) => g.upset).length, games }
  if ([...haltSigs.values()].some((sig) => !halts.has(sig))) haltPendingNights.add(night)
  return night
}
