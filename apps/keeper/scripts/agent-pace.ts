// The pace study: runs pacing policies (src/agent/sim-pace.ts) on every recorded game, at
// today's market terms, and prints one row of metrics per candidate for the tuning night
// (ET 2026-11-27) and the holdout (ET 2026-11-25). Reads local files only.
//   pnpm --filter @horagon/keeper exec tsx scripts/agent-pace.ts [--only a-*,x-chosen] [--games]
//     [--csv] [--phase 10] [--fans ignore] [--recorded | --practice | --overtime]
// The candidates, by name prefix: a- b- c- d- e- one family each (pace by game time,
// hysteresis, smoothing, sizing and caps, other rules); p- the reserve pace combined; g- a grid
// over the reserve pace; w- a grid over the power pace; x- the chosen policy and each rule
// taken out or varied; agent the agent's own decide() at today's defaults (the chosen policy as
// built, pace.ts) and agent-pre-pace decide() as it ran before pacing. Every other candidate runs
// on the agent's parameters before pacing (sim.ts PRE_PACE_PARAMS, 40 swaps), with decide()'s own
// pace rules off. --recorded keeps the market terms as recorded, --practice runs every game as a
// 6x Practice replay, --overtime runs synthetic games that go to overtime.
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { cdf } from '@horagon/sdk/math'
import { type AgentParams, defaultAgentParams } from '../src/agent/config'
import {
  baselinePolicy,
  PRE_PACE_PARAMS,
  type SimRun,
  simulateGame,
  snapshotIndexAt,
  TODAY_TERMS,
  withMarketTerms,
} from '../src/agent/sim'
import type { SimFixture, SimSnapshot } from '../src/agent/sim-fixture'
import { type GameMetrics, gameMetrics } from '../src/agent/sim-metrics'
import { NEUTRAL, type PaceConfig, pacePolicy } from '../src/agent/sim-pace'
import { stripArgSeparator } from '../src/ops/args'
import { loadFixtures } from './agent-sim'

export const TUNE = '2026-11-27'
export const HOLDOUT = '2026-11-25'

/** Weights of the objective: Q1-Q3 1, Q4 above 5:00 2, the last 5 minutes and OT 4. */
export const WEIGHTS = { early: 1, q4: 2, clutch: 4 } as const

export interface Candidate {
  name: string
  cfg: PaceConfig
  params?: Partial<AgentParams>
  /**
   * Run the agent's own decide() on the defaults and `params` (cfg unused), instead of the
   * study's policy around decide() on the parameters before pacing.
   */
  decide?: true
}

/** The parameters a candidate runs on: the defaults, then the pre-pace ones unless it is decide(). */
export function candidateParams(c: Candidate): Partial<AgentParams> {
  return c.decide ? { ...c.params } : { ...PRE_PACE_PARAMS, ...c.params }
}

export interface PaceGame {
  f: SimFixture
  run: SimRun
  m: GameMetrics
  /** Weighted |gap| seconds and weighted seconds. */
  wGapSecs: number
  wSecs: number
  q4Flips: number
  extremes: number
  /** Swaps under 10 mUSDC. */
  tiny: number
  /** At the first read of Q4 5:00 or less; null when the game never got there. */
  atClutch: { model: number | null; swapsLeft: number; budgetLeft: number } | null
}

const gs = (w: { meanGap: number | null; secs: number }) => (w.meanGap ?? 0) * w.secs

export interface RunOptions {
  phaseSecs?: number
  fans?: 'replay' | 'ignore'
}

