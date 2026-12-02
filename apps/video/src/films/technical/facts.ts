// Every number the technical film shows, read from a saved source and named with it: files at a
// named commit (data/films/code, by `film:fetch -- --only techcode`), production and devnet reads
// (data/films/tech and data/films/chain, by `film:fetch -- --only tech`), the CI runs (`--only
// ci`), the gate log (data/films/tech/gate.json) and the real MCP sessions (data/films/mcp). The
// history the pitch already reads (ATL @ BOS, MIA @ NYK, the keeper's bars) comes from PITCH_FACTS,
// so both films say the same thing from the same reads. Nothing here is typed by hand.

import mcpT1 from '../../../data/films/mcp/T1-04.json'
import mcpT7 from '../../../data/films/mcp/T7-02.json'
import mcpT7b from '../../../data/films/mcp/T7-03.json'
import agentsRead from '../../../data/films/tech/agents.json'
import ciCi from '../../../data/films/tech/ci-ci-afc48a6.json'
import ciProgram from '../../../data/films/tech/ci-program-afc48a6.json'
import evidenceRead from '../../../data/films/tech/evidence-nba-401910049.json'
import flagsRead from '../../../data/films/tech/flags.json'
import fleetBalances from '../../../data/films/tech/fleet-balances.json'
import n0 from '../../../data/films/tech/games/nba-401909326.json'
import n1 from '../../../data/films/tech/games/nba-401909327.json'
import n2 from '../../../data/films/tech/games/nba-401909328.json'
import n3 from '../../../data/films/tech/games/nba-401909329.json'
import n4 from '../../../data/films/tech/games/nba-401909330.json'
import n5 from '../../../data/films/tech/games/nba-401909331.json'
import n6 from '../../../data/films/tech/games/nba-401909332.json'
import n7 from '../../../data/films/tech/games/nba-401909333.json'
import n8 from '../../../data/films/tech/games/nba-401909334.json'
import n9 from '../../../data/films/tech/games/nba-401909335.json'
import n10 from '../../../data/films/tech/games/nba-401909336.json'
import gate from '../../../data/films/tech/gate.json'
import healthRead from '../../../data/films/tech/health.json'
import proofRead from '../../../data/films/tech/proof.json'
import type { Fact } from '../../film/types'
import { PITCH_FACTS as P, utc } from '../pitch/facts'
import { codeLine, codeOf } from './code'
import { AUTHORITY, MUSDC } from './seed-math'
import { chainTx, ownerDelta, SEED_RETURNS, tokenDelta } from './seeds'

const fact = (value: string | number, source: string, readAt?: string): Fact => ({
  value: String(value),
  source,
  ...(readAt ? { readAt } : {}),
})
const thousands = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 })
const cents = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
interface Saved<T> {
  url: string
  fetchedAt: string
  body: T
}

// ---- the code commit and production -------------------------------------------------------------

const readme = codeOf('afc48a6', 'README.md')
const health = (healthRead as Saved<{ version: string }>).body
const healthSrc = `/api/v1/health, read ${utc(healthRead.fetchedAt)}`

// ---- program ids, the keeper's clock ------------------------------------------------------------

const declareId = codeLine('afc48a6', 'programs/horagon/src/lib.rs', /declare_id!\("(\w+)"\)/)
const pmAmmId = codeLine(
  'afc48a6',
  'packages/sdk/src/pm-amm/constants.ts',
  /PM_AMM_PROGRAM_ID = new PublicKey\('(\w+)'\)/,
)
const tickMs = codeLine('afc48a6', 'apps/keeper/src/main.ts', /^const TICK_MS = ([\d_]+)/)
const espnEvery = codeLine('afc48a6', 'apps/keeper/src/tick.ts', /\(spec 6\.1: every (\d+) s\)/)

// ---- the halt and recycle of OKC @ MIL (T3-04) -----------------------------------------------------

const HALT_SIG =
  '4YHyCfcCEDTm7CyJMN6E3A4HzuC91xwcR4VZ9qEJmPXUkc6PppoWbVdQWikdkrB6g3L2Fxsm7id1cQquSnkUXoVx'
