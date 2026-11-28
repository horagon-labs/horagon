// What a run of the reference agent did with a game (sim.ts: a simulation, or the real trades
// read off the recorded prices), measured the same way for both:
// - swaps and mUSDC spent, by quarter (Q1 to Q4, every overtime as OT) and in the last 5
//   minutes (Q4 with 5:00 or less on the clock, and every overtime);
// - |price - model|, the mean weighted by wall-clock time and the max, by quarter and in the last
//   5 minutes. Counted while the game is live and its market open (sim.ts simWindow), on frames
//   with time on the clock: a quarter break, halftime and the horn (no time left) are left out,
//   and so is a frame with no model;
// - flips: one agent trade after another on the other side within FLIP_SECS;
// - the swaps and budget left at the start of Q4, and the game-clock time of the last trade.
// Only the agent's trades count; a fan trade moves the price and nothing else.
import type { AgentParams } from './config'
import { type SimRun, simWindow, snapshotIndexAt } from './sim'
import type { SimFixture, SimSnapshot } from './sim-fixture'

export const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4', 'OT'] as const
export type Quarter = (typeof QUARTERS)[number]

/** Two agent trades on opposite sides this close together are a flip. */
export const FLIP_SECS = 120
/** The last 5 minutes of the fourth quarter. */
export const CLUTCH_SECS = 300

export function quarterOf(period: number): Quarter | null {
  if (period < 1) return null
  return period >= 5 ? 'OT' : (`Q${period}` as Quarter)
}

const inClutch = (period: number, clockSecs: number | null) =>
  period >= 5 || (period === 4 && clockSecs !== null && clockSecs <= CLUTCH_SECS)

export interface WindowStats {
  swaps: number
  /** mUSDC; null when a trade's size is unknown. */
  spendUsdc: number | null
  /** Time-weighted mean of |price - model|; null with no time counted. */
  meanGap: number | null
  maxGap: number | null
  /** Seconds counted for the gap. */
  secs: number
}

export interface GameMetrics {
  gameId: string
  source: SimRun['source']
  swaps: number
  spendUsdc: number | null
  quarters: Record<Quarter, WindowStats>
  clutch: WindowStats
  maxGapQ4: number | null
  flips: number
  /** At the first Q4 snapshot; null when the game never reached Q4. */
  atQ4: { ts: number; swapsLeft: number; budgetLeftUsdc: number | null } | null
  lastTrade: { ts: number; period: number; clockSecs: number | null } | null
  /**
   * The trade after which the agent could not trade again: its swap count reached, or less than
   * AGENT_MIN_SWAP of its budget left (unknown sizes count as 0). Null while neither ran out.
   */
  capOut: { cap: 'swaps' | 'budget'; ts: number; period: number; clockSecs: number | null } | null
  /** The price where the window ends. */
  endPrice: number
}

interface Acc {
  swaps: number
  spend: number | null
  gapSecs: number
  secs: number
  max: number | null
}

const emptyAcc = (): Acc => ({ swaps: 0, spend: 0, gapSecs: 0, secs: 0, max: null })

const stats = (a: Acc): WindowStats => ({
  swaps: a.swaps,
  spendUsdc: a.spend,
  meanGap: a.secs > 0 ? a.gapSecs / a.secs : null,
  maxGap: a.max,
  secs: a.secs,
})

const usdc = (raw: bigint | null) => (raw === null ? null : Number(raw) / 1e6)
const addSpend = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)

/** The price at `ts`: the last path point at or before it. */
function priceAt(path: SimRun['path'], ts: number): number {
  let p = path[0]?.[1] ?? Number.NaN
  for (const [t, v] of path) {
    if (t > ts) break
    p = v
  }
  return p
}