export function paceGame(f: SimFixture, c: Candidate, o: RunOptions = {}): PaceGame {
  const params = { ...defaultAgentParams(), ...candidateParams(c) }
  const run = simulateGame(f, {
    policy: c.decide ? baselinePolicy : pacePolicy(c.cfg),
    params: candidateParams(c),
    phaseSecs: o.phaseSecs ?? 0,
    fans: o.fans ?? 'replay',
  })
  const m = gameMetrics(f, run, params)
  const q = m.quarters
  const clutchQ4GapSecs = gs(m.clutch) - gs(q.OT)
  const clutchQ4Secs = m.clutch.secs - q.OT.secs
  const wGapSecs =
    WEIGHTS.early * (gs(q.Q1) + gs(q.Q2) + gs(q.Q3)) +
    WEIGHTS.q4 * (gs(q.Q4) - clutchQ4GapSecs) +
    WEIGHTS.clutch * gs(m.clutch)
  const wSecs =
    WEIGHTS.early * (q.Q1.secs + q.Q2.secs + q.Q3.secs) +
    WEIGHTS.q4 * (q.Q4.secs - clutchQ4Secs) +
    WEIGHTS.clutch * m.clutch.secs
  const agent = run.trades.filter((t) => t.who === 'agent')
  const snapAt = (ts: number) => {
    const i = snapshotIndexAt(f.snapshots, ts)
    return i >= 0 ? (f.snapshots[i] as SimSnapshot) : null
  }
  let q4Flips = 0
  for (let i = 1; i < agent.length; i++) {
    const [a, b] = [agent[i - 1], agent[i]]
    if (a && b && a.side !== b.side && b.ts - a.ts <= 120 && (snapAt(b.ts)?.[1] ?? 0) >= 4)
      q4Flips++
  }
  const extremes = agent.filter((t) => t.priceAfter < 0.03 || t.priceAfter > 0.97).length
  const clutch = f.snapshots.find(([, p, c]) => p >= 5 || (p === 4 && c !== null && c <= 300))
  let atClutch: PaceGame['atClutch'] = null
  if (clutch) {
    const before = agent.filter((t) => t.ts < clutch[0])
    const spent = before.reduce((s, t) => s + Number(t.amountIn ?? 0n), 0) / 1e6
    atClutch = {
      model: clutch[3],
      swapsLeft: params.maxSwapsPerGame - before.length,
      budgetLeft: Number(params.maxPerGame) / 1e6 - spent,
    }
  }
  const tiny = agent.filter((t) => (t.amountIn ?? 0n) < 10_000_000n).length
  return { f, run, m, wGapSecs, wSecs, q4Flips, extremes, tiny, atClutch }
}

export interface PaceSummary {
  weighted: number
  quarters: [number, number, number, number]
  clutchMean: number
  clutchMax: number
  flips: number
  q4Flips: number
  swaps: number
  spend: number
  clutchSwaps: number
  capBeforeQ4: number
  /** Close games (model 10-90% at Q4 5:00): fewest swaps and least budget left there. */
  closeGames: number
  closeMinSwaps: number
  closeMinBudget: number
  extremes: number
  tiny: number
}

const pooled = (
  games: PaceGame[],
  pick: (g: PaceGame) => { meanGap: number | null; secs: number },
) => {
  const secs = games.reduce((s, g) => s + pick(g).secs, 0)
  return secs > 0 ? games.reduce((s, g) => s + gs(pick(g)), 0) / secs : 0
}

export function summarize(games: PaceGame[]): PaceSummary {
  const close = games.filter(
    (g) =>
      g.atClutch && g.atClutch.model !== null && g.atClutch.model >= 0.1 && g.atClutch.model <= 0.9,
  )
  return {
    weighted: games.reduce((s, g) => s + g.wGapSecs, 0) / games.reduce((s, g) => s + g.wSecs, 0),
    quarters: [
      pooled(games, (g) => g.m.quarters.Q1),
      pooled(games, (g) => g.m.quarters.Q2),
      pooled(games, (g) => g.m.quarters.Q3),
      pooled(games, (g) => g.m.quarters.Q4),
    ],
    clutchMean: pooled(games, (g) => g.m.clutch),
    clutchMax: Math.max(...games.map((g) => g.m.clutch.maxGap ?? 0)),
    flips: games.reduce((s, g) => s + g.m.flips, 0),
    q4Flips: games.reduce((s, g) => s + g.q4Flips, 0),
    swaps: games.reduce((s, g) => s + g.m.swaps, 0),
    spend: games.reduce((s, g) => s + (g.m.spendUsdc ?? 0), 0),
    clutchSwaps: games.reduce((s, g) => s + g.m.clutch.swaps, 0),
    capBeforeQ4: games.filter((g) => g.m.capOut && g.m.capOut.period < 4).length,
    closeGames: close.length,
    closeMinSwaps: Math.min(...close.map((g) => g.atClutch?.swapsLeft ?? 0)),
    closeMinBudget: Math.min(...close.map((g) => g.atClutch?.budgetLeft ?? 0)),
    extremes: games.reduce((s, g) => s + g.extremes, 0),
    tiny: games.reduce((s, g) => s + g.tiny, 0),
  }
}

