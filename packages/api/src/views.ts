// DB rows -> API v1 shapes (the zod schemas in @horagon/sdk/schemas). Pure functions.
import type { ClutchRow, GameWithMarkets, MarketRow, SnapshotRow } from '@horagon/db'
import {
  CLUTCH_DEFAULTS,
  type ClutchEvent,
  etDayRange,
  etNextDay,
  etNight,
  etToday,
  formatAmount,
  type Game,
  type GameActivity,
  type GameDetail,
  type GameHistory,
  type GameStatus,
  type MarketStatus,
  type MarketSummary,
  marketKindName,
  type Outcome,
  type Resolution,
} from '@horagon/sdk'
import { challengeEndsAt } from './dispute-window'

const secs = (d: Date) => Math.floor(d.getTime() / 1000)

export type PriceIndex = Map<string, { price: number; ts: Date }>

export function toMarketSummary(m: MarketRow, prices: PriceIndex): MarketSummary {
  const p = prices.get(m.pubkey)
  return {
    pubkey: m.pubkey,
    kind: marketKindName(m.kind),
    status: m.status as MarketStatus,
    endTs: secs(m.endTs),
    initialPriceBps: m.initialPriceBps,
    seedUsdc: formatAmount(m.seedAmount),
    price: p ? p.price : null,
    priceTs: p ? secs(p.ts) : null,
    outcome: (m.outcome as Outcome | null) ?? null,
  }
}

export function toGame(g: GameWithMarkets, prices: PriceIndex): Game {
  return {
    id: g.id,
    league: g.league,
    home: g.home,
    away: g.away,
    scheduledTipoff: g.scheduledTipoff.toISOString(),
    status: g.status as GameStatus,
    homeScore: g.homeScore,
    awayScore: g.awayScore,
    period: g.period,
    clockSecs: g.status === 'live' ? g.clockSecs : null,
    featured: g.featured,
    modelProb: g.status === 'scheduled' ? g.p0 : (g.modelProb ?? g.p0),
    markets: g.markets.map((m) => toMarketSummary(m, prices)),
    updatedAt: g.updatedAt.toISOString(),
  }
}

/**
 * A span in words: "3 hours", "2 h 10 min", "30 minutes", "15 minutes", "45 seconds". Used for a
 * market's latest close after tip-off and for the challenge window.
 */
export function spanWords(secs: number): string {
  const s = Math.max(0, Math.round(secs))
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  if (s % 86_400 === 0 && s > 0) return plural(s / 86_400, 'day')
  if (s % 3_600 === 0 && s > 0) return plural(s / 3_600, 'hour')
  if (s % 60 === 0 && s > 0) {
    return s < 3_600
      ? plural(s / 60, 'minute')
      : `${Math.floor(s / 3_600)} h ${(s % 3_600) / 60} min`
  }
  if (s < 60) return plural(s, 'second')
  return `${Math.floor(s / 60)} min ${s % 60} s`
}

/** The fields of a market its close rule is read from. */
export type RuleMarket = Pick<MarketRow, 'kind' | 'status' | 'endTs' | 'haltSig'>

/**
 * When this game's market closes, from the market's own end_ts and halt (never a constant: the
 * shakedown markets of ET 2026-11-24 and 11-25 ended 2 h 10 min after tip-off and were never
 * halted; today's end 3 h after it). The winner market speaks for the game. A market past
 * trading (a result proposed or later) with no halt traded until its end_ts.
 */
export function closeRule(
  g: Pick<GameWithMarkets, 'scheduledTipoff'>,
  market: RuleMarket | undefined,
): string {
  if (!market) {
    return 'A market closes at our first read of the final, a few seconds to minutes after the last play (the keeper halts it then), or at the latest at the end time the keeper sets when it creates the market.'
  }
  const after = spanWords(secs(market.endTs) - secs(g.scheduledTipoff))
  if (market.haltSig) {
    return `This market closed with a halt, before its latest close ${after} after the scheduled tip-off.`
  }
  if (market.status !== 'open' && market.status !== 'halted') {
    return `This market closed at its end time, ${after} after the scheduled tip-off: it was never halted, so it did not close at our first read of the final.`
  }
  return `A market closes at our first read of the final, a few seconds to minutes after the last play (the keeper halts it then), or ${after} after the scheduled tip-off at the latest.`
}

