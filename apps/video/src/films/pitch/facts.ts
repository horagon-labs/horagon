// Every number the pitch shows, read from a saved source and named with it. Nothing here is typed
// by hand: each value is computed from the night snapshots (data/<ET date>/), the film reads
// (data/films/, written by `film:fetch`), the story (src/data/story.json) or a file at a commit
// (data/films/code/). The sources go to the sources SRT and the description, never on screen.

import miaNykGame from '../../../data/2026-11-27/game/nba-401909326.json'
import miaNykHistory from '../../../data/2026-11-27/history/nba-401909326.json'
import atlBosHistory from '../../../data/2026-11-27/history/nba-401909330.json'
import okcMilHistory from '../../../data/2026-11-28/history/nba-401910049.json'
import agentsRead from '../../../data/films/api/agents.json'
import agentsNowRead from '../../../data/films/api/agents-1203.json'
import flagsRead from '../../../data/films/api/flags.json'
import flagsNowRead from '../../../data/films/api/flags-1203.json'
import marketsJson from '../../../data/films/api/markets-by-night.json'
import atlBosApi from '../../../data/films/api/nba-401909330.json'
import okcMilApi from '../../../data/films/api/nba-401910049.json'
import bosDalApi from '../../../data/films/api/nba-401910065.json'
import bosDalHistory from '../../../data/films/api/nba-401910065-history.json'
import orlDalApi from '../../../data/films/api/nba-401910079.json'
import minLacApi from '../../../data/films/api/nba-401910084.json'
import clutchNight from '../../../data/films/api/night-2026-12-02-clutch.json'
import proofRead from '../../../data/films/api/proof.json'
import proofNowRead from '../../../data/films/api/proof-1203.json'
import bosDalHalt from '../../../data/films/chain/4HM1piPif7axZrfRwm4sTrZwF4a87rA1y5426MtXr8LjJ3YtFYcGi4W7EARELG89N3Cj5AdciN1GkAVBY2jLpoXy.json'
import fanTx from '../../../data/films/chain/33GtXxTFVS5f9xjCguAjxSUYFezLDyHvesh32VfedeLGLh8MKabquVygmSpxkG9zZHSMHpUzuDcKB4rAMF8U2JqB.json'
import fleetBalances from '../../../data/films/chain/fleet-balances.json'
import fleetBalancesNow from '../../../data/films/chain/fleet-balances-1203.json'
import readmeNow from '../../../data/films/code/795d552-README_md.json'
import planner from '../../../data/films/code/b70f44f-apps_keeper_src_planner_ts.json'
import hold from '../../../data/films/code/b70f44f-apps_web_lib_chrono_hold_ts.json'
import agentKit from '../../../data/films/code/b70f44f-packages_agent-kit_README_md.json'
import libRs from '../../../data/films/code/b70f44f-programs_horagon_src_lib_rs.json'
import readme from '../../../data/films/code/b70f44f-README_md.json'
import metrics from '../../../data/films/code/d09f50b-docs_metrics_md.json'
import countFans from '../../../data/films/count-fans.json'
import mcpRun from '../../../data/films/mcp/P5-04.json'
import upgradeAuthority from '../../../data/films/upgrade-authority.json'
import type { Fact, Token } from '../../film/types'
import { gameOf, nightOf, story } from '../../story'
import { capGames, nightGames } from './games'

// ---- helpers ------------------------------------------------------------------------------

