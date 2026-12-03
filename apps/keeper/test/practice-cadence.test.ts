// K1: the Practice cadence over whole days. The simulator steps the Practice round's own
// decisions (dueSlot, practiceSkip, nextFreeSlot) every 5 s, each run's market living as the
// recorded replays make it live: open from its create, halted at the Final, proposed at end_ts,
// finalized after the dispute window. It covers a UTC day with no NBA game and the UTC days of
// ET 11-28 and ET 11-29 (their real scheduled tip-offs, test/fixtures/nba-tipoffs-2026-11-28-29.json,
// plus ET 11-27's late games from tests/fixtures/nights). It prints the longest stretch with no
// open market and the minutes with no market of either league open or opening within 10 min,
// proves no two markets are open at once, at most two runs settle at once, and no run starts
// inside an NBA window or its 66 min lead, and prints the worst-case seed and SOL budget.
import { readFile } from 'node:fs/promises'
import type { GameWithMarkets } from '@horagon/db'
import {
  CREATE_MARKET_COMPUTE_UNITS,
  DEFAULT_DISPUTE_WINDOW_SECS,
  HEAVY_IX_COMPUTE_UNITS,
  LIGHT_IX_COMPUTE_UNITS,
} from '@horagon/sdk'
import { clockToSecs, type ReplayGame } from '@horagon/sdk/replay'
import { beforeAll, describe, expect, it } from 'vitest'
import { defaultAgentParams } from '../src/agent/config'
import { FAUCET_CLAIM_MUSDC } from '../src/faucet'
import { loadReplayDir } from '../src/feeds/replay'
import { HOURLY_SECS } from '../src/loop'
import { DEFAULT_SEEDS, HORN_HOLD_SECS } from '../src/planner'
import { DEFAULT_PRACTICE_SOL_FLOOR } from '../src/practice/config'
import {
  nbaBlocks,
  nbaWindow,
  nextFreeSlot,
  practiceSkip,
  type SkipInput,
  startsOf,
} from '../src/practice/round'
import {
  PRACTICE_FIXTURES_DIR,
  PRACTICE_LEAD_SECS,
  PRACTICE_SEED,
  PRACTICE_SPEED,
  PRACTICE_TIMINGS,
} from '../src/practice/runs'
import {
  dueSlot,
  PRACTICE_NBA_CLEAR_SECS,
  PRACTICE_SPACING_SECS,
  slotOf,
} from '../src/practice/slots'
import { LAMPORTS_PER_MARKET } from '../src/treasury'

/** The Practice process rounds every 5 s; a send and its confirmation take up to 5 s more. */
const ROUND = 5
const CONFIRM = 5
/** The first round of the simulation, 4 s into the minute: a run starts a little after its slot. */
const PHASE = 4
const DAY = 86_400
/** The target: a market of either league open, or opening within 10 min. */
const TARGET = 10 * 60
const at = (iso: string) => Date.parse(iso) / 1000
const hm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16)
const min = (s: number) => (s / 60).toFixed(1)

interface Recording {
  name: string
  /** Wall seconds from the replayed tip-off to the halt: the horn held, or the Final settled. */
  haltSecs: number
}

interface Run {
  start: number
  tip: number
  recording: Recording
  /** The market opens (the create lands), halts, is proposed (at end_ts) and is finalized. */
  open: number
  halt: number
  proposed: number
  settled: number
}

/** When the Practice keeper halts a replayed recording, from its tip-off, in wall seconds. */
function haltSecsOf(f: ReplayGame): number {
  const tip = Date.parse(f.tipoffUtc)
  const frames = f.frames.filter((x) => x.source === 'espn')
  const wall = (iso: string) => (Date.parse(iso) - tip) / 1000 / PRACTICE_SPEED
  const final = frames.find((x) => x.status === 'final')
  if (!final) throw new Error(`${f.away}@${f.home}: no Final`)
  const horn = frames.find(
    (x) =>
      x.status === 'live' &&
      x.period >= 4 &&
      clockToSecs(x.clock) === 0 &&
      x.homeScore !== x.awayScore,
  )
  const byFinal = wall(final.t) + PRACTICE_TIMINGS.finalStableSecs
  return horn ? Math.min(byFinal, wall(horn.t) + HORN_HOLD_SECS) : byFinal
}