const RECYCLE_SIG =
  '5uQfKDeqq2kC477CXrbaBD3T4yBtmGCzojQwW3u2BxPkPH1RgBxvWmhn5QTZMynPzM6S4cUc5wcLKzFhhME9Vho4'
const halt = chainTx(HALT_SIG)
const recycle = chainTx(RECYCLE_SIG)
const haltOut = halt.result.meta.postTokenBalances
  .filter((b) => b.owner === AUTHORITY && b.mint !== MUSDC)
  .map((b) => tokenDelta(halt, b.accountIndex))
  .sort((a, b) => a - b)
const ixNames = (t: typeof halt) =>
  t.result.meta.logMessages
    .map((l) => l.match(/^Program log: Instruction: (\w+)$/)?.[1])
    .filter((x): x is string => Boolean(x))
const recycleMusdc = ownerDelta(recycle, AUTHORITY, MUSDC)
const txSrc = (t: typeof halt) =>
  `devnet getTransaction of ${t.result.transaction.signatures[0]}, read ${utc(t.fetchedAt)}`
const utcOfTs = (ts: number) => utc(new Date(ts * 1000).toISOString())

// ---- the seeds' return (T4-05) ---------------------------------------------------------------------

const seedSum = SEED_RETURNS.reduce((a, r) => a + r.back, 0)
const seedTotal = SEED_RETURNS.reduce((a, r) => a + r.seed, 0)
const seedAbove = SEED_RETURNS.filter((r) => r.back > r.seed).length
const seedReadFrom = SEED_RETURNS.map((r) => r.readAt).sort()[0] as string
const seedReadTo = SEED_RETURNS.map((r) => r.readAt)
  .sort()
  .at(-1) as string
const seedSrc = `devnet getTransaction of the ${SEED_RETURNS.length} recycleSig of ET 11-27, 11-28 and 11-29 (/api/v1/games/{id} resolutions[0]), the Authority's mUSDC delta, read ${utc(seedReadFrom)} to ${utc(seedReadTo)}`

// ---- the end-time study, the quote engine, the sponsor (README at the code commit) ------------------

const study = codeLine(
  'afc48a6',
  'README.md',
  /We measured (\d+) regular-season games of (\S+) to (\S+) from their scheduled tip-off.*?median ended after (\d+ h \d+ min); at (2 h 45 min), (\d+) were still playing; at (3 h), (\d+)/,
)
const sponsor = codeLine(
  'afc48a6',
  'README.md',
  /a CU limit of at most ([\d,]+); at most (\d+) idempotent token accounts/,
)

// ---- the keeper's settings (planner.ts) -------------------------------------------------------------

const finalStable = codeLine(
  'afc48a6',
  'apps/keeper/src/planner.ts',
  /^ {2}finalStableSecs: (\d+),/,
)
const secondWait = codeLine(
  'afc48a6',
  'apps/keeper/src/planner.ts',
  /^ {2}secondSourceWaitSecs: (\d+),/,
)
const hornHold = codeLine(
  'afc48a6',
  'apps/keeper/src/planner.ts',
  /^export const HORN_HOLD_SECS = (\d+)/,
)

// ---- the reference agent (config.ts) ------------------------------------------------------------------

const fanLag = codeLine(
  'afc48a6',
  'apps/keeper/src/agent/config.ts',
  /AGENT_FAN_LAG_SECS: int\(0, [\d_]+, (\d+)\)/,
)
const perSwap = codeLine(
  'afc48a6',
  'apps/keeper/src/agent/config.ts',
  /AGENT_MAX_PER_SWAP: musdc\((\d+)\)/,
)
const perGame = codeLine(
  'afc48a6',
  'apps/keeper/src/agent/config.ts',
  /AGENT_MAX_PER_GAME: musdc\(([\d_]+)\)/,
)
const agentWallet = codeLine('afc48a6', 'docs/metrics-wallets.json', /"pubkey": "(7Da2\w+)"/)

// ---- the Clutch Window (built during the hackathon) -------------------------------------------------