interface Snap {
  ts: number
  homeScore: number
  awayScore: number
  period: number
  clockSecs: number | null
  modelProb: number | null
}
interface Saved<T> {
  url: string
  fetchedAt: string
  body: T
}
interface GameBody {
  id: string
  away: string
  home: string
  scheduledTipoff: string
  markets: Array<{ endTs: number; seedUsdc: string }>
  resolutions: Array<{ haltSig: string | null; proposedAt: number | null; externalLp: boolean }>
  activity: {
    agent: { swaps: number; volumeUsdc: string; cappedAt?: number | null; capKind?: string | null }
    fans: { swaps: number; wallets: number; volumeUsdc: string }
    lastAgentTradeTs: number | null
  }
}
interface HistoryBody {
  snapshots: Snap[]
  prices: Array<{ ts: number; price: number }>
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
/** The live game clock, as the web's gameClock prints it: "Q4 2:37". */
export const clockOf = (s: Pick<Snap, 'period' | 'clockSecs'>) =>
  `${s.period <= 4 ? `Q${s.period}` : 'OT'}${s.clockSecs === null ? '' : ` ${mmss(s.clockSecs)}`}`
/** "2026-12-01 02:03:35Z" from an ISO time. */
export const utc = (iso: string) => iso.replace('T', ' ').replace(/(\.\d+)?Z$/, 'Z')
const utcOfTs = (ts: number) => utc(new Date(ts * 1000).toISOString())
const fact = (value: string | number, source: string, readAt?: string): Fact => ({
  value: String(value),
  source,
  ...(readAt ? { readAt } : {}),
})
const thousands = (n: number) => n.toLocaleString('en-US')
const pct1 = (p: number) => `${(Math.round(p * 1000) / 10).toFixed(1)}%`

/** The last snapshot at or before `ts`. */
export function snapAt(snaps: readonly Snap[], ts: number): Snap {
  let at = snaps[0] as Snap
  for (const s of snaps) if (s.ts <= ts) at = s
  return at
}

// ---- ATL @ BOS (ET 2026-11-27): the low, the final, the cap ----------------------------------

const atlBos = gameOf('nba-401909330')
const atlH = (atlBosHistory as Saved<HistoryBody>).body
const atlApi = atlBosApi as Saved<GameBody>
const atlHistSrc = `/api/v1/games/nba-401909330/history, saved ${utc(atlBosHistory.fetchedAt)}`
const atlApiSrc = `/api/v1/games/nba-401909330, read ${utc(atlApi.fetchedAt)}`
const low = atlBos.low
const final = atlBos.moments.final
if (!low || !final || !atlBos.winner || !atlBos.loser) throw new Error('ATL @ BOS lacks a low')
const cappedAt = atlApi.body.activity.agent.cappedAt
if (!cappedAt) throw new Error('ATL @ BOS: no cappedAt in the saved answer')
const capSnap = snapAt(atlH.snapshots, cappedAt)
const tieSnap = atlH.snapshots.find(
  (s) => s.period === 4 && s.ts > cappedAt && s.homeScore === s.awayScore,
)
if (!tieSnap) throw new Error('ATL @ BOS: no tie after the cap')

// ---- the 15 games after the pacing fix (ET 11-28 and 11-29) ----------------------------------

const after = capGames()
const capped = after.filter((g) => g.cappedAt !== null).length

// ---- MIA @ NYK: the 2 h 45 min counterfactual -------------------------------------------------

const mia = (miaNykGame as Saved<GameBody>).body
const miaH = (miaNykHistory as Saved<HistoryBody>).body
const readmeLine = (n: number) => readme.lines[n - 1] as string
const endTs = readmeLine(68)
const m268 = endTs.match(/We measured (\d+) regular-season games/)
const mMedian = endTs.match(/median ended after (\d+ h \d+ min)/)
const m245 = endTs.match(/at (2 h 45 min), (\d+) were still playing; at (3 h), (\d+)/)
if (!m268 || !mMedian || !m245) throw new Error('README:68 no longer states the end-time study')
const altEnd = Date.parse(mia.scheduledTipoff) / 1000 + (2 * 60 + 45) * 60
const altSnap = snapAt(miaH.snapshots, altEnd)
const miaWinnerAway = mia.away === 'MIA'

// ---- BOS @ DAL (ET 2026-11-30): the live halt in the clip ------------------------------------

const bosDal = (bosDalApi as Saved<GameBody>).body
const bosDalH = (bosDalHistory as Saved<HistoryBody>).body
const firstFinal = bosDalH.snapshots.find((s) => s.period >= 4 && s.clockSecs === null)
const haltTime = (bosDalHalt as { result: { blockTime: number } }).result.blockTime
if (!firstFinal) throw new Error('BOS @ DAL: no Final frame in the saved history')

// ---- the first fan call (MIA @ NYK) ----------------------------------------------------------

interface ParsedTx {
  fetchedAt: string
  result: {
    blockTime: number
    meta: {
      fee: number
      preBalances: number[]
      postBalances: number[]
      preTokenBalances: Array<{
        accountIndex: number
        owner: string
        mint: string
        uiTokenAmount: { uiAmountString: string }
      }>
      postTokenBalances: Array<{
        accountIndex: number
        owner: string
        mint: string
        uiTokenAmount: { uiAmountString: string }
      }>
      logMessages: string[]
    }
    transaction: {
      signatures: string[]
      message: { accountKeys: Array<{ pubkey: string; signer: boolean }> }
    }
  }
}
const ft = (fanTx as unknown as ParsedTx).result
const signers = ft.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey)
const feePayer = signers[0] as string
const fanWallet = signers[1] as string
const fanIdx = ft.transaction.message.accountKeys.findIndex((k) => k.pubkey === fanWallet)
const lamports = (n: number | undefined) => String((n ?? 0) / 1e9)
const fanTok = (list: ParsedTx['result']['meta']['preTokenBalances']) =>
  list.filter((b) => b.owner === fanWallet)
const preFan = fanTok(ft.meta.preTokenBalances)
const postFan = fanTok(ft.meta.postTokenBalances)
const musdcMint = (preFan[0] as { mint: string }).mint
const musdcBefore = Number(preFan[0]?.uiTokenAmount.uiAmountString)
const musdcAfter = Number(postFan.find((b) => b.mint === musdcMint)?.uiTokenAmount.uiAmountString)
const outcomeOut = postFan.find(
  (b) => b.mint !== musdcMint && Number(b.uiTokenAmount.uiAmountString) > 0,
)?.uiTokenAmount.uiAmountString
const txSrc = `devnet getTransaction of ${FAN_SIG()}, read ${utc((fanTx as { fetchedAt: string }).fetchedAt)}`
function FAN_SIG() {
  return (fanTx as unknown as ParsedTx).result.transaction.signatures[0] as string
}

// ---- the keeper's proposals, and the three nights ----------------------------------------------

const bars = after.map((g) => ({ id: g.id, secs: (g.proposedAt as number) - g.endTs }))
const nights = ['2026-11-27', '2026-11-28', '2026-11-29'].map((d) => nightOf(d))
const markets = nightGames()
const swapsBy = nights.map((n) => n.calls.agent)
const botTotal = swapsBy.reduce((a, b) => a + b, 0)
const fanTotal = nights.reduce((a, n) => a + n.calls.fans, 0)