function runAt(start: number, recording: Recording, lateSecs = 0): Run {
  const tip = start + PRACTICE_LEAD_SECS
  const proposed = tip + PRACTICE_TIMINGS.endOffsetSecs + ROUND + CONFIRM
  return {
    start,
    tip,
    recording,
    open: start + ROUND + CONFIRM,
    halt: tip + recording.haltSecs + ROUND + CONFIRM,
    proposed,
    settled: proposed + DEFAULT_DISPUTE_WINDOW_SECS + ROUND + CONFIRM + lateSecs,
  }
}

/** The games row of a run at `t`, as the round reads it. */
function rowAt(r: Run, t: number): GameWithMarkets {
  const status =
    t < r.halt ? 'open' : t < r.proposed ? 'halted' : t < r.settled ? 'proposed' : 'finalized'
  return {
    id: `practice-${r.start}`,
    league: 'PRACTICE',
    scheduledTipoff: new Date(r.tip * 1000),
    status: t < r.tip ? 'scheduled' : t < r.halt ? 'live' : 'final',
    markets: t < r.open ? [] : [{ kind: 0, status }],
  } as unknown as GameWithMarkets
}

function nbaGame(id: string, tipoff: string): GameWithMarkets {
  return {
    id: `nba-${id}`,
    league: 'NBA',
    scheduledTipoff: new Date(tipoff),
    status: 'scheduled',
    feedUpdatedAt: null,
    markets: [],
  } as unknown as GameWithMarkets
}

const FUNDS_OK: Omit<SkipInput, 'start' | 'now' | 'nba' | 'practice'> = {
  flagOn: true,
  attestorLamports: 10n ** 12n,
  solFloorLamports: 0n,
  authorityLamports: 10n ** 12n,
  authorityReserveLamports: 0n,
  seedFunds: 10n ** 15n,
  nbaSeeds: [],
}

interface Sim {
  runs: Run[]
  /** Every promise the round made (`nextFreeSlot`), once a minute: [now, slot]. */
  promises: Array<[number, number | null]>
}

/** The round's decisions every 5 s over [from, to); `late` delays one run's settle. */
function simulate(
  from: number,
  to: number,
  nba: readonly GameWithMarkets[],
  recordings: readonly Recording[],
  late: { run: number; secs: number } | null = null,
): Sim {
  const runs: Run[] = []
  const promises: Sim['promises'] = []
  let tried: number | null = null
  for (let t = from + PHASE; t < to; t += ROUND) {
    const practice = runs.slice(-3).map((r) => rowAt(r, t))
    const slot = dueSlot(t, startsOf(practice))
    if (slot !== null && slot !== tried) {
      tried = slot
      if (practiceSkip({ ...FUNDS_OK, start: slot, now: t, nba, practice }) === null) {
        const n = runs.length
        const recording = recordings[n % recordings.length]
        if (!recording) throw new Error('no recordings')
        runs.push(runAt(t, recording, late?.run === n ? late.secs : 0))
      }
    }
    if ((t - PHASE) % 60 === 0) {
      const rows = runs.slice(-3).map((r) => rowAt(r, t))
      promises.push([t, nextFreeSlot({ now: t, nba, practice: rows })])
    }
  }
  return { runs, promises }
}

interface Gap {
  from: number
  to: number
  /** The halted run before it, or null at the start of the simulation. */
  after: Run | null
  /** An NBA block held a slot inside it. */
  nba: boolean
}

/** The stretches with no open market, from each halt (or `from`) to the next open. */
function gapsOf(sim: Sim, from: number, to: number, nba: readonly GameWithMarkets[]): Gap[] {
  const gaps: Gap[] = []
  let prev: Run | null = null
  let edge = from
  for (const r of sim.runs) {
    if (r.open > edge && edge < to) gaps.push({ from: edge, to: r.open, after: prev, nba: false })
    edge = r.halt
    prev = r
  }
  for (const g of gaps) {
    for (let m = slotOf(g.from); m < g.to; m += 60) if (nbaBlocks(nba, m)) g.nba = true
  }
  return gaps
}

interface Idle {
  /** Minutes of [from, to) with no market of either league open or opening within 10 min. */
  minutes: number
  /** The longest run of such minutes. */
  longest: number
  /** When that longest stretch began. */
  at: number
  /** The longest stretch with no NBA market and no Practice market open at all, in minutes. */
  bare: number
}