const clutchAmount = codeLine('afc48a6', 'packages/sdk/src/clutch.ts', /^ {2}amountUsdc: ([\d_]+),/)
const clutchMargin = codeLine('afc48a6', 'packages/sdk/src/clutch.ts', /^ {2}maxMargin: (\d+),/)
const clutchMaxClock = codeLine(
  'afc48a6',
  'packages/sdk/src/clutch.ts',
  /^ {2}maxClockSecs: (\d+),/,
)
const clutchMinClock = codeLine(
  'afc48a6',
  'packages/sdk/src/clutch.ts',
  /^ {2}minClockSecs: (\d+),/,
)
const clutchMin = codeLine('afc48a6', 'packages/sdk/src/clutch.ts', /^ {2}minPrice: ([\d.]+),/)
const clutchMax = codeLine('afc48a6', 'packages/sdk/src/clutch.ts', /^ {2}maxPrice: ([\d.]+),/)
const band = codeLine(
  'afc48a6',
  'docs/clutch-window.md',
  /Inside 0\.40–0\.60 every devnet read was at most ([\d,]+k), (\d+)% of the ([\d.]+M) maximum/,
)
const sim = codeLine(
  'afc48a6',
  'docs/clutch-window.md',
  /^\*\*Devnet, simulation only \((\d{4}-\d{2}-\d{2}), ([\d:]+-[\d:]+) UTC\)\.\*\*/,
)
const simReads = codeLine(
  'afc48a6',
  'docs/clutch-window.md',
  /: (\d+) reads at (\d+) distinct prices/,
)
const bundle = codeLine(
  'afc48a6',
  'docs/clutch-window.md',
  /lands; worst (\d+k) CU \((\d+k) left\) and (\d+) B \((\d+) B left\)/,
)
const bundleSize = codeLine('afc48a6', 'docs/clutch-window.md', /Size: (\d+) of ([\d,]+) bytes/)
const depositRow = codeLine(
  'afc48a6',
  'docs/clutch-window.md',
  /^\| same +\| 0\.40 \/ 0\.60 +\| ([\d,]+k–[\d,]+k) +\| (\d+) B \|/,
)
const surfRuns = codeLine(
  'afc48a6',
  'docs/clutch-window.md',
  /^(\w+) runs of `apps\/keeper\/scripts\/clutch-surfpool\.ts` on (\S+),/,
)
const clutchSrc = (n: number) => `docs/clutch-window.md:${n} @ afc48a6`

const flags = (flagsRead as Saved<{ flags: Record<string, boolean> }>).body.flags
if (flags.FLAG_CLUTCH === undefined) throw new Error('/flags no longer names FLAG_CLUTCH')
const flagsSrc = `/api/v1/flags FLAG_CLUTCH ${flags.FLAG_CLUTCH}, read ${utc(flagsRead.fetchedAt)}`

// ---- the fleet and the proof ----------------------------------------------------------------------

interface ProofBody {
  markets: { created: number; final: number }
  swaps: Record<string, number>
  fans: { wallets: number }
}
interface AgentsBody {
  agents: Array<{ name: string; kind: string; swaps: number }>
  fleetWallets: string[]
}
const proof = (proofRead as Saved<ProofBody>).body
const proofSrc = `/api/v1/proof, read ${utc(proofRead.fetchedAt)}`
const agents = (agentsRead as Saved<AgentsBody>).body
const agentsSrc = `/api/v1/agents, read ${utc(agentsRead.fetchedAt)}`
const fleet = agents.agents.filter((a) => a.kind === 'fleet-agent')
const fleetSwaps = fleet.reduce((a, b) => a + b.swaps, 0)
const fleetLamports = fleetBalances.balances.reduce((a, b) => a + b.lamports, 0)
// The voice says the fleet has not traded and the reserve is off: refuse a render that is untrue.
if (fleetSwaps !== 0 || proof.swaps.fleet !== 0)
  throw new Error('the fleet has traded: rewrite TB before rendering')