// ---- the market clock (planner.ts) and the depth left at the median final -------------------

const plannerLine = (re: RegExp) => {
  const k = planner.lines.findIndex((l) => re.test(l))
  const m = planner.lines[k]?.match(re)
  if (!m) throw new Error(`planner.ts no longer has ${re}`)
  return { secs: Number((m[1] as string).replace(/_/g, '')), line: k + 1 }
}
const lead = plannerLine(/createLeadSecs: ([\d_]+),/)
const endOff = plannerLine(/endOffsetSecs: ([\d_]+),/)
const medianMin = (() => {
  const m = (mMedian[1] as string).match(/(\d+) h (\d+) min/)
  return Number(m?.[1]) * 60 + Number(m?.[2])
})()
/** L·√(T − t) at the median final, as a share of the depth at creation. */
const depthLeft = Math.sqrt((endOff.secs / 60 - medianMin) / ((endOff.secs + lead.secs) / 60))

// ---- OKC @ MIL: the agent still trading late -------------------------------------------------

const okcH = (okcMilHistory as Saved<HistoryBody>).body
const okcLast = (okcMilApi as Saved<GameBody>).body.activity.lastAgentTradeTs

// ---- built during the hackathon: the proof strip, the agents board, the gates -------------------

interface ProofBody {
  markets: { created: number; final: number }
  nights: { count: number; first: string }
  txs: { total: number }
  swaps: Record<
    'referenceAgent' | 'fleet' | 'outsideAgents' | 'otherTeam' | 'bots' | 'fans',
    number
  >
  fans: { wallets: number }
}
interface AgentsBody {
  agents: Array<{ name: string; kind: string; swaps: number }>
  fleetWallets: string[]
}
const proof = (proofRead as Saved<ProofBody>).body
const proofSrc = `/api/v1/proof, read ${utc(proofRead.fetchedAt)}`
const swapsTotal = Object.values(proof.swaps).reduce((a, b) => a + b, 0)
const teamSwaps = proof.swaps.referenceAgent + proof.swaps.fleet + proof.swaps.otherTeam
if (teamSwaps + proof.swaps.fans !== swapsTotal)
  throw new Error('/proof: swaps beyond Horagon wallets and fans; the S6 caption needs a new line')
// The fan count's last full run predates /proof; it still holds while fans have fewer than 3 swaps.
if (proof.swaps.fans >= 3)
  throw new Error('/proof shows 3 or more fan swaps: run count-fans again before the render')
const agentsBody = (agentsRead as Saved<AgentsBody>).body
const agentsSrc = `/api/v1/agents, read ${utc(agentsRead.fetchedAt)}`
const fleet = agentsBody.agents.filter((a) => a.kind === 'fleet-agent')
const fleetSwaps = fleet.reduce((a, b) => a + b.swaps, 0)
const fleetLamports = fleetBalances.balances.reduce((a, b) => a + b.lamports, 0)
const clutchFlag = (flagsRead as Saved<{ flags: Record<string, boolean> }>).body.flags.FLAG_CLUTCH
if (clutchFlag === undefined) throw new Error('/flags no longer names FLAG_CLUTCH')

// Every night's markets (film-fetch --only markets): the seed and the halt since ET 11-27, the
// night the halt and the 1,000 mUSDC seed held on every market (ET 11-25 had 300 mUSDC seeds).
interface MarketsRead {
  fetchedAt: string
  proof: { txs: { creates: number; halts: number } }
  nights: Array<{
    date: string
    markets: Array<{ id: string; seedUsdc: string | null; haltSig: string | null }>
  }>
}
const marketsRead = marketsJson as MarketsRead
const SINCE = '2026-11-27'
const since = marketsRead.nights.filter((n) => n.date >= SINCE).flatMap((n) => n.markets)
const allMarkets = marketsRead.nights.flatMap((n) => n.markets)
const sinceSeeds = [...new Set(since.map((m) => m.seedUsdc))]
if (sinceSeeds.length !== 1) throw new Error(`seeds since ET ${SINCE}: ${sinceSeeds.join(', ')}`)
const sinceHalted = since.filter((m) => m.haltSig).length
if (sinceHalted !== marketsRead.proof.txs.halts)
  throw new Error(
    `halts since ET ${SINCE} ${sinceHalted}, /proof txs.halts ${marketsRead.proof.txs.halts}`,
  )
const marketsSrc = `/api/v1/games?date=<ET date> and /games/{id}, ${marketsRead.nights.length} nights, read ${utc(marketsRead.fetchedAt)}`

// ---- S6 as of 2026-12-03 (draft 6): the Clutch Window live, the fleet live, the fans so far -----
// Read by `film:fetch -- --only clutch`. The earlier reads above stay for S5 and the technical film.

interface ClutchEvent {
  state: string
  period: number
  clockSecs: number
  homeScore: number
  awayScore: number
  amountUsdc: string
  spentUsdc: string
  depositSig: string | null
  depositedAt: number | null
  depth: { probeUsdc: string; impactBeforeBps: number; impactAfterBps: number; clean: boolean }
  withdrawSig: string | null
  withdrawnAt: number | null
  withdrawPath: string | null
  collectedUsdc: string | null
}
interface ClutchGame {
  id: string
  away: string
  home: string
  status: string
  homeScore: number
  awayScore: number
  clutch: ClutchEvent | null
}
const orlDal = orlDalApi as Saved<ClutchGame>
const ce = orlDal.body.clutch
if (ce?.state !== 'collected' || !ce.depositSig || !ce.depth.clean)
  throw new Error('nba-401910079: no collected Clutch Window event with a clean depth read')