const pt = (x: number) => (x * 100).toFixed(1)

export function summaryCells(s: PaceSummary): string[] {
  return [
    pt(s.weighted),
    s.quarters.map(pt).join('/'),
    `${pt(s.clutchMean)} / ${pt(s.clutchMax)}`,
    `${s.flips} (${s.q4Flips})`,
    `${s.swaps} (${s.tiny}) / ${Math.round(s.spend)}`,
    String(s.clutchSwaps),
    String(s.capBeforeQ4),
    `${s.closeMinSwaps} / ${Math.round(s.closeMinBudget)} (${s.closeGames})`,
    String(s.extremes),
  ]
}

export const HEADER =
  '| Candidate | Night | W gap | Gap Q1/Q2/Q3/Q4 | Last 5: mean / max | Flips (Q4) | Swaps (under 10) / mUSDC | Last-5 swaps | Cap out < Q4 | Close at Q4 5:00: min swaps / mUSDC left (games) | Trades past 3-97% |\n|---|---|---|---|---|---|---|---|---|---|---|'

export function runCandidates(candidates: Candidate[], fixtures: SimFixture[], o: RunOptions = {}) {
  return candidates.map((c) => {
    const games = fixtures.map((f) => paceGame(f, c, o))
    const of = (date: string) => summarize(games.filter((g) => g.f.gameDate === date))
    return { c, games, tune: of(TUNE), holdout: of(HOLDOUT) }
  })
}

// ---- The candidates.

const sched = (
  reserve: number,
  release: 'step' | 'linear' | 'clutch' = 'step',
  head = 0.1,
  clutchShare = 0,
  otShare = 0.1,
) => ({ head, reserve, release, clutchShare, otShare })

const c = (name: string, cfg: Partial<PaceConfig>, params?: Partial<AgentParams>): Candidate => ({
  name,
  cfg: { ...NEUTRAL, ...cfg },
  ...(params ? { params } : {}),
})

/** The chosen policy, and each of its rules taken out or varied in turn. */
export const CHOSEN: PaceConfig = {
  ...NEUTRAL,
  schedule: { kind: 'power', head: 0.1, gamma: 0.5, marketClock: true },
  smoothing: { kind: 'emaReads', n: 8 },
  smoothEarlyOnly: true,
  withModel: true,
  holdWallSecs: 120,
  regressionSecs: 30,
  otExtra: 0.1,
}
export const CHOSEN_PARAMS: Partial<AgentParams> = { maxSwapsPerGame: 60 }