/** What a visitor finds, minute by minute: an NBA window opening counts as a market opening. */
function idleOf(sim: Sim, from: number, to: number, nba: readonly GameWithMarkets[]): Idle {
  const windows = nba.map(nbaWindow).filter((w): w is [number, number] => w !== null)
  const idle: Idle = { minutes: 0, longest: 0, at: from, bare: 0 }
  let run = 0
  let bare = 0
  for (let t = from; t < to; t += 60) {
    const nbaOpen = windows.some(([a, b]) => a <= t && t < b)
    const nbaSoon = windows.some(([a]) => a > t && a - t <= TARGET)
    const open = sim.runs.some((r) => r.open <= t && t < r.halt)
    const next = sim.runs.find((r) => r.open > t)
    if (!nbaOpen && !nbaSoon && !open && (next === undefined || next.open - t > TARGET)) {
      idle.minutes++
      run++
      if (run > idle.longest) {
        idle.longest = run
        idle.at = t - (run - 1) * 60
      }
    } else run = 0
    bare = !nbaOpen && !open ? bare + 1 : 0
    idle.bare = Math.max(idle.bare, bare)
  }
  return idle
}

/**
 * Every run is spaced from the one before, opens after its market halted, starts after the one
 * before that is finalized, and is clear of every NBA window and its 66 min lead.
 */
function checkRuns(sim: Sim, nba: readonly GameWithMarkets[]) {
  const windows = nba.map(nbaWindow).filter((w): w is [number, number] => w !== null)
  sim.runs.forEach((r, k) => {
    const prev = sim.runs[k - 1]
    if (prev) {
      // Never two markets open at once: the next market opens after the last one halted.
      expect(r.start, `run ${k}`).toBeGreaterThanOrEqual(prev.halt)
      expect(slotOf(r.start) - slotOf(prev.start)).toBeGreaterThanOrEqual(PRACTICE_SPACING_SECS)
    }
    const before = sim.runs[k - 2]
    // At most two runs settle at once: the one two back is finalized first.
    if (before) expect(r.start, `run ${k}`).toBeGreaterThanOrEqual(before.settled)
    for (const [open, close] of windows) {
      // No slot inside an NBA window or the 66 min before it opens...
      const slot = slotOf(r.start)
      const inLead = slot > open - PRACTICE_NBA_CLEAR_SECS && slot < close
      expect(inLead, `run ${k} at ${hm(r.start)} vs window ${hm(open)}`).toBe(false)
      // ...so no Practice market lives inside an NBA window, through its finalize.
      expect(r.settled <= open || r.start >= close, `run ${k}`).toBe(true)
    }
  })
}

/** Each promise is the slot the next run actually starts in. */
function checkPromises(sim: Sim) {
  let kept = 0
  for (const [t, p] of sim.promises) {
    const next = sim.runs.find((r) => slotOf(r.start) > slotOf(t))
    if (p === null || next === undefined) continue
    expect(slotOf(next.start), `promise at ${hm(t)}`).toBe(p)
    kept++
  }
  return kept
}

let recordings: Recording[]
let nights: Record<string, Array<{ id: string; tipoff: string }>>
let et1127: GameWithMarkets[]
beforeAll(async () => {
  const fixtures = await loadReplayDir(PRACTICE_FIXTURES_DIR)
  recordings = fixtures.map((f) => ({
    name: `${f.away}@${f.home}`,
    haltSecs: haltSecsOf(f),
  }))
  const tipoffs = JSON.parse(
    await readFile(new URL('./fixtures/nba-tipoffs-2026-11-28-29.json', import.meta.url), 'utf8'),
  )
  nights = tipoffs.nights
  const before = JSON.parse(
    await readFile(
      new URL('../../../tests/fixtures/nights/2026-11-27.json', import.meta.url),
      'utf8',
    ),
  ) as { games: Array<{ id: string; scheduledTipoff: string }> }
  et1127 = before.games.map((g) => nbaGame(g.id.replace(/^nba-/, ''), g.scheduledTipoff))
})

/** The longest stretch a run can leave with no open market: halt to the next run's open. */
const worstGapOf = (r: Recording) => PRACTICE_SPACING_SECS - PRACTICE_LEAD_SECS - r.haltSecs