/**
 * The challenge window as the program's Config sets it today (`disputeWindowSecs`, null when
 * unread): the admin key can change it, from 60 s to 7 days, so it is never stated as fixed.
 */
export function challengeRule(disputeWindowSecs: number | null): string {
  const span =
    disputeWindowSecs === null
      ? 'during the challenge window'
      : `for ${spanWords(disputeWindowSecs)}`
  return `Results are proposed with public evidence and can be challenged by a guardian ${span} before they become final. The window is a setting in the program's Config that the admin key can change, from 60 s to 7 days. Play money on devnet: no real value, no prizes.`
}

/** Spec section 6.2, as shown under "Market rules" on the game page. */
export function marketRules(
  g: Pick<GameWithMarkets, 'home' | 'away' | 'scheduledTipoff'>,
  markets: readonly RuleMarket[],
  disputeWindowSecs: number | null,
): string[] {
  const rules: string[] = []
  const kinds = markets.map((m) => m.kind)
  if (kinds.includes(0)) {
    rules.push(
      `Winner market: YES if ${g.home} (home) wins, overtime included. Buy ${g.away} = buy NO.`,
    )
  }
  if (kinds.includes(1)) {
    rules.push(
      `Second-half market: YES if ${g.home} scores more points than ${g.away} in Q3 + Q4, overtime excluded. A tie resolves NO.`,
    )
  }
  rules.push(
    `${closeRule(g, markets.find((m) => m.kind === 0) ?? markets[0])} The keeper also halts a market if it has not started 24 hours after the scheduled tip-off, if it is postponed or canceled, or if every score feed goes silent for more than 10 minutes in Q4 or overtime.`,
    'A guardian can also halt a market by hand, for example when the score feed is down near the close or shows something wrong. A halt cannot be undone.',
    'Postponed games: a makeup game within 7 days of the scheduled tip-off decides the market; otherwise it resolves NO. Redeeming a YES + NO pair for 1 mUSDC works at any time.',
    challengeRule(disputeWindowSecs),
  )
  return rules
}

/** The rule line of the Clutch Window's team liquidity, from the detector's defaults. */
export function clutchRule(): string {
  const minutes = CLUTCH_DEFAULTS.maxClockSecs / 60
  return `Team liquidity: when a game is within ${CLUTCH_DEFAULTS.maxMargin} points with ${minutes} minutes or less left in Q4 or overtime, the team may add liquidity once, to keep the pool deep. It is withdrawn when the market halts, or at the final horn, and it is never counted as a fan.`
}

/** A reserve that went in, or is in: the rule line shows only for these. */
const LIVE_OR_PAST: ReadonlySet<string> = new Set(['active', 'withdrawn', 'collected'])

/** The depth probe as the keeper quotes it, in whole mUSDC ("10"). */
const PROBE_USDC = formatAmount(BigInt(CLUTCH_DEFAULTS.depthProbeUsdc) * 1_000_000n)

function clutchDepth(row: ClutchRow): ClutchEvent['depth'] {
  if (row.impactBeforeBps === null || row.depthAt === null) return null
  const clean = row.depthClean !== false
  const after = clean ? row.impactAfterBps : row.impactAfterSimBps
  if (after === null) return null
  return {
    probeUsdc: PROBE_USDC,
    impactBeforeBps: row.impactBeforeBps,
    impactAfterBps: after,
    clean,
    measuredAt: secs(row.depthAt),
  }
}