export const CANDIDATES: Candidate[] = [
  c('baseline', {}),
  // The agent's own decide(): at today's defaults, and with the parameters it ran on before.
  { name: 'agent', cfg: NEUTRAL, decide: true },
  { name: 'agent-pre-pace', cfg: NEUTRAL, decide: true, params: PRE_PACE_PARAMS },
  // (a) pacing by game time
  c('a-r30-step', { schedule: sched(0.3) }),
  c('a-r40-step', { schedule: sched(0.4) }),
  c('a-r50-step', { schedule: sched(0.5) }),
  c('a-r40-lin', { schedule: sched(0.4, 'linear') }),
  c('a-r40-clutch15', { schedule: sched(0.4, 'clutch', 0.1, 0.15) }),
  c('a-r40-budgetonly', { schedule: sched(0.4), paceSwaps: false }),
  c('a-lin-whole', { schedule: sched(0.225, 'linear', 0.1, 0, 0) }),
  // (b) hysteresis
  c('b-rev2x', { reverseX: 2 }),
  c('b-hold120', { holdWallSecs: 120 }),
  c('b-hold60', { holdWallSecs: 60 }),
  c('b-persist2', { persist: 2 }),
  c('b-rev1.5-hold60', { reverseX: 1.5, holdWallSecs: 60 }),
  // (c) smoothing
  c('c-med3', { smoothing: { kind: 'median', n: 3 } }),
  c('c-med5', { smoothing: { kind: 'median', n: 5 } }),
  c('c-ema3', { smoothing: { kind: 'ema', n: 3 } }),
  c('c-ema6', { smoothing: { kind: 'ema', n: 6 } }),
  c('c-med5-early', { smoothing: { kind: 'median', n: 5 }, smoothEarlyOnly: true }),
  // (d) sizing and the caps
  c('d-swaps60', {}, { maxSwapsPerGame: 60 }),
  c('d-swaps80', {}, { maxSwapsPerGame: 80 }),
  c('d-follow0.6', { follow: 0.6 }),
  c('d-perswap50', {}, { maxPerSwap: 50_000_000n }),
  // (e) band by phase, floor, clock guard
  c('e-band6-4', { bandEarly: 0.06, bandLate: 0.04 }),
  c('e-band8-4', { bandEarly: 0.08, bandLate: 0.04 }),
  c('e-band6-3', { bandEarly: 0.06, bandLate: 0.03 }),
  c('e-floor3', { floor: 0.03 }),
  c('e-floor5', { floor: 0.05 }),
  c('e-regress', { regressionSecs: 30 }),
  // Round 2: pacing (reserve 40%, linear Q4) combined
  ...combos(),
  ...grid(),
  ...power(),
  ...ablation(),
]

/**
 * A recorded game as a 6x Practice replay would run it: every time after tip-off divided by
 * `speed`, the reads thinned to one per `feedSecs` (the Practice feed), the market seeded with
 * 300 and opened 10 min before tip-off with end_ts S + 30 min, and no fan trades.
 */
export function asPractice(f: SimFixture, speed = 6, feedSecs = 5): SimFixture {
  const at = (ts: number) => f.tipoff + Math.round((ts - f.tipoff) / speed)
  const snapshots: SimSnapshot[] = []
  for (const s of f.snapshots) {
    const ts = at(s[0])
    const last = snapshots.at(-1)
    if (last && ts - last[0] < feedSecs) {
      snapshots[snapshots.length - 1] = [last[0], s[1], s[2], s[3]]
      continue
    }
    snapshots.push([ts, s[1], s[2], s[3]])
  }
  return {
    ...f,
    finalTs: f.finalTs === null ? null : at(f.finalTs),
    market: {
      ...f.market,
      startTs: f.tipoff - 600,
      endTs: f.tipoff + Math.ceil(10_800 / speed),
      seedUsdc: 300,
    },
    snapshots,
    prices: [[f.tipoff - 600, f.market.initialPriceBps / 10_000]],
    fanTrades: [],
  }
}

/**
 * A synthetic game that goes to one overtime (the recorded games have none): the margin follows
 * a seeded random walk of baskets, bent so that regulation ends tied and the overtime ends with
 * the home team 3 up; the model is the normal win probability of the margin over the time left,
 * with the walk's own spread (25 points over 48 minutes: a basket early moves it about 4 points,
 * as the keeper's model moves on the recorded games). A read every 15 s while the clock runs 6 s, breaks
 * after each quarter, the market seeded with 1,000 and end_ts S + 3h.
 */