const orlSrc = `/api/v1/games/${orlDal.body.id} .clutch, read ${utc(orlDal.fetchedAt)}`
const orlFinalSrc = `/api/v1/games/${orlDal.body.id} status ${orlDal.body.status}, read ${utc(orlDal.fetchedAt)}`
const clutchLead = ce.awayScore - ce.homeScore
const orlWinner =
  orlDal.body.awayScore > orlDal.body.homeScore ? orlDal.body.away : orlDal.body.home
// The voice says the away side led and won: the read must still say so.
if (clutchLead <= 0 || orlWinner !== orlDal.body.away || orlDal.body.status !== 'final')
  throw new Error('nba-401910079: the read no longer has the away side leading and winning')
const points2 = (bps: number) => (bps / 100).toFixed(2)
const minLac = (minLacApi as Saved<ClutchGame>).body
const nightRead = clutchNight as {
  url: string
  fetchedAt: string
  games: Array<{ id: string; clutch: { state: string } | null }>
}
const fired = nightRead.games.filter((g) => g.clutch?.state === 'collected')
const nightSrc = `${nightRead.url} and /games/{id} .clutch for each, read ${utc(nightRead.fetchedAt)}`
const proofNow = (proofNowRead as Saved<ProofBody & { volumeUsdc: { fans: string } }>).body
const proofNowSrc = `/api/v1/proof, read ${utc(proofNowRead.fetchedAt)}`
const swapsNow = Object.values(proofNow.swaps).reduce((a, b) => a + b, 0)
const agentsNow = (agentsNowRead as Saved<AgentsBody>).body
const agentsNowSrc = `/api/v1/agents, read ${utc(agentsNowRead.fetchedAt)}`
const fleetNow = agentsNow.agents.filter((a) => a.kind === 'fleet-agent')
const flagsNow = (flagsNowRead as Saved<{ flags: Record<string, boolean> }>).body.flags
const nowLine = (n: number, re: RegExp) => {
  const m = (readmeNow.lines[n - 1] as string).match(re)
  if (!m) throw new Error(`README.md:${n} @ ${readmeNow.commit} no longer matches ${re}`)
  return m
}
const fleetLive = nowLine(231, /\*\*Live\*\* since (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2} UTC)/)
const flagOn = nowLine(233, /`FLAG_CLUTCH` on since (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2} UTC)/)
const fans3Now = nowLine(130, /has a target of (\d+) and stands at (\d+)/)
// The other rows of the "built" card: the README's own state words (P6-07 cites lines 231-234).
const proofLive = nowLine(232, /\| \*\*(Live)\*\*\s+\|/)
const pushLive = nowLine(234, /\*\*(Live)\*\* (with the same flag)/)
// Why less came back than went in: the README's words for the night's two events.
const gapLine = nowLine(
  66,
  /each deposit with its (\d+) mUSDC guard swap\).*`horagon:bot` trades the same pools, so (part of the difference only moved between team wallets)/,
)
if (fans3Now[1] !== ((metrics.lines[20] as string).match(/at least (\d+)/)?.[1] ?? ''))
  throw new Error(`README.md:130 @ ${readmeNow.commit}: a target other than docs/metrics.md:21`)
const fleetLamportsNow = fleetBalancesNow.balances.reduce((a, b) => a + b.lamports, 0)

// ---- the export --------------------------------------------------------------------------------