export function gameMetrics(
  f: SimFixture,
  run: SimRun,
  params: AgentParams,
  o: { flipSecs?: number } = {},
): GameMetrics {
  const flipSecs = o.flipSecs ?? FLIP_SECS
  const acc = Object.fromEntries(QUARTERS.map((q) => [q, emptyAcc()])) as Record<Quarter, Acc>
  const clutch = emptyAcc()
  const snapAt = (ts: number): SimSnapshot | null => {
    const i = snapshotIndexAt(f.snapshots, ts)
    return i >= 0 ? (f.snapshots[i] as SimSnapshot) : null
  }
  const agent = run.trades.filter((t) => t.who === 'agent')

  // Trades, by the quarter of the snapshot they were made on.
  let spend: number | null = 0
  for (const t of agent) {
    const s = snapAt(t.ts)
    const amount = usdc(t.amountIn)
    spend = addSpend(spend, amount)
    const q = s ? quarterOf(s[1]) : null
    if (!s || !q) continue
    acc[q].swaps++
    acc[q].spend = addSpend(acc[q].spend, amount)
    if (inClutch(s[1], s[2])) {
      clutch.swaps++
      clutch.spend = addSpend(clutch.spend, amount)
    }
  }

  // The gap, segment by segment between every snapshot and price change.
  const window = simWindow(f)
  if (window) {
    const cuts = new Set<number>([window.start, window.end])
    for (const [ts] of f.snapshots) if (ts > window.start && ts < window.end) cuts.add(ts)
    for (const [ts] of run.path) if (ts > window.start && ts < window.end) cuts.add(ts)
    const sorted = [...cuts].sort((a, b) => a - b)
    for (let i = 0; i + 1 < sorted.length; i++) {
      const from = sorted[i] as number
      const secs = (sorted[i + 1] as number) - from
      const s = snapAt(from)
      if (!s) continue
      const [, period, clock, model] = s
      const q = quarterOf(period)
      if (!q || clock === null || clock === 0 || model === null) continue
      const gap = Math.abs(priceAt(run.path, from) - model)
      const into = [acc[q], ...(inClutch(period, clock) ? [clutch] : [])]
      for (const a of into) {
        a.gapSecs += gap * secs
        a.secs += secs
        a.max = a.max === null ? gap : Math.max(a.max, gap)
      }
    }
  }

  let flips = 0
  for (let i = 1; i < agent.length; i++) {
    const [a, b] = [agent[i - 1], agent[i]]
    if (a && b && a.side !== b.side && b.ts - a.ts <= flipSecs) flips++
  }

  const q4 = f.snapshots.find(([, period]) => period >= 4)
  let atQ4: GameMetrics['atQ4'] = null
  if (q4) {
    const before = agent.filter((t) => t.ts < q4[0])
    const spentBefore = before.reduce<number | null>((s, t) => addSpend(s, usdc(t.amountIn)), 0)
    atQ4 = {
      ts: q4[0],
      swapsLeft: params.maxSwapsPerGame - before.length,
      budgetLeftUsdc: spentBefore === null ? null : Number(params.maxPerGame) / 1e6 - spentBefore,
    }
  }

  let capOut: GameMetrics['capOut'] = null
  let spentRaw = 0n
  for (const [i, t] of agent.entries()) {
    spentRaw += t.amountIn ?? 0n
    const cap =
      i + 1 >= params.maxSwapsPerGame
        ? 'swaps'
        : params.maxPerGame - spentRaw < params.minSwap
          ? 'budget'
          : null
    if (!cap) continue
    const s = snapAt(t.ts)
    capOut = { cap, ts: t.ts, period: s?.[1] ?? 0, clockSecs: s?.[2] ?? null }
    break
  }

  const last = agent.at(-1)
  const lastSnap = last ? snapAt(last.ts) : null
  const quarters = Object.fromEntries(QUARTERS.map((q) => [q, stats(acc[q])])) as Record<
    Quarter,
    WindowStats
  >
  return {
    gameId: f.gameId,
    source: run.source,
    swaps: agent.length,
    spendUsdc: spend,
    quarters,
    clutch: stats(clutch),
    maxGapQ4: quarters.Q4.maxGap,
    flips,
    atQ4,
    lastTrade:
      last && lastSnap ? { ts: last.ts, period: lastSnap[1], clockSecs: lastSnap[2] } : null,
    capOut,
    endPrice: priceAt(run.path, (window?.end ?? f.tipoff) - 1),
  }
}