export function syntheticOvertime(seed: number, tipoff = 1_795_824_000): SimFixture {
  let state = seed >>> 0 || 1
  const rand = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
  const SPREAD = 25
  const step = 6
  const walk = (secs: number, end: number) => {
    const path: number[] = [0]
    let m = 0
    for (let e = step; e <= secs; e += step) {
      const r = rand()
      if (r < 0.2) m += [2, 3, -2, -3][Math.floor(rand() * 4)] as number
      path.push(m)
    }
    const last = path.at(-1) as number
    // Bent to finish at `end`: a bridge, still a walk of baskets in between.
    return path.map((x, i) => x - ((last - end) * i) / (path.length - 1))
  }
  const reg = walk(REG_SECS_SYN, 0)
  const ot = walk(OT_SECS_SYN, 3)
  const model = (margin: number, left: number) =>
    cdf(margin / (SPREAD * Math.sqrt(Math.max(left, 1) / REG_SECS_SYN)))
  const snapshots: SimSnapshot[] = []
  let ts = tipoff
  for (let period = 1; period <= 5; period++) {
    const length = period <= 4 ? 720 : 300
    const start = period <= 4 ? (period - 1) * 720 : 0
    for (let clock = length; clock >= 0; clock -= step) {
      const e = start + (length - clock)
      const margin = period <= 4 ? (reg[e / step] as number) : (ot[e / step] as number)
      const left = period <= 4 ? REG_SECS_SYN - e : length - (length - clock)
      snapshots.push([ts, period, clock, clock === 0 && period >= 5 ? 1 : model(margin, left)])
      ts += 15
    }
    ts += period === 2 ? 900 : 130
  }
  const finalTs = ts
  snapshots.push([finalTs, 5, null, 1])
  const open = snapshots[0]?.[3] ?? 0.5
  return {
    schema: 'horagon.agent-sim.v1',
    gameId: `nba-synthetic-ot-${seed}`,
    gameDate: '2026-12-01',
    home: 'HOM',
    away: 'AWY',
    tipoff,
    finalTs,
    market: {
      pubkey: `synthetic-${seed}`,
      startTs: tipoff - 3_600,
      endTs: tipoff + 10_800,
      initialPriceBps: Math.round(open * 10_000),
      seedUsdc: 1_000,
    },
    snapshots,
    prices: [[tipoff - 3_600, Math.round(open * 10_000) / 10_000]],
    fanTrades: [],
    activity: {
      agentSwaps: 0,
      agentVolumeUsdc: 0,
      fanSwaps: 0,
      fanVolumeUsdc: 0,
      lastAgentTradeTs: null,
      lastFanTradeTs: null,
    },
    fetchedAt: finalTs + 60,
  }
}
const REG_SECS_SYN = 2_880
const OT_SECS_SYN = 300

/** Round 4: the power pace (held back in proportion to (time left)^gamma). */
function power(): Candidate[] {
  const out: Candidate[] = []
  for (const gamma of [0.3, 0.4, 0.5, 0.6, 0.75, 1])
    for (const head of [0.05, 0.1, 0.2])
      for (const n of [0, 8])
        for (const swaps of [40, 60])
          for (const minPaced of [0, 10])
            out.push(
              c(
                `w-g${gamma}-h${head}-ema${n}-s${swaps}-m${minPaced}`,
                {
                  schedule: { kind: 'power', head, gamma },
                  smoothing: n === 0 ? { kind: 'none' } : { kind: 'ema', n },
                  smoothEarlyOnly: true,
                  holdWallSecs: 120,
                  minPacedUsdc: minPaced,
                  regressionSecs: 30,
                },
                { maxSwapsPerGame: swaps },
              ),
            )
  return out
}

