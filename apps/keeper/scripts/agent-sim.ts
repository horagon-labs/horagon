// Runs the reference agent's simulation (src/agent/sim.ts) on every recorded game under
// test/fixtures/agent-sim/ and prints the metrics as markdown: the simulated baseline (decide()
// with the parameters it ran on before pacing, sim.ts PRE_PACE_PARAMS; --paced: today's
// defaults), what really happened (the trades read off the recorded prices), and a side-by-side
// calibration of the two. Reads local files only.
//   pnpm --filter @horagon/keeper exec tsx scripts/agent-sim.ts [--date 2026-11-27] [--fans ignore] [--phase 10] [--paced]
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { type AgentParams, defaultAgentParams } from '../src/agent/config'
import {
  PRE_PACE_PARAMS,
  realRun,
  simulateGame,
  TODAY_TERMS,
  withMarketTerms,
} from '../src/agent/sim'
import { type SimFixture, SimFixtureSchema } from '../src/agent/sim-fixture'
import {
  formatClock,
  type GameMetrics,
  gameMetrics,
  metricsTables,
  overallMetrics,
} from '../src/agent/sim-metrics'
import { stripArgSeparator } from '../src/ops/args'

const FIXTURE_DIR = join(import.meta.dirname, '../test/fixtures/agent-sim')

/** Every recorded game, by ET date then game id; only the given dates when there are any. */
export function loadFixtures(dir = FIXTURE_DIR, dates?: string[]): SimFixture[] {
  const out: SimFixture[] = []
  for (const night of readdirSync(dir).sort()) {
    if (dates && !dates.includes(night)) continue
    for (const file of readdirSync(join(dir, night)).sort()) {
      out.push(SimFixtureSchema.parse(JSON.parse(readFileSync(join(dir, night, file), 'utf8'))))
    }
  }
  return out
}

const label = (f: SimFixture) => `${f.gameDate.slice(5)} ${f.away}@${f.home}`
const clock = (t: { period: number; clockSecs: number | null } | null) => (t ? formatClock(t) : '-')
const pt = (x: number | null) => (x === null ? '-' : (x * 100).toFixed(1))
const pct = (x: number) => `${(x * 100).toFixed(1)}%`
const usd = (x: number | null) => (x === null ? '-' : x.toFixed(0))

type Row = { f: SimFixture; m: GameMetrics }

function section(title: string, games: Row[], p: AgentParams): string {
  const rows = games.map(({ f, m }) => ({ label: label(f), metrics: m }))
  return `### ${title}\n\n${metricsTables(
    rows,
    overallMetrics(
      games.map((g) => g.m),
      p,
    ),
  )}\n`
}

/** Real against simulated, game by game. */
function calibration(sim: Row[], real: Row[]): string {
  const lines = [
    '| Game | Swaps real / sim | Spend API / real sized / sim (mUSDC) | Cap out real / sim | Last trade real / sim | End price real / sim | Mean gap Q4 real / sim (pts) | Flips real / sim |',
    '|---|---|---|---|---|---|---|---|',
  ]
  for (const [i, s] of sim.entries()) {
    const r = real[i] as Row
    // Only where the agent really traded: there is nothing to calibrate against elsewhere.
    if (s.f.activity.agentSwaps === 0) continue
    const cells = [
      label(s.f),
      `${r.m.swaps} / ${s.m.swaps}`,
      `${usd(s.f.activity.agentVolumeUsdc)} / ${usd(r.m.spendUsdc)} / ${usd(s.m.spendUsdc)}`,
      `${clock(r.m.capOut)} / ${clock(s.m.capOut)}`,
      `${clock(r.m.lastTrade)} / ${clock(s.m.lastTrade)}`,
      `${pct(r.m.endPrice)} / ${pct(s.m.endPrice)}`,
      `${pt(r.m.quarters.Q4.meanGap)} / ${pt(s.m.quarters.Q4.meanGap)}`,
      `${r.m.flips} / ${s.m.flips}`,
    ]
    lines.push(`| ${cells.join(' | ')} |`)
  }
  return `### Calibration: real against simulated\n\n${lines.join('\n')}\n`
}

async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: stripArgSeparator(argv),
    options: {
      date: { type: 'string', multiple: true },
      fans: { type: 'string', default: 'replay' },
      phase: { type: 'string', default: '0' },
      paced: { type: 'boolean', default: false },
    },
  })
  const fans = values.fans === 'ignore' ? 'ignore' : 'replay'
  const phaseSecs = Number(values.phase)
  const params = values.paced ? {} : PRE_PACE_PARAMS
  const p = { ...defaultAgentParams(), ...params }
  const fixtures = loadFixtures(FIXTURE_DIR, values.date)
  const run = (f: SimFixture): Row => ({
    f,
    m: gameMetrics(f, simulateGame(f, { fans, phaseSecs, params }), p),
  })
  const today = fixtures.map((f) => run(withMarketTerms(f, TODAY_TERMS)))
  const recorded = fixtures.map(run)
  const real = fixtures.map((f) => ({ f, m: gameMetrics(f, realRun(f), p) }))
  const how = `fans: ${fans}, phase ${phaseSecs} s`
  const who = values.paced ? 'Paced agent (defaults)' : 'Baseline (before pacing)'
  console.log(section(`${who}, today's market terms: seed 1,000, end_ts S + 3h (${how})`, today, p))
  console.log(section(`${who}, market terms as recorded (${how})`, recorded, p))
  console.log(section('Real: the trades read off the recorded prices', real, p))
  console.log(calibration(recorded, real))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2))
}