if (flags.FLAG_CLUTCH) throw new Error('FLAG_CLUTCH is on: rewrite TB before rendering')
const wallets829 = codeOf('829d22d', 'docs/metrics-wallets.json')
const fleetListed = fleetBalances.balances.filter((b) =>
  wallets829.lines.some((l) => l.includes(`"pubkey": "${b.wallet}"`)),
).length
if (fleetListed !== fleet.length) throw new Error('a fleet wallet is not listed at 829d22d')
const roles = codeOf('d09f50b', 'scripts/count-fans.mjs')
const rolesAfc = codeOf('afc48a6', 'scripts/count-fans.mjs')
const roleList = (f: typeof roles) => {
  const a = f.lines.findIndex((l) => l.startsWith('const TEAM_ROLES = new Set(['))
  return f.lines.slice(a, f.lines.findIndex((l, i) => i > a && l === '])') + 1).join(' ')
}
if (roleList(roles) !== roleList(rolesAfc)) throw new Error('TEAM_ROLES changed since d09f50b')
const roleCount = (() => {
  const a = roles.lines.findIndex((l) => l.startsWith('const TEAM_ROLES = new Set(['))
  const b = roles.lines.findIndex((l, i) => i > a && l === '])')
  return b - a - 1
})()

// ---- the first counted night's caps (read now: the night snapshot predates the cap fields) ---------

const firstNight = [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10] as unknown as Array<
  Saved<{ activity: { agent: { capKind?: string | null } } }>
>
const capKinds = firstNight.map((g) => g.body.activity.agent.capKind ?? null)
const firstCapped = capKinds.filter((k) => k !== null).length
const firstNightSrc = `/api/v1/games/{id} activity.agent.capKind of the ${firstNight.length} ET 11-27 markets, read ${utc(firstNight[0]?.fetchedAt ?? '')} (data/films/tech/games)`

// ---- the MCP sessions -------------------------------------------------------------------------------

const t7b = mcpT7b as { smokeRun: { ranAt: string; command: string } }
const t7 = mcpT7 as { smokeRun: { ranAt: string; command: string } }
const t1 = mcpT1 as { smokeRun: { ranAt: string } }

// ---- tests and CI -----------------------------------------------------------------------------------

const testLines = gate.lines.filter((l) => / Tests {2}/.test(l))
const passed = testLines.reduce((a, l) => a + Number(l.match(/(\d+) passed/)?.[1] ?? 0), 0)
const skipped = testLines.reduce((a, l) => a + Number(l.match(/(\d+) skipped/)?.[1] ?? 0), 0)
const videoPassed = Number(
  testLines.find((l) => l.startsWith('@horagon/video:'))?.match(/(\d+) passed/)?.[1] ?? 0,
)
if (gate.exit !== 0) throw new Error('the gate log did not pass')
interface RunView {
  conclusion: string
  url: string
  createdAt: string
  jobs: Array<{ name: string; conclusion: string; completedAt: string }>
}
const program = ciProgram.run as RunView
const mainCi = ciCi.run as RunView
const integration = program.jobs.find((j) => j.name === 'integration')
const itCases = codeLine(
  'afc48a6',
  '.github/workflows/program.yml',
  /tests\/integration\): (\d+) cases/,
)
const surfpool = codeLine('afc48a6', '.github/workflows/program.yml', /SURFPOOL_VERSION: ([\d.]+)/)

// ---- the export --------------------------------------------------------------------------------------