function ablation(): Candidate[] {
  const x = (name: string, cfg: Partial<PaceConfig>, params: Partial<AgentParams> = {}) =>
    c(`x-${name}`, { ...CHOSEN, ...cfg }, { ...CHOSEN_PARAMS, ...params })
  return [
    x('chosen', {}),
    x('no-pace', { schedule: null }),
    x('no-ema', { smoothing: { kind: 'none' } }),
    x('ema-against-model', { withModel: false }),
    x('ema-all', { smoothEarlyOnly: false }),
    x('ema4', { smoothing: { kind: 'ema', n: 4 } }),
    x('ema6', { smoothing: { kind: 'ema', n: 6 } }),
    x('ema12', { smoothing: { kind: 'ema', n: 12 } }),
    x('ema16', { smoothing: { kind: 'ema', n: 16 } }),
    x('med5', { smoothing: { kind: 'median', n: 5 } }),
    x('no-hold', { holdWallSecs: 0 }),
    x('hold90', { holdWallSecs: 90 }),
    x('hold150', { holdWallSecs: 150 }),
    x('hold-break3', { holdBreakX: 3 }),
    x('rev2x-not-hold', { holdWallSecs: 0, reverseX: 2 }),
    x('persist2-not-hold', { holdWallSecs: 0, persist: 2 }),
    x('hold-game60', { holdWallSecs: 0, holdGameSecs: 60 }),
    x('s40', {}, { maxSwapsPerGame: 40 }),
    x('s80', {}, { maxSwapsPerGame: 80 }),
    x('swaps-unpaced', { paceSwaps: false }),
    x('no-regress', { regressionSecs: null }),
    x('band6-early', { bandEarly: 0.06 }),
    x('band3-late', { bandLate: 0.03 }),
    x('floor3', { floor: 0.03 }),
    x('follow0.6', { follow: 0.6 }),
    x('per-swap50', {}, { maxPerSwap: 50_000_000n }),
    x('per-swap150', {}, { maxPerSwap: 150_000_000n }),
    x('game1500', {}, { maxPerGame: 1_500_000_000n }),
    x('game2500', {}, { maxPerGame: 2_500_000_000n }),
    x('game3000', {}, { maxPerGame: 3_000_000_000n }),
    x('game3000-s80', {}, { maxPerGame: 3_000_000_000n, maxSwapsPerGame: 80 }),
    x('gamma0.75', { schedule: { kind: 'power', head: 0.1, gamma: 0.75 } }),
    x('gamma0.4', { schedule: { kind: 'power', head: 0.1, gamma: 0.4 } }),
    x('no-mclock', { schedule: { kind: 'power', head: 0.1, gamma: 0.5 } }),
    x('hold20', { holdWallSecs: 20 }),
    x('hold20-noema', { holdWallSecs: 20, smoothing: { kind: 'none' } }),
    x('ema-reads8-chosen', { smoothing: { kind: 'emaReads', n: 8 } }),
    x('otx10', { smoothing: { kind: 'emaReads', n: 8 }, otExtra: 0.1 }),
    x('otx20', { smoothing: { kind: 'emaReads', n: 8 }, otExtra: 0.2 }),
    x('ot5', {
      smoothing: { kind: 'emaReads', n: 8 },
      schedule: { kind: 'power', head: 0.1, gamma: 0.5, marketClock: true, otShare: 0.05 },
    }),
    x('ot10', {
      smoothing: { kind: 'emaReads', n: 8 },
      schedule: { kind: 'power', head: 0.1, gamma: 0.5, marketClock: true, otShare: 0.1 },
    }),
    x('ot15', {
      smoothing: { kind: 'emaReads', n: 8 },
      schedule: { kind: 'power', head: 0.1, gamma: 0.5, marketClock: true, otShare: 0.15 },
    }),
    x('emad3', { smoothing: { kind: 'emaReads', n: 3 } }),
    x('emad4', { smoothing: { kind: 'emaReads', n: 4 } }),
    x('emad6', { smoothing: { kind: 'emaReads', n: 6 } }),
    x('emad8', { smoothing: { kind: 'emaReads', n: 8 } }),
    x('emar4', { smoothing: { kind: 'emaRounds', n: 4 } }),
    x('emar6', { smoothing: { kind: 'emaRounds', n: 6 } }),
    x('emar8', { smoothing: { kind: 'emaRounds', n: 8 } }),
    x('emar12', { smoothing: { kind: 'emaRounds', n: 12 } }),
    x('emag20', { smoothing: { kind: 'emaGame', tauSecs: 20 } }),
    x('emag40', { smoothing: { kind: 'emaGame', tauSecs: 40 } }),
    x('emag60', { smoothing: { kind: 'emaGame', tauSecs: 60 } }),
    x('emag90', { smoothing: { kind: 'emaGame', tauSecs: 90 } }),
    x('emag60-hold20', { smoothing: { kind: 'emaGame', tauSecs: 60 }, holdWallSecs: 20 }),
    x('emag40-hold20', { smoothing: { kind: 'emaGame', tauSecs: 40 }, holdWallSecs: 20 }),
    x('hold20-ema2', { holdWallSecs: 20, smoothing: { kind: 'ema', n: 2 } }),
  ]
}