export interface OverallMetrics {
  games: number
  gamesWithTrades: number
  swaps: number
  spendUsdc: number | null
  quarters: Record<Quarter, WindowStats>
  clutch: WindowStats
  /** The largest Q4 gap of any game, and the mean of each game's largest. */
  maxGapQ4: number | null
  meanMaxGapQ4: number | null
  flips: number
  atQ4: {
    games: number
    meanSwapsLeft: number | null
    meanBudgetLeftUsdc: number | null
    /** Games with no swap, or less than one max-size swap of budget, left at the start of Q4. */
    outOfSwaps: number
    outOfBudget: number
  }
  /** Games whose last agent trade came in Q4 or overtime. */
  lastTradeLate: number
  /** Games whose swap count or budget ran out, and of those, the ones out before Q4. */
  capOut: { swaps: number; budget: number; beforeQ4: number }
}

function pool(windows: WindowStats[]): WindowStats {
  let gapSecs = 0
  let secs = 0
  let max: number | null = null
  let spend: number | null = 0
  let swaps = 0
  for (const w of windows) {
    swaps += w.swaps
    spend = addSpend(spend, w.spendUsdc)
    if (w.meanGap !== null) gapSecs += w.meanGap * w.secs
    secs += w.secs
    if (w.maxGap !== null) max = max === null ? w.maxGap : Math.max(max, w.maxGap)
  }
  return { swaps, spendUsdc: spend, meanGap: secs > 0 ? gapSecs / secs : null, maxGap: max, secs }
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export function overallMetrics(games: GameMetrics[], params: AgentParams): OverallMetrics {
  const quarters = Object.fromEntries(
    QUARTERS.map((q) => [q, pool(games.map((g) => g.quarters[q]))]),
  ) as Record<Quarter, WindowStats>
  const maxes = games.map((g) => g.maxGapQ4).filter((x): x is number => x !== null)
  const atQ4 = games.map((g) => g.atQ4).filter((x) => x !== null)
  const budgets = atQ4.map((a) => a.budgetLeftUsdc)
  const perSwap = Number(params.maxPerSwap) / 1e6
  return {
    games: games.length,
    gamesWithTrades: games.filter((g) => g.swaps > 0).length,
    swaps: games.reduce((a, g) => a + g.swaps, 0),
    spendUsdc: games.reduce<number | null>((a, g) => addSpend(a, g.spendUsdc), 0),
    quarters,
    clutch: pool(games.map((g) => g.clutch)),
    maxGapQ4: maxes.length ? Math.max(...maxes) : null,
    meanMaxGapQ4: mean(maxes),
    flips: games.reduce((a, g) => a + g.flips, 0),
    atQ4: {
      games: atQ4.length,
      meanSwapsLeft: mean(atQ4.map((a) => a.swapsLeft)),
      meanBudgetLeftUsdc: budgets.some((b) => b === null)
        ? null
        : mean(budgets.filter((b): b is number => b !== null)),
      outOfSwaps: atQ4.filter((a) => a.swapsLeft <= 0).length,
      outOfBudget: atQ4.filter((a) => a.budgetLeftUsdc !== null && a.budgetLeftUsdc < perSwap)
        .length,
    },
    lastTradeLate: games.filter((g) => (g.lastTrade?.period ?? 0) >= 4).length,
    capOut: {
      swaps: games.filter((g) => g.capOut?.cap === 'swaps').length,
      budget: games.filter((g) => g.capOut?.cap === 'budget').length,
      beforeQ4: games.filter((g) => g.capOut && g.capOut.period < 4).length,
    },
  }
}

/** "Q3 6:38", "OT1 0:09"; "-" for an unknown clock. */
export function formatClock(t: { period: number; clockSecs: number | null }): string {
  const name = t.period >= 5 ? `OT${t.period - 4}` : `Q${t.period}`
  if (t.clockSecs === null) return `${name} -`
  const m = Math.floor(t.clockSecs / 60)
  const s = String(t.clockSecs % 60).padStart(2, '0')
  return `${name} ${m}:${s}`
}

const pts = (x: number | null) => (x === null ? '-' : (x * 100).toFixed(1))
const whole = (x: number | null) => (x === null ? '-' : Math.round(x).toString())
const slash = (xs: string[]) => xs.join(' / ')

/**
 * Two markdown tables, a row per game and the overall row: the activity (swaps and spend by
 * quarter, flips, what was left at Q4, the last trade), then the tracking (mean gap by quarter in
 * points, the last 5 minutes, the largest Q4 gap, the end price).
 */
export function metricsTables(
  rows: Array<{ label: string; metrics: GameMetrics }>,
  overall: OverallMetrics,
): string {
  const q = (w: Record<Quarter, WindowStats>, f: (s: WindowStats) => string) =>
    slash(QUARTERS.map((k) => f(w[k])))
  const activity = [
    '| Game | Swaps Q1/Q2/Q3/Q4/OT | Spend Q1/Q2/Q3/Q4/OT (mUSDC) | Flips | Left at Q4 (swaps / mUSDC) | Cap out | Last trade |',
    '|---|---|---|---|---|---|---|',
    ...rows.map(({ label, metrics: m }) =>
      [
        label,
        q(m.quarters, (s) => String(s.swaps)),
        q(m.quarters, (s) => whole(s.spendUsdc)),
        String(m.flips),
        m.atQ4 ? `${m.atQ4.swapsLeft} / ${whole(m.atQ4.budgetLeftUsdc)}` : '-',
        m.capOut ? `${m.capOut.cap}, ${formatClock(m.capOut)}` : '-',
        m.lastTrade ? formatClock(m.lastTrade) : '-',
      ].join(' | '),
    ),
    [
      'Overall',
      q(overall.quarters, (s) => String(s.swaps)),
      q(overall.quarters, (s) => whole(s.spendUsdc)),
      String(overall.flips),
      `mean ${whole(overall.atQ4.meanSwapsLeft)} / ${whole(overall.atQ4.meanBudgetLeftUsdc)}; out of swaps ${overall.atQ4.outOfSwaps}, of budget ${overall.atQ4.outOfBudget}`,
      `swaps ${overall.capOut.swaps}, budget ${overall.capOut.budget}; ${overall.capOut.beforeQ4} before Q4`,
      `${overall.lastTradeLate} of ${overall.gamesWithTrades} in Q4/OT`,
    ].join(' | '),
  ]
  const tracking = [
    '| Game | Mean gap Q1/Q2/Q3/Q4/OT (pts) | Last 5 min: swaps / mUSDC / mean gap / max gap | Max gap Q4 (pts) | End price |',
    '|---|---|---|---|---|',
    ...rows.map(({ label, metrics: m }) =>
      [
        label,
        q(m.quarters, (s) => pts(s.meanGap)),
        slash([
          String(m.clutch.swaps),
          whole(m.clutch.spendUsdc),
          pts(m.clutch.meanGap),
          pts(m.clutch.maxGap),
        ]),
        pts(m.maxGapQ4),
        `${(m.endPrice * 100).toFixed(1)}%`,
      ].join(' | '),
    ),
    [
      'Overall',
      q(overall.quarters, (s) => pts(s.meanGap)),
      slash([
        String(overall.clutch.swaps),
        whole(overall.clutch.spendUsdc),
        pts(overall.clutch.meanGap),
        pts(overall.clutch.maxGap),
      ]),
      `max ${pts(overall.maxGapQ4)}, mean ${pts(overall.meanMaxGapQ4)}`,
      '-',
    ].join(' | '),
  ]
  const line = (cells: string) => (cells.startsWith('|') ? cells : `| ${cells} |`)
  return [...activity.map(line), '', ...tracking.map(line)].join('\n')
}