export const PITCH_FACTS = {
  // S1
  game: fact(`${atlBos.away} @ ${atlBos.home}`, atlApiSrc, atlApi.fetchedAt),
  lowPct: fact(
    low.pct,
    `apps/video/src/data/story.json low, low.prob ${low.prob.toFixed(4)} (from ${atlHistSrc})`,
  ),
  lowClock: fact(low.clock, `story.json low (${atlHistSrc})`),
  lowScore: fact(`${low.winnerScore}–${low.loserScore}`, `story.json low (${atlHistSrc})`),
  lowMargin: fact(low.loserScore - low.winnerScore, `story.json low (${atlHistSrc})`),
  openPct: fact(atlBos.moments.open?.pct ?? '', `story.json moments.open (${atlHistSrc})`),
  finalWinner: fact(final.winnerScore, `story.json moments.final (${atlHistSrc})`),
  finalLoser: fact(final.loserScore, `story.json moments.final (${atlHistSrc})`),
  atlSwaps: fact(atlBos.calls.agent, `${atlApiSrc} activity.agent.swaps`),
  atlFans: fact(atlBos.calls.fans, `${atlApiSrc} activity.fans.swaps`),
  // S2
  capClock: fact(
    clockOf(capSnap),
    `${atlApiSrc} activity.agent.cappedAt ${cappedAt} (${utcOfTs(cappedAt)}), clock from ${atlHistSrc}`,
  ),
  capKind: fact(atlApi.body.activity.agent.capKind ?? '', `${atlApiSrc} activity.agent.capKind`),
  budget: fact(
    thousands(Number(atlApi.body.activity.agent.volumeUsdc)),
    `${atlApiSrc} activity.agent.volumeUsdc`,
  ),
  heldPct: fact(
    pct1(atlBos.closed ?? 0),
    `story.json closed ${(atlBos.closed ?? 0).toFixed(4)} (${atlHistSrc})`,
  ),
  tieClock: fact(clockOf(tieSnap), atlHistSrc),
  tieScore: fact(`${tieSnap.awayScore}–${tieSnap.homeScore}`, atlHistSrc),
  afterGames: fact(
    after.length,
    `/api/v1/games/{id} cappedAt on the ${after.length} markets of ET 11-28 and 11-29 (data/films/api, data/2026-11-29/game)`,
  ),
  afterCapped: fact(
    capped,
    `/api/v1/games/{id} activity.agent.cappedAt null on ${after.length - capped} of ${after.length}`,
  ),
  pacedFrom: fact('2026-11-28', 'README "What is real" row; night file ET 11-28'),
  okcLastTrade: fact(
    okcLast ? clockOf(snapAt(okcH.snapshots, okcLast)) : '',
    `/api/v1/games/nba-401910049 activity.lastAgentTradeTs ${okcLast} (read ${utc((okcMilApi as Saved<GameBody>).fetchedAt)}), clock from /history saved ${utc(okcMilHistory.fetchedAt)}`,
  ),
  // S3
  createLeadMin: fact(
    lead.secs / 60,
    `apps/keeper/src/planner.ts:${lead.line} @ ${planner.commit} (createLeadSecs)`,
  ),
  endOffsetH: fact(
    endOff.secs / 3600,
    `apps/keeper/src/planner.ts:${endOff.line} @ ${planner.commit} (endOffsetSecs)`,
  ),
  depthLeftPct: fact(
    `${Math.round(depthLeft * 100)}%`,
    `√((T − median) / (T − creation)) from planner.ts:${lead.line}-${endOff.line} and README.md:68`,
  ),
  seed: fact(
    thousands(Number(atlApi.body.markets[0]?.seedUsdc)),
    `/api/v1/games/* markets[0].seedUsdc; externalLp false on ${markets.filter((g) => !g.externalLp).length} of ${markets.length} counted markets`,
  ),
  seedSince: fact(
    thousands(Number(sinceSeeds[0])),
    `${marketsSrc}: markets[0].seedUsdc on all ${since.length} markets since ET ${SINCE} (${allMarkets.filter((m) => m.seedUsdc !== sinceSeeds[0]).length} earlier markets had other seeds)`,
    marketsRead.fetchedAt,
  ),
  seedSinceDate: fact('11-27', `${marketsSrc}: the first night every market had the same seed`),
  haltedSince: fact(
    sinceHalted,
    `${marketsSrc}: markets since ET ${SINCE} with a resolutions[].haltSig; /proof txs.halts ${marketsRead.proof.txs.halts} of creates ${marketsRead.proof.txs.creates}`,
    marketsRead.fetchedAt,
  ),
  marketsSince: fact(since.length, `${marketsSrc}: markets since ET ${SINCE}`),
  counted: fact(markets.length, 'data/<ET date>/game for ET 11-27, 11-28, 11-29'),
  paper: fact('Paradigm, 2024', `README.md:66 @ ${readme.commit}`),
  studied: fact(
    m268[1] as string,
    `README.md:68 @ ${readme.commit} (spikes/src/end-ts.ts on spikes/data)`,
  ),
  median: fact(mMedian[1] as string, `README.md:68 @ ${readme.commit}`),
  at245: fact(m245[1] as string, `README.md:68 @ ${readme.commit}`),
  playing245: fact(m245[2] as string, `README.md:68 @ ${readme.commit}`),
  at3h: fact(m245[3] as string, `README.md:68 @ ${readme.commit}`),
  playing3h: fact(m245[4] as string, `README.md:68 @ ${readme.commit}`),

  miaGame: fact(
    `${mia.away} @ ${mia.home}`,
    `/api/v1/games/nba-401909326, saved ${utc(miaNykGame.fetchedAt)}`,
  ),
  miaAltClock: fact(
    clockOf(altSnap),
    `/api/v1/games/nba-401909326/history, saved ${utc(miaNykHistory.fetchedAt)}: the last snapshot before tip-off + 2 h 45 min`,
  ),
  miaAltScore: fact(
    miaWinnerAway
      ? `${altSnap.awayScore}–${altSnap.homeScore}`
      : `${altSnap.homeScore}–${altSnap.awayScore}`,
    `/api/v1/games/nba-401909326/history, saved ${utc(miaNykHistory.fetchedAt)}`,
  ),
  miaSwaps: fact(
    mia.activity.agent.swaps,
    `/api/v1/games/nba-401909326 activity, saved ${utc(miaNykGame.fetchedAt)}`,
  ),
  miaFans: fact(
    mia.activity.fans.swaps,
    `/api/v1/games/nba-401909326 activity, saved ${utc(miaNykGame.fetchedAt)}`,
  ),
  haltLines: fact('230-248', `programs/horagon/src/lib.rs:230-248 @ ${libRs.commit}`),
  liveGame: fact(
    `${bosDal.away} @ ${bosDal.home}`,
    `/api/v1/games/${bosDal.id}, read ${utc((bosDalApi as Saved<GameBody>).fetchedAt)}`,
  ),
  liveGameId: fact(bosDal.id, `/api/v1/games/${bosDal.id}`),
  haltLatency: fact(
    haltTime - firstFinal.ts,
    `devnet blockTime of resolutions[0].haltSig (${utcOfTs(haltTime)}) minus the first Final frame in /api/v1/games/${bosDal.id}/history (${utcOfTs(firstFinal.ts)})`,
  ),
  // S4
  fanGame: fact(`${mia.away} @ ${mia.home}`, `/api/v1/games/nba-401909326`),
  fanSig: fact(FAN_SIG(), txSrc),
  fanTime: fact(utcOfTs(ft.blockTime), `${txSrc}, blockTime ${ft.blockTime}`),
  feePayer: fact(feePayer, txSrc),
  fanWallet: fact(fanWallet, `${txSrc}; not in docs/metrics-wallets.json`),
  fanSolBefore: fact(lamports(ft.meta.preBalances[fanIdx]), `${txSrc} meta.preBalances`),
  fanSolAfter: fact(lamports(ft.meta.postBalances[fanIdx]), `${txSrc} meta.postBalances`),
  fanIn: fact(
    musdcBefore - musdcAfter,
    `${txSrc} token balances (mUSDC ${musdcBefore} → ${musdcAfter})`,
  ),
  fanOut: fact(outcomeOut ?? '', `${txSrc} postTokenBalances`),
  fanFee: fact(thousands(ft.meta.fee), `${txSrc} meta.fee (lamports)`),
  fanIx: fact(
    ft.meta.logMessages.filter((l) => /Instruction: Swap$/.test(l)).length,
    `${txSrc} logMessages`,
  ),
  holdSec: fact(
    Number(
      hold.lines
        .find((l) => /^export const HOLD_MS = /.test(l))
        ?.match(/= ([\d_]+)/)?.[1]
        ?.replace(/_/g, ''),
    ) / 1000,
    `apps/web/lib/chrono/hold.ts:${hold.lines.findIndex((l) => /^export const HOLD_MS = /.test(l)) + 1} @ ${hold.commit} (HOLD_MS)`,
  ),
  // S5
  bars: fact(
    bars.map((b) => b.secs).join(', '),
    `/api/v1/games/{id} proposedAt − endTs, 15 markets of ET 11-28 and 11-29`,
  ),
  barMin: fact(Math.min(...bars.map((b) => b.secs)), '/api/v1/games/{id} proposedAt − endTs'),
  barMax: fact(Math.max(...bars.map((b) => b.secs)), '/api/v1/games/{id} proposedAt − endTs'),
  matched: fact(
    after.length,
    'night files ET 11-28 and 11-29 (ops/session-tools/verify-night.mjs)',
  ),
  window: fact('15', 'README "Security notes"; Config challenge window 900 s'),
  checks: fact(
    '7',
    'P5-03 capture: "7 of 7 checks passed in this browser." (apps/web/lib/verify.ts:110-118)',
  ),
  mcpAt: fact(
    utc(mcpRun.smokeRun.ranAt),
    `${mcpRun.smokeRun.command} (packages/mcp/scripts/smoke.mjs)`,
  ),
  // S6
  nights: fact(nights.length, 'ET 11-27, 11-28, 11-29'),
  nightRange: fact(
    `ET ${nights[0]?.date.slice(5)} to ${nights.at(-1)?.date.slice(5)}`,
    'the counted nights (data/<ET date>/night.json)',
  ),
  markets: fact(markets.length, '/api/v1/games?date= per night + /games/{id}'),
  swapsByNight: fact(
    swapsBy.join(' + '),
    'story.json nights[].calls.agent (/api/v1/games/{id} activity)',
  ),
  botTotal: fact(botTotal, 'sum of activity.agent.swaps over the 26 counted markets'),
  fanTotal: fact(fanTotal, 'sum of activity.fans.swaps over the 26 counted markets'),
  metricsQuote: fact(
    `${metrics.lines[19]}\n${metrics.lines[20]}`,
    `docs/metrics.md:20-21 @ ${metrics.commit}, committed ${utc(metrics.committedAt.replace('+00:00', 'Z'))}`,
  ),
  metricsCommit: fact(metrics.commit, `git show ${metrics.commit}:docs/metrics.md`),
  metricsAt: fact(
    utc(metrics.committedAt.replace('+00:00', 'Z')).replace(/Z$/, ' UTC'),
    `git show -s ${metrics.commit}`,
  ),
  target: fact(
    (metrics.lines[20] as string).match(/at least (\d+)/)?.[1] ?? '',
    `docs/metrics.md:21 @ ${metrics.commit}`,
  ),
  fans3: fact(
    (JSON.parse(countFans.stdout) as { threeNightFans: number }).threeNightFans,
    `${countFans.command}, run ${utc(countFans.ranAt)}; still true at ${proofSrc}: fans ${proof.swaps.fans} swap from ${proof.fans.wallets} wallet, too few for any wallet to have traded on 3 nights (a fresh run on 2026-12-02 was stopped after 15 min on the public RPC)`,
    countFans.ranAt,
  ),
  upgradeKey: fact(
    ((key) => `${key.slice(0, 4)}…${key.slice(-3)}`)(
      upgradeAuthority.stdout.match(/upgrade authority: (\w+)/)?.[1] ?? '',
    ),
    `${upgradeAuthority.command}, run ${utc(upgradeAuthority.ranAt)}`,
    upgradeAuthority.ranAt,
  ),
  agentKit: fact(
    `${agentKit.lines[14]} ${agentKit.lines[15]}`,
    `packages/agent-kit/README.md:15-16 @ ${agentKit.commit}`,
  ),
  // S6, built during the hackathon (revision 3.2)
  windowFrom: fact(
    '2026-12-01 13:30 UTC',
    'README "Built during the hackathon" source line (the hackathon page); descriptions.md revision 3',
  ),
  proofFinal: fact(proof.markets.final, `${proofSrc} markets.final`),
  proofCreated: fact(proof.markets.created, `${proofSrc} markets.created`),
  proofSwaps: fact(
    thousands(swapsTotal),
    `${proofSrc} sum of swaps.* (${JSON.stringify(proof.swaps)})`,
  ),
  proofAgentSwaps: fact(thousands(proof.swaps.referenceAgent), `${proofSrc} swaps.referenceAgent`),
  proofTeamSwaps: fact(
    thousands(teamSwaps),
    `${proofSrc} swaps.referenceAgent + fleet + otherTeam`,
  ),
  proofFans: fact(proof.swaps.fans, `${proofSrc} swaps.fans`),
  proofAt: fact(utc(proofRead.fetchedAt), proofSrc),
  fleetCount: fact(fleet.length, `${agentsSrc}: agents of kind fleet-agent`),
  fleetSwaps: fact(fleetSwaps, `${agentsSrc}: swaps of the fleet agents`),
  fleetSol: fact(
    fleetLamports / 1e9,
    `devnet getBalance of the ${fleetBalances.balances.length} fleetWallets, read ${utc(fleetBalances.fetchedAt)}`,
  ),
  clutchFlag: fact(
    clutchFlag ? 'on' : 'off',
    `/api/v1/flags FLAG_CLUTCH ${clutchFlag}, read ${utc(flagsRead.fetchedAt)}`,
    flagsRead.fetchedAt,
  ),
  // S6 as of 2026-12-03 (draft 6): the Clutch Window's first event, ORL @ DAL
  clutchGame: fact(`${orlDal.body.away} @ ${orlDal.body.home}`, orlSrc, orlDal.fetchedAt),
  clutchGameId: fact(orlDal.body.id, orlSrc),
  clutchNight: fact(
    (nightRead.url.match(/date=(\d{4}-\d{2}-\d{2})/) as RegExpMatchArray)[1] as string,
    `${nightSrc} (the ET date the game was listed under)`,
  ),
  clutchClock: fact(clockOf(ce), `${orlSrc}: period ${ce.period}, clockSecs ${ce.clockSecs}`),
  clutchScore: fact(
    `${orlDal.body.away} ${ce.awayScore} ${orlDal.body.home} ${ce.homeScore}`,
    `${orlSrc}: awayScore, homeScore at detection`,
  ),
  clutchLead: fact(clutchLead, `${orlSrc}: awayScore − homeScore at detection`),
  clutchAmount: fact(thousands(Number(ce.amountUsdc)), `${orlSrc}: amountUsdc`),
  clutchProbe: fact(ce.depth.probeUsdc, `${orlSrc}: depth.probeUsdc`),
  impactBefore: fact(
    points2(ce.depth.impactBeforeBps),
    `${orlSrc}: depth.impactBeforeBps ${ce.depth.impactBeforeBps} (a quote from the pool's state, not a trade)`,
  ),
  impactAfter: fact(
    points2(ce.depth.impactAfterBps),
    `${orlSrc}: depth.impactAfterBps ${ce.depth.impactAfterBps} (a quote from the pool's state, not a trade)`,
  ),
  impactShare: fact(
    `${Math.round((100 * ce.depth.impactAfterBps) / ce.depth.impactBeforeBps)}%`,
    `${orlSrc}: impactAfterBps / impactBeforeBps (said as "about a quarter")`,
  ),
  clutchDepositSig: fact(
    ce.depositSig,
    `${orlSrc}: depositSig, deposited ${utcOfTs(ce.depositedAt ?? 0)}`,
  ),
  clutchWithdrawPath: fact(
    ce.withdrawPath ?? '',
    `${orlSrc}: withdrawPath (horn: at the keeper's read of the final horn, before the halt), withdrawn ${utcOfTs(ce.withdrawnAt ?? 0)}, ${ce.withdrawSig}`,
  ),
  clutchCollected: fact(ce.collectedUsdc ?? '', `${orlSrc}: collectedUsdc`),
  clutchSpent: fact(
    thousands(Number(ce.spentUsdc)),
    `${orlSrc}: spentUsdc (amountUsdc ${ce.amountUsdc} and its ${gapLine[1]} mUSDC guard swap, README.md:66 @ ${readmeNow.commit})`,
  ),
  clutchGap: fact(
    gapLine[2] as string,
    `README.md:66 @ ${readmeNow.commit} (horagon:bot trades the same pools; the game page says so)`,
  ),
  clutchFinal: fact(
    `${orlDal.body.away} ${orlDal.body.awayScore}, ${orlDal.body.home} ${orlDal.body.homeScore}`,
    orlFinalSrc,
  ),
  clutchWinner: fact(orlWinner, orlFinalSrc),
  clutchFired: fact(
    fired.length,
    `${nightSrc}: games with .clutch.state collected (${fired.map((g) => g.id).join(', ')})`,
  ),
  clutchNightGames: fact(nightRead.games.length, `${nightSrc}: games listed`),
  minLacImpact: fact(
    `${points2(minLac.clutch?.depth.impactBeforeBps ?? 0)} → ${points2(minLac.clutch?.depth.impactAfterBps ?? 0)}`,
    `/api/v1/games/${minLac.id} .clutch, read ${utc((minLacApi as Saved<ClutchGame>).fetchedAt)}`,
  ),
  clutchOn: fact(
    flagsNow.FLAG_CLUTCH ? 'on' : 'off',
    `/api/v1/flags FLAG_CLUTCH ${flagsNow.FLAG_CLUTCH}, read ${utc(flagsNowRead.fetchedAt)}`,
    flagsNowRead.fetchedAt,
  ),
  clutchOnSince: fact(
    `${flagOn[1]} ${flagOn[2]}`,
    `README.md:233 @ ${readmeNow.commit} (FLAG_CLUTCH turned on)`,
  ),
  // S6 as of 2026-12-03: the fleet and the fans
  fleetLiveDate: fact(fleetLive[1] as string, `README.md:231 @ ${readmeNow.commit}`),
  proofLive: fact((proofLive[1] as string).toLowerCase(), `README.md:232 @ ${readmeNow.commit}`),
  pushLive: fact(
    `${(pushLive[1] as string).toLowerCase()} ${pushLive[2]}`,
    `README.md:234 @ ${readmeNow.commit}`,
  ),
  fleetLiveSince: fact(`${fleetLive[1]} ${fleetLive[2]}`, `README.md:231 @ ${readmeNow.commit}`),
  fleetCountNow: fact(fleetNow.length, `${agentsNowSrc}: agents of kind fleet-agent`),
  fleetSwapsNow: fact(
    fleetNow.reduce((a, b) => a + b.swaps, 0),
    `${agentsNowSrc}: swaps of the fleet agents; /proof swaps.fleet ${proofNow.swaps.fleet}`,
  ),
  fleetSolNow: fact(
    Math.round(fleetLamportsNow / 1e7) / 100,
    `devnet getBalance of the ${fleetBalancesNow.balances.length} fleetWallets, read ${utc(fleetBalancesNow.fetchedAt)}`,
  ),
  proofSwapsNow: fact(
    thousands(swapsNow),
    `${proofNowSrc} sum of swaps.* (${JSON.stringify(proofNow.swaps)})`,
  ),
  proofAgentNow: fact(
    thousands(proofNow.swaps.referenceAgent),
    `${proofNowSrc} swaps.referenceAgent`,
  ),
  proofFansNow: fact(proofNow.swaps.fans, `${proofNowSrc} swaps.fans`),
  fanWalletsNow: fact(proofNow.fans.wallets, `${proofNowSrc} fans.wallets`),
  fanVolumeNow: fact(thousands(Number(proofNow.volumeUsdc.fans)), `${proofNowSrc} volumeUsdc.fans`),
  proofNowAt: fact(utc(proofNowRead.fetchedAt), proofNowSrc),
  fans3Now: fact(
    fans3Now[2] as string,
    `README.md:130 @ ${readmeNow.commit} (3-Night Fans; one wallet on two nights, ET 11-27 and 12-02; official recount: scripts/count-fans.mjs)`,
  ),
  targetNow: fact(fans3Now[1] as string, `README.md:130 @ ${readmeNow.commit}; docs/metrics.md:21`),
  // S7
  codeCommit: fact(readme.commit, 'the commit the code shots quote'),
  readmeLines: fact(
    readme.lines.slice(268, 272).join('\n'),
    `README.md:269-272 @ ${readme.commit}`,
  ),
  apiRead: fact(
    `${utc(nights[0]?.source.fetchedAt ?? '').slice(0, 16)}Z to ${utc(atlApi.fetchedAt).slice(0, 16)}Z`,
    "the night snapshots (data/<ET date>) and the films' API reads (data/films/api)",
  ),
} satisfies Record<string, Fact>

export type PitchFacts = typeof PITCH_FACTS

/** The keeper's 15 proposals, by game, in end-time order. */
export const KEEPER_BARS = bars

/** The cap and pacing reads for P2-01 and P2-03. */
export const ATL_BOS = { history: atlH, cappedAt, game: atlBos }
export const OKC_MIL = { api: okcMilApi as Saved<GameBody>, game: gameOf('nba-401910049') }

/** The values the pitch still waits for: drawn as marked slots in a draft, and listed. */
export const PITCH_TOKENS = {
  take: {
    token: 'P4-01A',
    source: "the user's hold-to-call take (§5 version A), file path shared",
  },
  takeSig: { token: 'take_sig', source: "the take's call signature, read on devnet (blocker B3)" },
  takeSol: {
    token: 'take_sol',
    source: "the take wallet's SOL before and after, getTransaction of take_sig",
  },
  callConfirm: {
    token: 'call_confirm_s',
    source: 'the last "Recording your call · n s" in the take',
  },
  keeperTotal: {
    token: 'keeper_auto_total',
    source: 'resolutions proposed by the attestor key since ET 11-28, read at render',
  },
} satisfies Record<string, Token>

export { story }