/** Round 3: a coarse grid over the combined policy. */
function grid(): Candidate[] {
  const out: Candidate[] = []
  for (const reserve of [0.3, 0.4, 0.5])
    for (const ot of [0, 0.05, 0.1])
      for (const n of [0, 4, 8])
        for (const early of [true, false])
          for (const brk of [null, 3])
            for (const swaps of [40, 60])
              for (const bandEarly of [0.04, 0.06]) {
                if (n === 0 && !early) continue
                out.push(
                  c(
                    `g-r${reserve * 100}-ot${ot * 100}-ema${n}${early ? 'e' : 'a'}-b${brk ?? 0}-s${swaps}-be${bandEarly * 100}`,
                    {
                      schedule: sched(reserve, 'linear', 0.1, 0, ot),
                      smoothing: n === 0 ? { kind: 'none' } : { kind: 'ema', n },
                      smoothEarlyOnly: early,
                      holdWallSecs: 120,
                      holdBreakX: brk,
                      minPacedUsdc: 10,
                      bandEarly,
                      regressionSecs: 30,
                    },
                    { maxSwapsPerGame: swaps },
                  ),
                )
              }
  return out
}

function combos(): Candidate[] {
  const P: Partial<PaceConfig> = { schedule: sched(0.4, 'linear') }
  const S60 = { maxSwapsPerGame: 60 }
  const S80 = { maxSwapsPerGame: 80 }
  const H = { holdWallSecs: 120 }
  const HB = { holdWallSecs: 120, holdBreakX: 3 }
  const E6 = { smoothing: { kind: 'ema', n: 6 } as const }
  const M5 = { smoothing: { kind: 'median', n: 5 } as const }
  return [
    c('p', P),
    c('p-r30', { schedule: sched(0.3, 'linear') }),
    c('p-r50', { schedule: sched(0.5, 'linear') }),
    c('p-head05', { schedule: sched(0.4, 'linear', 0.05) }),
    c('p-head20', { schedule: sched(0.4, 'linear', 0.2) }),
    c('p-ot0', { schedule: sched(0.4, 'linear', 0.1, 0, 0) }),
    c('p-s60', P, S60),
    c('p-s80', P, S80),
    c('p-min10', { ...P, minPacedUsdc: 10 }),
    c('p-min25', { ...P, minPacedUsdc: 25 }),
    c('p-ema6', { ...P, ...E6 }),
    c('p-med5', { ...P, ...M5 }),
    c('p-hold', { ...P, ...H }),
    c('p-holdb3', { ...P, ...HB }),
    c('p-rev2x', { ...P, reverseX: 2 }),
    c('p-band6', { ...P, bandEarly: 0.06 }),
    c('p-band8', { ...P, bandEarly: 0.08 }),
    c('p-ema6-holdb3-s60', { ...P, ...E6, ...HB }, S60),
    c('p-med5-holdb3-s60', { ...P, ...M5, ...HB }, S60),
    c('p-band6-holdb3-s60', { ...P, bandEarly: 0.06, ...HB }, S60),
    c('p-ema6e-hold-s60', { ...P, ...E6, smoothEarlyOnly: true, ...H }, S60),
    c('p-ema6-hold-s60', { ...P, ...E6, ...H }, S60),
    c('p-ema6-hold-s80', { ...P, ...E6, ...H }, S80),
  ]
}