export const TECH_FACTS = {
  codeCommit: fact('afc48a6', `git rev-parse --short of main, ${readme.full}`),
  codeAt: fact(utc(readme.committedAt.replace('+00:00', 'Z')), `git show -s afc48a6`),
  siteVersion: fact(health.version, `${healthSrc} version`, healthRead.fetchedAt),
  // T1, T2
  mcpAt: fact(utc(t1.smokeRun.ranAt), 'data/films/mcp/T1-04.json smokeRun.ranAt'),
  horagonId: fact(declareId.m[1] as string, `programs/horagon/src/lib.rs:${declareId.n} @ afc48a6`),
  pmAmmId: fact(
    pmAmmId.m[1] as string,
    `packages/sdk/src/pm-amm/constants.ts:${pmAmmId.n} @ afc48a6`,
  ),
  tickSec: fact(
    Number((tickMs.m[1] as string).replace(/_/g, '')) / 1000,
    `apps/keeper/src/main.ts:${tickMs.n} @ afc48a6 (TICK_MS)`,
  ),
  espnSec: fact(espnEvery.m[1] as string, `apps/keeper/src/tick.ts:${espnEvery.n} @ afc48a6`),
  // T3
  seed: P.seed,
  haltSig: fact(HALT_SIG, txSrc(halt)),
  haltTime: fact(utcOfTs(halt.result.blockTime), `${txSrc(halt)}, blockTime`),
  haltIx: fact(ixNames(halt).join(' → '), `${txSrc(halt)}, logMessages`),
  haltWin: fact(String(haltOut[0]), `${txSrc(halt)}, the Authority's token balances`),
  haltLose: fact(thousands(haltOut[1] as number), `${txSrc(halt)}, the Authority's token balances`),
  recycleSig: fact(RECYCLE_SIG, txSrc(recycle)),
  recycleTime: fact(utcOfTs(recycle.result.blockTime), `${txSrc(recycle)}, blockTime`),
  recycleIx: fact(ixNames(recycle).join(' → '), `${txSrc(recycle)}, logMessages`),
  recycleMusdc: fact(String(recycleMusdc), `${txSrc(recycle)}, the Authority's mUSDC delta`),
  // T4
  studied: fact(
    study.m[1] as string,
    `README.md:${study.n} @ afc48a6 (spikes/src/end-ts.ts on spikes/data)`,
  ),
  studyFrom: fact(study.m[2] as string, `README.md:${study.n} @ afc48a6`),
  studyTo: fact((study.m[3] as string).slice(5), `README.md:${study.n} @ afc48a6`),
  median: fact(study.m[4] as string, `README.md:${study.n} @ afc48a6`),
  at245: fact(study.m[5] as string, `README.md:${study.n} @ afc48a6`),
  playing245: fact(study.m[6] as string, `README.md:${study.n} @ afc48a6`),
  at3h: fact(study.m[7] as string, `README.md:${study.n} @ afc48a6`),
  playing3h: fact(study.m[8] as string, `README.md:${study.n} @ afc48a6`),
  seedCount: fact(SEED_RETURNS.length, seedSrc),
  seedEach: fact(
    thousands(SEED_RETURNS[0]?.seed ?? 0),
    `/api/v1/games/{id} markets[0].seedUsdc (data/<ET date>/game)`,
  ),
  seedSum: fact(cents(seedSum), seedSrc),
  seedTotal: fact(thousands(seedTotal), '26 × markets[0].seedUsdc'),
  seedAbove: fact(seedAbove, seedSrc),
  seedMin: fact(cents(Math.min(...SEED_RETURNS.map((r) => r.back))), seedSrc),
  seedMax: fact(cents(Math.max(...SEED_RETURNS.map((r) => r.back))), seedSrc),
  // T5
  finalStable: fact(
    finalStable.m[1] as string,
    `apps/keeper/src/planner.ts:${finalStable.n} @ afc48a6`,
  ),
  secondWait: fact(
    secondWait.m[1] as string,
    `apps/keeper/src/planner.ts:${secondWait.n} @ afc48a6`,
  ),
  hornHold: fact(hornHold.m[1] as string, `apps/keeper/src/planner.ts:${hornHold.n} @ afc48a6`),
  window: fact(
    '900',
    'Config challenge window 900 s (README "How it works"; the game page counts it down)',
  ),
  proofFinal: fact(proof.markets.final, `${proofSrc} markets.final`),
  proofCreated: fact(proof.markets.created, `${proofSrc} markets.created`),
  // T6
  evidenceSha: fact(
    evidenceRead.sha256,
    `sha256 of the bytes of ${evidenceRead.url}, read ${utc(evidenceRead.fetchedAt)}`,
  ),
  checks: fact(
    '7',
    'apps/web/lib/verify.ts:110-118 @ afc48a6 (seven labels); T6-02 capture "7 of 7 checks passed in this browser."',
  ),
  // T7
  mcpVerifyAt: fact(utc(t7.smokeRun.ranAt), 'data/films/mcp/T7-02.json smokeRun.ranAt'),
  mcpMoveAt: fact(utc(t7b.smokeRun.ranAt), 'data/films/mcp/T7-03.json smokeRun.ranAt'),
  // T8
  cuLimit: fact(
    sponsor.m[1] as string,
    `README.md:${sponsor.n} @ afc48a6 "Sponsored transactions"`,
  ),
  tokenAccounts: fact(sponsor.m[2] as string, `README.md:${sponsor.n} @ afc48a6`),
  fanSig: P.fanSig,
  fanSolAfter: P.fanSolAfter,
  holdSec: P.holdSec,
  // T9
  agentWallet: fact(
    agentWallet.m[1] as string,
    `docs/metrics-wallets.json:${agentWallet.n} @ afc48a6`,
  ),
  fanLag: fact(
    fanLag.m[1] as string,
    `apps/keeper/src/agent/config.ts:${fanLag.n} @ afc48a6 (AGENT_FAN_LAG_SECS)`,
  ),
  perSwap: fact(perSwap.m[1] as string, `apps/keeper/src/agent/config.ts:${perSwap.n} @ afc48a6`),
  perGame: fact(
    thousands(Number((perGame.m[1] as string).replace(/_/g, ''))),
    `apps/keeper/src/agent/config.ts:${perGame.n} @ afc48a6`,
  ),
  firstNightCapped: fact(
    firstCapped,
    `${firstNightSrc}: ${capKinds.filter((k) => k === 'budget').length} budget, ${capKinds.filter((k) => k === 'swaps').length} swaps`,
  ),
  firstNightGames: fact(firstNight.length, firstNightSrc),
  firstNight: fact('2026-11-27', `${firstNightSrc}; the first counted night (ET)`),
  afterCapped: P.afterCapped,
  afterGames: P.afterGames,
  // TB, built during the hackathon
  windowFrom: P.windowFrom,
  clutchAmount: fact(
    thousands(Number((clutchAmount.m[1] as string).replace(/_/g, ''))),
    `packages/sdk/src/clutch.ts:${clutchAmount.n} @ afc48a6 (CLUTCH_DEFAULTS.amountUsdc)`,
  ),
  clutchMargin: fact(
    clutchMargin.m[1] as string,
    `packages/sdk/src/clutch.ts:${clutchMargin.n} @ afc48a6`,
  ),
  clutchFrom: fact(
    `${Number(clutchMaxClock.m[1]) / 60}:00`,
    `packages/sdk/src/clutch.ts:${clutchMaxClock.n} @ afc48a6 (maxClockSecs ${clutchMaxClock.m[1]})`,
  ),
  clutchTo: fact(
    `${Number(clutchMinClock.m[1]) / 60}:00`,
    `packages/sdk/src/clutch.ts:${clutchMinClock.n} @ afc48a6 (minClockSecs ${clutchMinClock.m[1]})`,
  ),
  clutchMin: fact(clutchMin.m[1] as string, `packages/sdk/src/clutch.ts:${clutchMin.n} @ afc48a6`),
  clutchMax: fact(clutchMax.m[1] as string, `packages/sdk/src/clutch.ts:${clutchMax.n} @ afc48a6`),
  bandMax: fact(band.m[1] as string, clutchSrc(band.n)),
  bandPct: fact(band.m[2] as string, clutchSrc(band.n)),
  cuMax: fact(band.m[3] as string, clutchSrc(band.n)),
  simDate: fact(sim.m[1] as string, clutchSrc(sim.n)),
  simReads: fact(simReads.m[1] as string, clutchSrc(simReads.n)),
  depositLocal: fact(depositRow.m[1] as string, clutchSrc(depositRow.n)),
  depositBytes: fact(depositRow.m[2] as string, clutchSrc(depositRow.n)),
  bundleWorst: fact(bundle.m[1] as string, clutchSrc(bundle.n)),
  bundleLeft: fact(bundle.m[2] as string, clutchSrc(bundle.n)),
  bundleBytes: fact(bundle.m[3] as string, clutchSrc(bundle.n)),
  bundleMaxBytes: fact(bundleSize.m[2] as string, clutchSrc(bundleSize.n)),
  surfRuns: fact(surfRuns.m[1] as string, clutchSrc(surfRuns.n)),
  clutchFlag: fact(flags.FLAG_CLUTCH ? 'on' : 'off', flagsSrc, flagsRead.fetchedAt),
  flagsAt: fact(utc(flagsRead.fetchedAt), flagsSrc),
  fleetCount: fact(fleet.length, `${agentsSrc}: agents of kind fleet-agent`),
  fleetSwaps: fact(
    fleetSwaps,
    `${agentsSrc}: swaps of the fleet agents; ${proofSrc} swaps.fleet ${proof.swaps.fleet}`,
  ),
  fleetSol: fact(
    fleetLamports / 1e9,
    `devnet getBalance of the ${fleetBalances.balances.length} fleetWallets, read ${utc(fleetBalances.fetchedAt)}`,
  ),
  fleetListedAt: fact(
    '829d22d',
    `git show -s 829d22d: ${utc(wallets829.committedAt.replace('+00:00', 'Z'))}`,
  ),
  fleetListedTime: fact(
    utc(wallets829.committedAt.replace('+00:00', 'Z')).replace(/Z$/, ' UTC').slice(0, 16),
    'git show -s --format=%cI 829d22d',
  ),
  roleCount: fact(
    roleCount,
    `scripts/count-fans.mjs TEAM_ROLES @ d09f50b, the same list at afc48a6`,
  ),
  rolesAt: fact(
    utc(roles.committedAt.replace('+00:00', 'Z')).replace(/Z$/, ' UTC').slice(0, 16),
    'git show -s --format=%cI d09f50b (docs/metrics.md pre-registration)',
  ),
  proofSwaps: fact(
    thousands(Object.values(proof.swaps).reduce((a, b) => a + b, 0)),
    `${proofSrc} sum of swaps.*`,
  ),
  proofFans: fact(proof.swaps.fans ?? '', `${proofSrc} swaps.fans`),
  proofAt: fact(utc(proofRead.fetchedAt), proofSrc),
  // T10
  testsPassed: fact(
    thousands(passed),
    `the gate log: ${gate.command} on r-films ${gate.commit}, ${utc(gate.startedAt)} to ${utc(gate.endedAt)} (data/films/tech/gate.json)`,
  ),
  testsSkipped: fact(skipped, 'the gate log (data/films/tech/gate.json)'),
  testsMain: fact(
    thousands(passed - videoPassed),
    `the gate log without the film package's ${videoPassed}`,
  ),
  gateCommit: fact(gate.commit, 'data/films/tech/gate.json commit'),
  gateAt: fact(utc(gate.endedAt), 'data/films/tech/gate.json endedAt'),
  programCi: fact(
    program.conclusion === 'success' ? 'pass' : program.conclusion,
    `GitHub Actions program.yml on main at afc48a6, ${program.url}, read ${utc(ciProgram.fetchedAt)}`,
  ),
  programCiAt: fact(
    utc(integration?.completedAt ?? program.createdAt),
    `${program.url} integration job`,
  ),
  mainCi: fact(
    mainCi.conclusion,
    `GitHub Actions ci.yml on main at afc48a6, ${mainCi.url}, read ${utc(ciCi.fetchedAt)}`,
  ),
  itCases: fact(itCases.m[1] as string, `.github/workflows/program.yml:${itCases.n} @ afc48a6`),
  surfpool: fact(surfpool.m[1] as string, `.github/workflows/program.yml:${surfpool.n} @ afc48a6`),
  upgradeKey: P.upgradeKey,
} satisfies Record<string, Fact>

export type TechFacts = typeof TECH_FACTS

/** The 26 seeds' return, in market order, for the T4-05 card. */
export { SEED_RETURNS }