/**
 * A `clutch_deposits` row as the game detail shows it: null while `pending` (nothing is known
 * yet). `haltTs` is the halt's block time, when known: the lag is from the halt to the withdraw,
 * and null when the withdraw came first.
 */
export function toClutch(row: ClutchRow | null, haltTs: number | null): ClutchEvent | null {
  if (!row || row.state === 'pending') return null
  const withdrawnAt = row.withdrawnAt ? secs(row.withdrawnAt) : null
  const lag =
    withdrawnAt !== null && haltTs !== null && withdrawnAt >= haltTs ? withdrawnAt - haltTs : null
  return {
    state: row.state,
    skipReason: row.skipReason ?? null,
    detectedAt: secs(row.detectedAt),
    period: row.period,
    clockSecs: row.clockSecs,
    homeScore: row.homeScore,
    awayScore: row.awayScore,
    amountUsdc: formatAmount(row.amount),
    spentUsdc: row.spentUsdc === null ? null : formatAmount(row.spentUsdc),
    lpWallet: row.lpWallet,
    depositSig: row.depositSig,
    depositedAt: row.depositedAt ? secs(row.depositedAt) : null,
    depth: clutchDepth(row),
    withdrawSig: row.withdrawSig,
    withdrawnAt,
    withdrawPath: row.withdrawPath ?? null,
    withdrawLagSecs: lag,
    withdrawRefused: row.withdrawRefused,
    collectSig: row.collectSig,
    collectedUsdc: row.collectedUsdc === null ? null : formatAmount(row.collectedUsdc),
  }
}

export function toResolution(
  m: MarketRow,
  publicUrl: string,
  disputeWindowSecs: number | null,
): Resolution {
  const kind = marketKindName(m.kind)
  return {
    market: m.pubkey,
    kind,
    status: m.status as MarketStatus,
    outcome: (m.outcome as Outcome | null) ?? null,
    evidenceHash: m.evidenceHash,
    evidenceUrl: m.evidenceHash ? `${publicUrl}/api/v1/evidence/${m.gameId}/${kind}` : null,
    createSig: m.createSig,
    haltSig: m.haltSig,
    proposeSig: m.proposeSig,
    finalizeSig: m.finalizeSig,
    recycleSig: m.recycleSig,
    externalLp: m.externalLp,
    gameMarket: m.gameMarketPda,
    proposedAt: m.proposedAt ? secs(m.proposedAt) : null,
    challengeEndsAt: challengeEndsAt(m.status, m.proposedAt, disputeWindowSecs),
  }
}

export function toGameDetail(
  g: GameWithMarkets,
  prices: PriceIndex,
  publicUrl: string,
  activity: GameActivity,
  disputeWindowSecs: number | null,
  clutch: { row: ClutchRow | null; haltTs: number | null } = { row: null, haltTs: null },
): GameDetail {
  const rules = marketRules(g, g.markets, disputeWindowSecs)
  if (clutch.row && LIVE_OR_PAST.has(clutch.row.state)) {
    // After the halt rule: the reserve leaves with the halt.
    rules.splice(rules.length - 2, 0, clutchRule())
  }
  return {
    ...toGame(g, prices),
    rules,
    resolutions: g.markets.map((m) => toResolution(m, publicUrl, disputeWindowSecs)),
    activity,
    clutch: toClutch(clutch.row, clutch.haltTs),
  }
}

export function toHistory(
  gameId: string,
  snapshots: SnapshotRow[],
  prices: Array<{ market: string; ts: Date; price: number }>,
): GameHistory {
  return {
    gameId,
    snapshots: snapshots.map((s) => ({
      ts: secs(s.ts),
      homeScore: s.homeScore,
      awayScore: s.awayScore,
      period: s.period,
      clockSecs: s.clockSecs,
      modelProb: s.modelProb,
    })),
    prices: prices.map((p) => ({ market: p.market, ts: secs(p.ts), price: p.price })),
  }
}

export { etDayRange, etNextDay, etNight, etToday }