describe('the Practice cadence (K1)', () => {
  it('measures the recordings: 22.9 to 29.3 min of play, halting 23.1 to 29.5 min after tip-off at 6x, inside end_ts', () => {
    const rows = recordings.map((r) => ({
      recording: r.name,
      'halt after tip-off (min)': min(r.haltSecs),
      'no market open after it (min)': min(worstGapOf(r)),
    }))
    console.table(rows)
    const halts = recordings.map((r) => r.haltSecs)
    expect(recordings).toHaveLength(12)
    expect(Math.min(...halts) / 60).toBeGreaterThan(22.9)
    expect(Math.max(...halts) / 60).toBeLessThan(29.6)
    // Every replay halts before end_ts, so end_ts (and the propose after it) sets the footprint.
    expect(Math.max(...halts)).toBeLessThan(PRACTICE_TIMINGS.endOffsetSecs)
    // Every market halts inside the spacing, so the next one never opens beside it, and the
    // shortest still leaves under 10 min before the next one opens.
    expect(PRACTICE_LEAD_SECS + Math.max(...halts) + ROUND + CONFIRM).toBeLessThan(
      PRACTICE_SPACING_SECS,
    )
    expect(Math.max(...recordings.map(worstGapOf))).toBeLessThan(TARGET)
  })

  it('keeps a market open or opening within 10 min over a whole UTC day with no NBA game', () => {
    const from = at('2026-12-09T00:00:00Z')
    const sim = simulate(from, from + DAY + 7_200, [], recordings)
    const day = sim.runs.filter((r) => r.start < from + DAY)
    checkRuns(sim, [])
    const kept = checkPromises(sim)
    const gaps = gapsOf(sim, from, from + DAY, [])
    const longest = gaps.reduce((a, g) => (g.to - g.from > a.to - a.from ? g : a))
    const idle = idleOf(sim, from, from + DAY, [])
    console.log(
      [
        `no-NBA UTC day 12-09: ${day.length} runs, ${hm(day[0]?.start ?? 0)} to ${hm(day.at(-1)?.start ?? 0)}, every ${min(PRACTICE_SPACING_SECS)} min`,
        `longest stretch with no open market: ${min(longest.to - longest.from)} min (after ${longest.after?.recording.name}, ${hm(longest.from)}-${hm(longest.to)})`,
        `minutes with no market open or opening within 10 min: ${idle.minutes} of 1440`,
        `promises checked against the next start: ${kept}`,
      ].join('\n'),
    )
    // From 00:00 to 23:48: one spacing apart, all day.
    expect(day).toHaveLength(35)
    expect(day.map((r) => slotOf(r.start) - from)).toEqual(
      day.map((_, k) => k * PRACTICE_SPACING_SECS),
    )
    // The stretch after a halt is the spacing less the lead and that recording's play.
    const bound = Math.max(...recordings.map(worstGapOf))
    expect(longest.to - longest.from).toBeLessThanOrEqual(bound + 1)
    expect(bound / 60).toBeLessThan(9.2)
    // Before (one footprint apart): 281 such minutes a day, up to 13 in a row.
    expect(idle.minutes).toBe(0)
    expect(kept).toBeGreaterThan(1_400)
  })

  it('opens the next market beside a run that only settles, never beside one that trades', () => {
    const from = at('2026-12-09T00:00:00Z')
    const sim = simulate(from, from + 3 * 3_600, [], recordings)
    const [first, second] = sim.runs
    if (!first || !second) throw new Error('two runs expected')
    // The second market opens while the first waits out end_ts and its dispute window.
    expect(second.start).toBeGreaterThan(first.halt)
    expect(second.start).toBeLessThan(first.settled)
    // An open market holds the slot: the guard says why, and the next minute tries again.
    const practice = [rowAt(first, first.halt - 1)]
    const slot = slotOf(first.start) + PRACTICE_SPACING_SECS
    expect(practiceSkip({ ...FUNDS_OK, start: slot, now: slot, nba: [], practice })).toBe(
      'run-unsettled',
    )
  })

  it('holds the third run while the first is not finalized, then starts it the minute it is', () => {
    const from = at('2026-12-09T00:00:00Z')
    // The first run's finalize lands 30 min late: past the third run's slot (84 min).
    const sim = simulate(from, from + 4 * 3_600, [], recordings, { run: 0, secs: 1_800 })
    checkRuns(sim, [])
    const [first, second, third] = sim.runs
    if (!first || !second || !third) throw new Error('three runs expected')
    expect(slotOf(second.start) - slotOf(first.start)).toBe(PRACTICE_SPACING_SECS)
    expect(slotOf(third.start) - slotOf(second.start)).toBeGreaterThan(PRACTICE_SPACING_SECS)
    expect(third.start - first.settled).toBeLessThan(60 + ROUND)
  })

  it('starts the next run a minute at a time when its market halts late, never beside it', () => {
    const from = at('2026-12-09T00:00:00Z')
    const sim = simulate(from, from + 3 * 3_600, [], recordings)
    const [first] = sim.runs
    if (!first) throw new Error('a run expected')
    // A market still open 3 min past the next slot: that slot and the next two are skipped.
    const slot = slotOf(first.start) + PRACTICE_SPACING_SECS
    const late = { ...first, halt: slot + 150 }
    for (const t of [slot, slot + 60, slot + 120]) {
      const practice = [rowAt(late, t + PHASE)]
      expect(practiceSkip({ ...FUNDS_OK, start: t, now: t + PHASE, nba: [], practice })).toBe(
        'run-unsettled',
      )
      // The promise moves a minute at a time, as with a late finalize.
      expect(nextFreeSlot({ now: t + PHASE, nba: [], practice })).toBe(t + 60)
    }
    const after = [rowAt(late, slot + 180 + PHASE)]
    expect(
      practiceSkip({ ...FUNDS_OK, start: slot + 180, now: slot + 180, nba: [], practice: after }),
    ).toBeNull()
  })

  it('skips the NBA windows of ET 11-28 and ET 11-29 and fills the rest of the UTC days', () => {
    const nba = [
      ...et1127,
      ...Object.values(nights).flatMap((games) => games.map((g) => nbaGame(g.id, g.tipoff))),
    ]
    const from = at('2026-11-28T00:00:00Z')
    const to = at('2026-11-30T12:00:00Z')
    const sim = simulate(from, to, nba, recordings)
    checkRuns(sim, nba)
    const kept = checkPromises(sim)
    const gaps = gapsOf(sim, from, to, nba)
    const outside = gaps.filter((g) => !g.nba)
    const longest = outside.reduce((a, g) => (g.to - g.from > a.to - a.from ? g : a))
    const lines = [`UTC 11-28 00:00 to 11-30 12:00, NBA windows of ET 11-27, 11-28, 11-29:`]
    for (const g of gaps.filter((x) => x.nba))
      lines.push(
        `  NBA-held, no Practice market: ${hm(g.from)}Z to ${hm(g.to)}Z (${min(g.to - g.from)} min)`,
      )
    for (const d of ['2026-11-28', '2026-11-29']) {
      const t0 = at(`${d}T00:00:00Z`)
      const runs = sim.runs.filter((r) => r.start >= t0 && r.start < t0 + DAY)
      lines.push(
        `  UTC ${d.slice(5)}: ${runs.length} runs, ${runs.map((r) => hm(r.start)).join(' ')}`,
      )
    }
    const idle = idleOf(sim, from, to, nba)
    lines.push(
      `  longest stretch with no open market outside NBA-held periods: ${min(longest.to - longest.from)} min`,
      `  minutes with no market of either league open or opening within 10 min: ${idle.minutes}, at most ${idle.longest} in a row (from ${hm(idle.at)}Z)`,
      `  longest stretch with no market of either league open: ${idle.bare} min`,
      `  promises checked against the next start: ${kept}`,
    )
    console.log(lines.join('\n'))
    expect(longest.to - longest.from).toBeLessThanOrEqual(
      Math.max(...recordings.map(worstGapOf)) + 1,
    )
    // Only the run-up to a night's first NBA create is left: the last run must be finalized
    // 10 min before it, so it starts by the create - 66 min, up to one spacing earlier, and its
    // market halts 33 to 40 min after its start. From the constants, at the worst: no market
    // open for the clearance and the spacing less the lead and the shortest play (about 74 min),
    // and 10 min less with nothing open or opening within 10 min (about 64 min), once a night:
    // two run-ups in these 2.5 days. Before (90 min lead, one footprint apart): 533 minutes with
    // no NBA market open and no Practice market open or opening within 10 min, up to 80 in a row.
    const shortest = Math.min(...recordings.map((r) => r.haltSecs))
    const bareBound =
      PRACTICE_NBA_CLEAR_SECS + PRACTICE_SPACING_SECS - PRACTICE_LEAD_SECS - shortest
    expect(bareBound / 60).toBeLessThan(75)
    expect(idle.bare * 60).toBeLessThanOrEqual(bareBound)
    expect(idle.longest * 60).toBeLessThanOrEqual(bareBound - TARGET)
    expect(idle.minutes * 60).toBeLessThanOrEqual(2 * (bareBound - TARGET))
    // Tonight-style: the first windows open at 21:00Z (11-28) and 19:30Z (11-29), so a run may
    // start up to 66 min before them and no later.
    for (const iso of ['2026-11-28T19:55:00Z', '2026-11-29T18:25:00Z']) {
      expect(practiceSkip({ ...FUNDS_OK, start: at(iso), now: at(iso), nba, practice: [] })).toBe(
        'nba-window',
      )
    }
    for (const iso of ['2026-11-28T19:54:00Z', '2026-11-29T18:24:00Z']) {
      expect(
        practiceSkip({ ...FUNDS_OK, start: at(iso), now: at(iso), nba, practice: [] }),
      ).toBeNull()
    }
    // Each night's last run starts by 66 min before the first window, and runs come back once
    // the night's last window closes (05:00Z the next morning).
    const last = (iso: string) =>
      slotOf(sim.runs.filter((r) => r.start < at(iso)).at(-1)?.start ?? 0)
    for (const iso of ['2026-11-28T21:00:00Z', '2026-11-29T19:30:00Z']) {
      const latest = at(iso) - PRACTICE_NBA_CLEAR_SECS
      expect(last(iso)).toBeLessThanOrEqual(latest)
      expect(last(iso)).toBeGreaterThan(latest - PRACTICE_SPACING_SECS)
    }
    const resume = sim.runs.find((r) => r.start > at('2026-11-30T00:00:00Z'))?.start ?? 0
    expect(slotOf(resume)).toBe(at('2026-11-30T05:00:00Z'))
  })

  it('closes the seed budget: the worst case per day and for 12-08..12-15 against the faucet', () => {
    const from = at('2026-12-09T00:00:00Z')
    const sim = simulate(from, from + DAY, [], recordings)
    const runsPerDay = BigInt(sim.runs.length)
    // An NBA day has fewer: ET 11-28's UTC day, its night's windows skipped.
    const nba = [
      ...et1127,
      ...Object.values(nights).flatMap((games) => games.map((g) => nbaGame(g.id, g.tipoff))),
    ]
    const nbaDayFrom = at('2026-11-29T00:00:00Z')
    const nbaDayRuns = BigInt(
      simulate(nbaDayFrom - 7_200, nbaDayFrom + DAY, nba, recordings).runs.filter(
        (r) => r.start >= nbaDayFrom,
      ).length,
    )
    const usdc = (v: bigint) => (Number(v) / 1e6).toLocaleString('en-US')
    const sol = (v: bigint) => (Number(v) / 1e9).toFixed(3)
    // Worst case: nothing comes back at the recycle, every run loses its whole seed.
    const practiceDay = runsPerDay * PRACTICE_SEED
    const refillDay = BigInt(DAY / HOURLY_SECS) * FAUCET_CLAIM_MUSDC
    // An NBA night at today's terms, every game seeded as a featured one (1,000), 15 games.
    const nbaNight = 15n * DEFAULT_SEEDS.featured
    const days = 8n
    const claimsNeeded = (practiceDay + FAUCET_CLAIM_MUSDC - 1n) / FAUCET_CLAIM_MUSDC
    const rentDay = runsPerDay * LAMPORTS_PER_MARKET
    // The attestor's side of a run: 5 sends (create, halt, propose, finalize, recycle), each a
    // signature fee plus its priority fee on its whole compute limit, at the config.ts defaults
    // (PRIORITY_MICROLAMPORTS 10,000, HALT_PRIORITY_MICROLAMPORTS 200,000). The halt and the
    // recycle open the Authority's YES and NO ATAs when missing, paid by the attestor: at most
    // two 165-byte token accounts of rent a run.
    const SIGNATURE_LAMPORTS = 5_000n
    const fee = (cu: number, microLamports: number) =>
      SIGNATURE_LAMPORTS + BigInt(Math.ceil((cu * microLamports) / 1e6))
    const feesRun =
      fee(CREATE_MARKET_COMPUTE_UNITS, 10_000) +
      fee(HEAVY_IX_COMPUTE_UNITS, 200_000) +
      fee(LIGHT_IX_COMPUTE_UNITS, 10_000) +
      2n * fee(HEAVY_IX_COMPUTE_UNITS, 10_000)
    const ATA_RENT_LAMPORTS = 2_039_280n
    const attestorRun = feesRun + 2n * ATA_RENT_LAMPORTS
    const attestorDay = runsPerDay * attestorRun
    const floor = BigInt(DEFAULT_PRACTICE_SOL_FLOOR * 1e9)
    // The reference agent, only with AGENT_PRACTICE=1: up to its per-game cap in every run.
    const agentCap = defaultAgentParams().maxPerGame
    const agentDay = runsPerDay * agentCap
    console.log(
      [
        `seed budget, worst case (every seed lost, no recycle back), from the code's constants:`,
        `  Practice: ${runsPerDay} runs a day x ${usdc(PRACTICE_SEED)} = ${usdc(practiceDay)} mUSDC a day; 12-08..12-15 (${days} days): ${usdc(practiceDay * days)} mUSDC`,
        `  refill: the keeper's faucet claim every ${HOURLY_SECS} s, ${usdc(FAUCET_CLAIM_MUSDC)} each = ${usdc(refillDay)} mUSDC a day; ${days} days: ${usdc(refillDay * days)} mUSDC`,
        `  an NBA day (UTC 11-29) holds ${nbaDayRuns} runs; with a 15-game NBA night at 1,000 each: ${usdc(nbaDayRuns * PRACTICE_SEED + nbaNight)} of ${usdc(refillDay)} mUSDC`,
        `  Practice alone needs ${claimsNeeded} successful claims a day; below that seed-short pauses it before an NBA seed is touched`,
        `  SOL (no automatic refill): ${runsPerDay} markets x ${sol(LAMPORTS_PER_MARKET)} rent = ${sol(rentDay)} SOL a day from the Authority; ${days} days: ${sol(rentDay * days)} SOL`,
        `  attestor: ${(Number(feesRun) / 1e9).toFixed(6)} SOL of fees a run, at most ${(Number(attestorRun) / 1e9).toFixed(6)} with the Authority's 2 ATAs = ${sol(attestorDay)} SOL a day; ${days} days: ${sol(attestorDay * days)} SOL above PRACTICE_SOL_FLOOR (${sol(floor)})`,
        `  SOL in all, rent and the attestor's side: ${sol(rentDay + attestorDay)} a day with no NBA game, ${sol(nbaDayRuns * (LAMPORTS_PER_MARKET + attestorRun))} on an NBA day; ${days} days at the worst: ${sol((rentDay + attestorDay) * days)} SOL`,
        `  agent, AGENT_PRACTICE=1 only: ${runsPerDay} markets x AGENT_MAX_PER_GAME ${usdc(agentCap)} = ${usdc(agentDay)} mUSDC a day at the cap, against its own hourly claims of ${usdc(refillDay)}: it does not close, so AGENT_PRACTICE stays 0 at this cadence`,
      ].join('\n'),
    )
    expect(runsPerDay).toBe(35n)
    expect(practiceDay).toBe(10_500_000_000n)
    expect(refillDay).toBe(24_000_000_000n)
    // A day with no NBA game has no NBA seeds; an NBA day's runs plus its night still close.
    expect(nbaDayRuns).toBeLessThan(runsPerDay)
    expect(nbaDayRuns * PRACTICE_SEED + nbaNight).toBeLessThanOrEqual(refillDay)
    expect(practiceDay * days).toBeLessThanOrEqual(refillDay * days)
    expect(feesRun).toBe(349_000n)
    // 1.5 SOL over the floor before 12-08 carries the attestor's Practice side through 12-15.
    expect(attestorDay * days).toBeLessThan(floor + floor / 2n)
    // Rent and fees for 8 days at the worst (no NBA game at all) stay under 12 SOL.
    expect((rentDay + attestorDay) * days).toBeLessThan(12n * 1_000_000_000n)
    expect(agentDay).toBeGreaterThan(refillDay)
  })
})