function main(argv: string[]) {
  const { values } = parseArgs({
    args: stripArgSeparator(argv),
    options: {
      only: { type: 'string' },
      games: { type: 'boolean', default: false },
      csv: { type: 'boolean', default: false },
      phase: { type: 'string', default: '0' },
      fans: { type: 'string', default: 'replay' },
      recorded: { type: 'boolean', default: false },
      practice: { type: 'boolean', default: false },
      overtime: { type: 'boolean', default: false },
    },
  })
  const only = values.only?.split(',')
  // A name, or a prefix ending in *.
  const picked = (name: string) =>
    only?.some((o) => name === o || (o.endsWith('*') && name.startsWith(o.slice(0, -1)))) ?? true
  const list = CANDIDATES.filter((c) => picked(c.name))
  if (values.overtime) {
    const games = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => syntheticOvertime(seed))
    console.log(
      '| Candidate | OT gap mean / max | OT swaps / mUSDC | Left at OT start: swaps / mUSDC (min) | Q4 gap | Last 5 + OT gap | Flips |',
    )
    console.log('|---|---|---|---|---|---|---|')
    for (const c of list) {
      const rows = games.map((f) => paceGame(f, c))
      const params = { ...defaultAgentParams(), ...candidateParams(c) }
      const ot = rows.map((g) => g.m.quarters.OT)
      const left = rows.map((g) => {
        const start = g.f.snapshots.find(([, p]) => p >= 5)?.[0] ?? 0
        const before = g.run.trades.filter((t) => t.who === 'agent' && t.ts < start)
        return {
          swaps: params.maxSwapsPerGame - before.length,
          usdc:
            Number(params.maxPerGame) / 1e6 -
            before.reduce((x, t) => x + Number(t.amountIn ?? 0n), 0) / 1e6,
        }
      })
      const secs = ot.reduce((x, w) => x + w.secs, 0)
      const mean = ot.reduce((x, w) => x + (w.meanGap ?? 0) * w.secs, 0) / secs
      const s2 = summarize(rows)
      console.log(
        `| ${c.name} | ${pt(mean)} / ${pt(Math.max(...ot.map((w) => w.maxGap ?? 0)))} | ${ot.reduce((x, w) => x + w.swaps, 0)} / ${Math.round(ot.reduce((x, w) => x + (w.spendUsdc ?? 0), 0))} | ${Math.min(...left.map((l) => l.swaps))} / ${Math.round(Math.min(...left.map((l) => l.usdc)))} | ${pt(s2.quarters[3])} | ${pt(s2.clutchMean)} | ${s2.flips} |`,
      )
    }
    return
  }
  const fixtures = values.practice
    ? loadFixtures().map((f) => asPractice(f))
    : values.recorded
      ? loadFixtures()
      : loadFixtures().map((f) => withMarketTerms(f, TODAY_TERMS))
  const rows = runCandidates(list, fixtures, {
    phaseSecs: Number(values.phase),
    fans: values.fans === 'ignore' ? 'ignore' : 'replay',
  })
  if (values.csv) {
    for (const r of rows) {
      const cells = (x: PaceSummary) =>
        [
          x.weighted,
          ...x.quarters,
          x.clutchMean,
          x.clutchMax,
          x.flips,
          x.q4Flips,
          x.swaps,
          x.spend,
          x.clutchSwaps,
          x.closeMinSwaps,
          x.closeMinBudget,
          x.extremes,
        ].map((v) => (typeof v === 'number' ? +v.toFixed(4) : v))
      const mia = r.games.find((g) => g.f.gameId === 'nba-401909326')
      console.log(
        [
          r.c.name,
          ...cells(r.tune),
          ...cells(r.holdout),
          mia ? +(mia.m.quarters.Q4.meanGap ?? 0).toFixed(4) : '',
          mia ? +(mia.m.clutch.meanGap ?? 0).toFixed(4) : '',
        ].join(','),
      )
    }
    return
  }
  console.log(HEADER)
  for (const r of rows) {
    console.log(`| ${r.c.name} | tune | ${summaryCells(r.tune).join(' | ')} |`)
    console.log(`| ${r.c.name} | holdout | ${summaryCells(r.holdout).join(' | ')} |`)
  }
  if (values.games) {
    for (const r of rows) {
      console.log(`\n${r.c.name}`)
      for (const g of r.games) {
        const q = g.m.quarters
        console.log(
          `${g.f.gameDate.slice(5)} ${g.f.away}@${g.f.home} swaps ${g.m.swaps} spend ${Math.round(g.m.spendUsdc ?? 0)} gap ${[q.Q1, q.Q2, q.Q3, q.Q4].map((w) => pt(w.meanGap ?? 0)).join('/')} last5 ${pt(g.m.clutch.meanGap ?? 0)}/${pt(g.m.clutch.maxGap ?? 0)} flips ${g.m.flips} end ${pt(g.m.endPrice)} clutch ${g.atClutch ? `${g.atClutch.swapsLeft}/${Math.round(g.atClutch.budgetLeft)}` : '-'}`,
        )
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
