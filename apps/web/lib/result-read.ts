// The result read (first screen v2 §6, S11a): the words of /verify/<market>, pure. The server
// head (components/result-read.tsx) and the check island (components/verify-run.tsx) both read
// these, so the first paint and the browser's own run say the same thing in the same words.
//
// The opening sentence is one cell of a matrix (§6.1): the market's status on chain × the state of
// this browser's run × its verdict. Until this browser's own match, a fact the browser has not
// compared is "our record says". Two rules hold on every cell (test/result-read.test.ts): the
// word "checked" appears only with a match, and the word "final" only once the result is final.
//
// No web3.js, no zod and no SDK value import: the island ships this on /verify's first load.
import type { GameDetail, MarketStatus, NightGame, Position, Resolution } from '@horagon/sdk'
import { feedText, TEAM_MAX } from '../components/feed-text'
import { spanAfterTip } from './chrono/copy'
import { etClock, etDay } from './chrono/time'
import { explorerTx, gameClock, usdc } from './format'
import type { Check, VerifyResult } from './verify'

/** The market on chain, as the sentence tells it; `window-ended` is proposed past its window. */
export type ChainStatus =
  | 'open'
  | 'halted'
  | 'proposed'
  | 'window-ended'
  | 'challenged'
  | 'finalized'
  | 'recycled'
  | 'void'
  | 'not-found'
export type RunState = 'not-run' | 'running' | 'done' | 'failed'
export type Verdict = 'match' | 'mismatch' | 'unchecked'

export const CHAIN_STATUSES: readonly ChainStatus[] = [
  'open',
  'halted',
  'proposed',
  'window-ended',
  'challenged',
  'finalized',
  'recycled',
  'void',
  'not-found',
]
export const RUN_STATES: readonly RunState[] = ['not-run', 'running', 'done', 'failed']
export const VERDICTS: readonly Verdict[] = ['match', 'mismatch', 'unchecked']

/** A result is on chain to hash: the 7 checks can all run. */
export const hasProposal = (c: ChainStatus): boolean =>
  c === 'proposed' || c === 'window-ended' || c === 'finalized' || c === 'recycled'

/** The checks a run makes for a status: all 7 once a result is on chain, else the account's 3. */
export const checksFor = (c: ChainStatus): number => (hasProposal(c) ? 7 : 3)

/**
 * The cells a page can be in. Before a run, while it runs and when it fails, nothing was compared
 * (unchecked). A finished run on a proposed or final result is a match or a mismatch; with no
 * result on chain it compared the account only, so it is unchecked or, when the account is not
 * this market's, a mismatch. With no market at the address nothing runs.
 */
export function reachable(chain: ChainStatus, run: RunState, verdict: Verdict): boolean {
  if (chain === 'not-found') return run === 'not-run' && verdict === 'unchecked'
  if (run !== 'done') return verdict === 'unchecked'
  return hasProposal(chain) ? verdict !== 'unchecked' : verdict !== 'match'
}

/** The facts a sentence names: real values from the API and the run, never typed by hand. */
export interface SentenceFacts {
  /** "ATL won 87–86" once a side won (the outcome on chain, else the final score); null before. */
  result: string | null
  /** The challenge window's end (unix seconds), while proposed. */
  challengeEndsAt: number | null
  /** The market's end_ts and the scheduled tip-off: the earliest a result can go on chain. */
  endTs: number | null
  tipoff: number | null
  /**
   * Who can have proposed it (/limits): "the keeper" for Practice; for NBA "the keeper or a
   * guardian", since the keeper auto-proposes and a guardian proposes a held or challenged result.
   * The page cannot tell which before the run; the run's proposer check names the role.
   */
  proposer: string
  /** Checks that passed in this browser's run. */
  passed: number
  /** Why the run found a mismatch: "the evidence does not hash to the hash on chain". */
  failure: string | null
  /**
   * Why the run could not finish: "the evidence did not load, so nothing was hashed". Not in the
   * sentence (the error box says it); kept so a run's facts stay whole.
   */
  stopped: string | null
  /** A postponed or canceled game. */
  voidWord: 'postponed' | 'canceled' | null
}

/** "11:56 PM ET (04:56 UTC)". */
export const utcClock = (ts: number): string =>
  new Date(ts * 1000).toISOString().slice(11, 16).concat(' UTC')
/** "00:00:06 UTC", to the second, for the movement. */
export const utcSeconds = (ts: number): string =>
  new Date(ts * 1000).toISOString().slice(11, 19).concat(' UTC')
/** "7:00 PM ET · 00:00:06 UTC". */
export const bothClocks = (ts: number): string => `${etClock(ts)} · ${utcSeconds(ts)}`

const NOW_CHECKING = 'Your browser is checking that now.'
const NOT_YET_RUN = 'The check below runs in your browser.'
const COULD_NOT_FINISH = 'Your browser could not finish the check.'

/** When a result can first go on chain: "11:00 PM ET, 3 h after the scheduled tip-off". */
function earliest(f: SentenceFacts): string {
  if (f.endTs === null) return "from the market's end time"
  const after =
    f.tipoff !== null ? `, ${spanAfterTip(f.endTs - f.tipoff)} after the scheduled tip-off` : ''
  return `from ${etClock(f.endTs)}${after}`
}

/**
 * The run's tail for a sentence that only reports our record. A run that could not finish says
 * so and no more: why it stopped is the error box's (ERROR_BOXES), in the rows' place right under
 * the H1. With the reason in it, this was the longest sentence a page can end on, and the H1's box
 * held it from the first paint: about 85 px of nothing under the 7 of 7 sentence at 375 px.
 */
function tail(run: RunState): string {
  if (run === 'running') return NOW_CHECKING
  if (run === 'failed') return COULD_NOT_FINISH
  return NOT_YET_RUN
}

const mismatch = (f: SentenceFacts) =>
  `your browser found a mismatch: ${f.failure ?? 'a value on chain is not the one this page names'}.`

/**
 * The opening sentence (the H1, §6.1): exactly one per reachable cell. Throws on a cell no page
 * can be in, so a caller that reaches one is a bug the test finds.
 */
export function openingSentence(
  chain: ChainStatus,
  run: RunState,
  verdict: Verdict,
  f: SentenceFacts,
): string {
  if (!reachable(chain, run, verdict)) {
    throw new Error(`no sentence for ${chain} · ${run} · ${verdict}`)
  }
  const r = f.result ?? 'the result'
  const done = run === 'done'
  const count = `${f.passed} of ${f.passed}`
  switch (chain) {
    case 'not-found':
      return 'There is no Horagon market at this address.'
    case 'void': {
      const what = `This game was ${f.voidWord ?? 'postponed'}, and no result is on chain yet.`
      if (done && verdict === 'mismatch') return `Our record says ${lower(what)} But ${mismatch(f)}`
      if (done) return `${what} Your browser read the market on chain, and it is this market.`
      return `Our record says ${lower(what)} ${tail(run)}`
    }
    case 'open': {
      const head = `this market is still open, and no result can go on chain until ${earliest(f).replace(/^from /, '')}.`
      if (done && verdict === 'mismatch') {
        return `Our record says this market is still open, but ${mismatch(f)}`
      }
      if (done) return `Your browser read this market on chain: ${head}`
      return `Our record says ${head} ${tail(run)}`
    }
    case 'halted': {
      const head = `Trading stopped on chain. No result is proposed yet. One can go on chain ${earliest(f)}.`
      if (done && verdict === 'mismatch') {
        return `Our record says trading stopped on chain, but ${mismatch(f)}`
      }
      if (done) return head
      return `Our record says trading stopped on chain. No result is proposed yet; one can go on chain ${earliest(f)}. ${tail(run)}`
    }
    case 'challenged': {
      const head =
        'This result is under review. Nothing is settled until a guardian proposes again.'
      if (done && verdict === 'mismatch') {
        return `Our record says this result is under review, but ${mismatch(f)}`
      }
      if (done) return head
      return `Our record says this result is under review. Nothing is settled until a guardian proposes again. ${tail(run)}`
    }
    case 'proposed': {
      const by = `by ${f.proposer}`
      const until =
        f.challengeEndsAt !== null
          ? `A guardian can challenge it until ${etClock(f.challengeEndsAt)} (${utcClock(f.challengeEndsAt)}); after that it can be finalized.`
          : 'A guardian can challenge it while the window is open; after that it can be finalized.'
      if (done && verdict === 'match') {
        return `A result has been proposed ${by}: ${r}, and your browser just checked it: ${count}. ${until}`
      }
      if (done) return `Our record says a result has been proposed: ${r}, but ${mismatch(f)}`
      return `Our record says a result has been proposed ${by}: ${r}. ${until} ${tail(run)}`
    }
    case 'window-ended': {
      const by = `by ${f.proposer}`
      const ended =
        f.challengeEndsAt !== null
          ? `The challenge window ended at ${etClock(f.challengeEndsAt)} with no challenge, so anyone can now finalize it on chain.`
          : 'The challenge window ended with no challenge, so anyone can now finalize it on chain.'
      if (done && verdict === 'match') {
        return `${r}, proposed ${by}, and your browser just checked it: ${count}. ${ended}`
      }
      if (done) return `Our record says ${r}, proposed ${by}, but ${mismatch(f)}`
      return `Our record says ${r}, proposed ${by}. ${ended} ${tail(run)}`
    }
    case 'finalized':
    case 'recycled': {
      // The house seed's return is the movement's last step; the sentence keeps to the result.
      if (done && verdict === 'match') {
        return `${r}. The result is final on chain, and your browser just checked it: ${count}.`
      }
      if (done) return `Our record says ${r}, but ${mismatch(f)}`
      if (run === 'failed') return `Our record says ${r}, final on chain. ${tail(run)}`
      return `Our record says ${r}, and the result is final on chain. ${tail(run)}`
    }
  }
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** What the page knows before any run: our record (the API), read on the server or the browser. */
export interface ResultData {
  market: string
  game: GameDetail
  resolution: Resolution
  /** The night's facts of a final NBA game (GET /nights/{date}); null for Practice or when absent. */
  night: NightGame | null
}

/** The team codes and scores of the feed, cleaned (FeedText's rules) and cut. */
export const team = (code: string): string => feedText(code, TEAM_MAX)

/** The side that won, from the outcome on chain, else the final score; null before either. */
export function winnerOf(d: {
  game: SeedGame
  resolution: Resolution
}): { home: boolean; code: string; score: number; other: number } | null {
  const g = d.game
  const outcome = d.resolution.outcome
  const home =
    outcome !== null
      ? outcome === 'yes'
      : g.status === 'final' && g.homeScore !== g.awayScore
        ? g.homeScore > g.awayScore
        : null
  if (home === null) return null
  return home
    ? { home, code: team(g.home), score: g.homeScore, other: g.awayScore }
    : { home, code: team(g.away), score: g.awayScore, other: g.homeScore }
}

const tipOf = (g: Pick<SeedGame, 'scheduledTipoff'>) =>
  Math.floor(Date.parse(g.scheduledTipoff) / 1000)

/** The record's status, read against the clock: proposed past its window is window-ended. */
export function chainStatus(
  status: MarketStatus | null,
  challengeEndsAt: number | null,
  now: number,
  game?: Pick<GameDetail, 'status'>,
): ChainStatus {
  if (status === null) return 'not-found'
  if (status === 'proposed') {
    return challengeEndsAt !== null && now >= challengeEndsAt ? 'window-ended' : 'proposed'
  }
  if (
    (status === 'open' || status === 'halted') &&
    (game?.status === 'postponed' || game?.status === 'canceled')
  ) {
    return 'void'
  }
  return status
}

/** Who can propose a result of this league: the keeper alone for Practice (/limits). */
export const proposerOf = (league: string): string =>
  league === 'PRACTICE' ? 'the keeper' : 'the keeper or a guardian'

/**
 * Who proposed it, once this browser's proposer check passed: the role lib/verify.ts found in the
 * Config ("automated attestor" is the keeper's key). Null before or without a passing check, so
 * the sentence keeps proposerOf's words.
 */
export function proposerFromRun(checks: readonly Check[] | undefined): string | null {
  const c = checks?.find((k) => k.id === 'proposer')
  if (c?.state !== 'pass') return null
  const value = c.values.find((v) => v.name === 'Proposer')?.value ?? ''
  if (value.endsWith('(automated attestor)')) return 'the keeper'
  if (value.endsWith('(guardian)')) return 'a guardian'
  return null
}

/** The sentence's facts from our record; the run adds `passed`, `failure` and `stopped`. */
export function sentenceFacts(d: ResultSeed): SentenceFacts {
  const w = winnerOf(d)
  const market = d.game.markets.find((m) => m.pubkey === d.market)
  return {
    result: w ? `${w.code} won ${w.score}–${w.other}` : null,
    challengeEndsAt: d.resolution.challengeEndsAt,
    endTs: market?.endTs ?? null,
    tipoff: tipOf(d.game),
    proposer: proposerOf(d.game.league),
    passed: 0,
    failure: null,
    stopped: null,
    voidWord: d.game.status === 'canceled' ? 'canceled' : 'postponed',
  }
}

const FAILED: Record<Check['id'], string> = {
  owner: 'the account at this address is not a Horagon market',
  address: 'the account address does not come from the market id',
  market: 'the account belongs to another market',
  hash: 'the evidence does not hash to the hash on chain',
  canonical: 'the evidence is not in canonical form',
  evidence: 'the evidence does not name the result on chain',
  proposer: 'the proposer is neither the attestor nor a guardian',
}
const STOPPED: Partial<Record<Check['id'], string>> = {
  hash: 'the evidence did not load, so nothing was hashed',
  proposer: 'the Config account could not be read, so the proposer was not compared',
}
export const RPC_STOPPED = 'it could not reach the chain, so nothing was compared'

/** A run's place in the matrix, and the facts it adds. */
export interface RunRead {
  run: RunState
  verdict: Verdict
  passed: number
  failure: string | null
  stopped: string | null
}

/** A finished run (or an RPC that did not answer) in the matrix's terms. */
export function readRun(result: VerifyResult | null, rpcFailed: boolean): RunRead {
  if (rpcFailed || !result) {
    return { run: 'failed', verdict: 'unchecked', passed: 0, failure: null, stopped: RPC_STOPPED }
  }
  const passed = result.checks.filter((c) => c.state === 'pass').length
  const failed = result.checks.find((c) => c.state === 'fail')
  if (failed) {
    return { run: 'done', verdict: 'mismatch', passed, failure: FAILED[failed.id], stopped: null }
  }
  const unchecked = result.checks.find((c) => c.state === 'unchecked')
  if (unchecked) {
    return {
      run: 'failed',
      verdict: 'unchecked',
      passed,
      failure: null,
      stopped: STOPPED[unchecked.id] ?? 'one value could not be read',
    }
  }
  return {
    run: 'done',
    verdict: result.verdict.kind === 'match' ? 'match' : 'unchecked',
    passed,
    failure: null,
    stopped: null,
  }
}

/**
 * Every opening sentence a page can show in its life, from our record's status alone: before
 * the run, while it runs, and each way the run can end (a match, each check that can fail, each
 * value that can go unread, an RPC that does not answer). A proposed result can pass its window
 * while the page is open, so it counts the window-ended sentences too. The page stacks them in
 * one cell, so the H1's box is the tallest one's from the first paint and the run's end moves
 * nothing below it (CLS 0, §11.5). The clock is not read: the set holds still for the page's life.
 */
export function openingSentences(
  status: MarketStatus | null,
  game: Pick<GameDetail, 'status'>,
  f: SentenceFacts,
): string[] {
  const record = chainStatus(status, null, 0, game)
  const chains: ChainStatus[] = record === 'proposed' ? ['proposed', 'window-ended'] : [record]
  const out = new Set<string>()
  for (const chain of chains) {
    const total = checksFor(chain)
    const proposal = hasProposal(chain)
    const ids = (Object.keys(FAILED) as Check['id'][]).slice(0, total)
    const stops = [RPC_STOPPED, ...(proposal ? Object.values(STOPPED) : [])]
    const runs: Array<Partial<SentenceFacts> & { run: RunState; verdict: Verdict }> = [
      { run: 'not-run', verdict: 'unchecked' },
      { run: 'running', verdict: 'unchecked' },
      { run: 'done', verdict: proposal ? 'match' : 'unchecked', passed: total },
      ...ids.map((id) => ({
        run: 'done' as const,
        verdict: 'mismatch' as const,
        failure: FAILED[id],
      })),
      ...stops.map((s) => ({ run: 'failed' as const, verdict: 'unchecked' as const, stopped: s })),
    ]
    for (const { run, verdict, ...facts } of runs) {
      if (reachable(chain, run, verdict)) {
        out.add(openingSentence(chain, run, verdict, { ...f, ...facts }))
      }
    }
  }
  return [...out]
}

/** The status the chain itself gave, once a run read it; our record's until then. */
export function runChain(
  record: ChainStatus,
  result: Pick<VerifyResult, 'status' | 'windowEndsAt'> | null,
  now: number,
): ChainStatus {
  if (!result?.status) return record
  const read = chainStatus(result.status, result.windowEndsAt, now)
  // A postponed game's market stays void in words until a result is on chain.
  return record === 'void' && !hasProposal(read) ? 'void' : read
}

/** "Result · NBA · ET Nov 27". */
export function eyebrow(g: Pick<SeedGame, 'league' | 'scheduledTipoff'>): string {
  const league = g.league === 'PRACTICE' ? 'Practice' : team(g.league)
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.parse(g.scheduledTipoff)))
  return `Result · ${league} · ET ${day}`
}

/** The scoreline's end: "Final", "Final/OT", "Q3 6:38", "Postponed", or the ET tip-off. */
export function scoreState(g: SeedGame): string {
  return g.status === 'scheduled' ? `Tip-off ${etClock(tipOf(g))}` : gameClock(g)
}

/** One step of the movement (§6 item 6): done, the step now, or one not reached yet. */
export interface Milestone {
  key: 'opened' | 'tipoff' | 'first-read' | 'closed' | 'proposed' | 'review' | 'final' | 'seed'
  label: string
  /** "7:00 PM ET · 00:00:06 UTC", when our record has the time. */
  time: string | null
  /** After the time: "4 s later", "(our score feed)". */
  note: string | null
  state: 'done' | 'now' | 'next'
  /** "View on explorer": a transaction link built from its signature. */
  href: string | null
}

const RANK: Record<MarketStatus, number> = {
  open: 0,
  halted: 1,
  proposed: 2,
  challenged: 2,
  finalized: 3,
  recycled: 4,
}

/**
 * The movement, from our record: the chain times come from the API (S8's `haltTs`, the
 * resolution's `proposedAt`), labelled as from our record on the page; a time the record does not
 * hold is left out, never guessed. Future steps stay, hollow and "not yet".
 */
export function movement(d: ResultData, now: number): Milestone[] {
  const g = d.game
  const r = d.resolution
  const n = d.night
  const tip = tipOf(g)
  const rank = RANK[r.status]
  const finalRead = n?.firstFinalReadTs ?? null
  const haltTs = n?.haltTs ?? null
  const link = (sig: string | null) => (sig ? explorerTx(sig) : null)
  const steps: Array<Omit<Milestone, 'state'> & { reached: boolean }> = [
    {
      key: 'opened',
      label: 'Opened',
      time: n?.moments.open ? bothClocks(n.moments.open.ts) : null,
      note: null,
      href: link(r.createSig),
      reached: true,
    },
    {
      key: 'tipoff',
      label: 'Scheduled tip-off',
      time: bothClocks(tip),
      note: null,
      href: null,
      reached: now >= tip || g.status !== 'scheduled',
    },
    {
      key: 'first-read',
      label: 'Our first read of the final',
      time: finalRead !== null ? bothClocks(finalRead) : null,
      note: '(our score feed)',
      href: null,
      reached: finalRead !== null || g.status === 'final',
    },
    {
      key: 'closed',
      label: 'Closed on chain',
      time: haltTs !== null ? bothClocks(haltTs) : null,
      note:
        haltTs !== null && finalRead !== null ? `${Math.max(0, haltTs - finalRead)} s later` : null,
      href: link(r.haltSig),
      reached: rank >= 1,
    },
    {
      key: 'proposed',
      label: `Proposed by ${proposerOf(g.league)}`,
      time: r.proposedAt !== null ? bothClocks(r.proposedAt) : null,
      note: null,
      href: link(r.proposeSig),
      reached: rank >= 2,
    },
  ]
  if (r.status === 'challenged') {
    steps.push({
      key: 'review',
      label: 'Challenged by a guardian: under review',
      time: null,
      note: null,
      href: null,
      reached: true,
    })
  }
  const windowEnd = r.challengeEndsAt
  steps.push(
    {
      key: 'final',
      label:
        rank >= 3
          ? 'Final on chain, after the challenge window'
          : r.status === 'proposed' && windowEnd !== null
            ? now >= windowEnd
              ? 'Can be made final now: the challenge window ended'
              : 'Can become final if no guardian challenges'
            : 'Final on chain, after the challenge window',
      time:
        rank < 3 && r.status === 'proposed' && windowEnd !== null ? bothClocks(windowEnd) : null,
      note: null,
      href: link(r.finalizeSig),
      reached: rank >= 3,
    },
    {
      key: 'seed',
      label: 'House seed returned',
      time: null,
      note: null,
      href: link(r.recycleSig),
      reached: rank >= 4,
    },
  )
  // The step now is the last one reached; each before it is done, each after it next.
  let last = -1
  steps.forEach((s, i) => {
    if (s.reached) last = i
  })
  return steps.map(({ reached: _, ...s }, i) => ({
    ...s,
    state: i < last ? 'done' : i === last ? 'now' : 'next',
  }))
}

/** The evidence as the page shows it, read from the published bytes; null when it is not JSON. */
export interface EvidenceView {
  home: string
  away: string
  periods: Array<{ name: string; home: number; away: number }>
  rule: string
  outcome: string
  status: string
  sources: Array<{ name: string; url: string; fetchedAt: string }>
}

const RULES: Record<string, string> = {
  'winner-incl-ot': 'The market pays the side that wins the game, overtime included.',
  'second-half-q3-q4':
    'The market pays the side that scores more in the third and fourth quarters.',
  'postponed-over-7-days': 'A game postponed for more than 7 days resolves to the away side.',
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const int = (v: unknown): number | null => (Number.isSafeInteger(v) ? (v as number) : null)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/**
 * The published evidence (the bytes the run hashed) in the page's words. A light read, not the
 * SDK's rules (the run's own checks hold those): a field of the wrong type is left out.
 */
export function evidenceView(body: string): EvidenceView | null {
  let v: unknown
  try {
    v = JSON.parse(body)
  } catch {
    return null
  }
  if (!isObj(v)) return null
  const home = str(v.home) ?? 'HOME'
  const away = str(v.away) ?? 'AWAY'
  const periods = Array.isArray(v.periods) ? v.periods : []
  const rule = str(v.rule) ?? ''
  const outcome = str(v.outcome)
  return {
    home,
    away,
    periods: periods.flatMap((p, i) => {
      const h = Array.isArray(p) ? int(p[0]) : null
      const a = Array.isArray(p) ? int(p[1]) : null
      if (h === null || a === null) return []
      return [{ name: i < 4 ? `Q${i + 1}` : i === 4 ? 'OT' : `${i - 3}OT`, home: h, away: a }]
    }),
    rule: RULES[rule] ?? rule,
    outcome:
      outcome === 'yes'
        ? `YES: the home side, ${home}`
        : outcome === 'no'
          ? `NO: the away side, ${away}`
          : 'none',
    status: str(v.status) ?? '',
    sources: (Array.isArray(v.sources) ? v.sources : []).flatMap((s) =>
      isObj(s)
        ? [{ name: str(s.name) ?? '', url: str(s.url) ?? '', fetchedAt: str(s.fetchedAt) ?? '' }]
        : [],
    ),
  }
}

/** The 16 groups of 4 of a 64-hex hash, and the groups where two hashes differ. */
export const hashGroups = (hex: string): string[] => hex.match(/.{1,4}/g) ?? []
export function differingGroups(a: string, b: string): number[] {
  const x = hashGroups(a)
  const y = hashGroups(b)
  const out: number[] = []
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.push(i)
  return out
}

/** "Your call" (§6 item 7): one line per side held, the same words' shape for a win and a loss. */
export function yourCall(positions: readonly Position[], d: ResultSeed): string[] {
  const held = positions.filter((p) => p.market === d.market && Number(p.shares) > 0)
  const w = winnerOf(d)
  const final = d.resolution.status === 'finalized' || d.resolution.status === 'recycled'
  return held.map((p) => {
    const code = team(p.side === 'home' ? d.game.home : d.game.away)
    const shares = usdc(p.shares)
    const head = `You called ${code} with ${shares} shares.`
    if (!final || !w) return `${head} Nothing is paid until the result is final on chain.`
    if ((p.side === 'home') !== w.home) return `${head} ${code} did not win, so they pay nothing.`
    const pays = `${code} won ${w.score}–${w.other}, so they pay ${shares} play mUSDC.`
    return p.claimable
      ? `${head} ${pays} Claim them on the game page.`
      : `${head} ${pays} Nothing is left to claim from this wallet.`
  })
}

/** Each held side's average entry, on the face's side: the ◆ marks. */
export function entryMarks(
  positions: readonly Position[],
  market: string,
  faceHome: boolean,
): number[] {
  return positions.flatMap((p) => {
    const shares = Number(p.shares)
    const cost = Number(p.costUsdc)
    if (p.market !== market || !(shares > 0) || !(cost >= 0)) return []
    const avg = Math.min(1, Math.max(0, cost / shares))
    return [(p.side === 'home') === faceHome ? avg : 1 - avg]
  })
}

/** "Where this check stops" (§6 item 10). */
export const STOP_LINES = [
  'These checks prove the chain holds this evidence from a key allowed to propose it.',
  'They do not prove the score itself: the evidence names its sources, which you can open.',
  'It runs on devnet, with play money, and one person holds the keys.',
] as const

/** "Words used here" (§6 item 11): the glosses follow the story bible's jargon table. */
export const GLOSSARY: ReadonlyArray<{ term: string; gloss: string }> = [
  {
    term: 'keeper',
    gloss:
      'Our service that reads the score every 15 seconds, closes each market on its first read of the final, and proposes the result, checked against a second score source when that source answers. The check calls its key the attestor.',
  },
  {
    term: 'first read of the final',
    gloss:
      "The keeper's first score read that says Final. It trails the horn by a few minutes, so it is not the moment the game ended.",
  },
  {
    term: 'halt',
    gloss:
      "The close: Horagon's liquidity leaves the pool, so trading stops when no one else added any.",
  },
  {
    term: 'evidence hash',
    gloss:
      'The SHA-256 of the published evidence, written on chain with the result. The same bytes always give the same hash.',
  },
  {
    term: 'challenge window',
    gloss:
      'The time after a result is proposed when a guardian can challenge it. Once it ends with no challenge, the result can be made final.',
  },
  {
    term: 'guardian',
    gloss: 'A key the program allows to challenge a proposed result, and to propose again.',
  },
  {
    term: 'end time',
    gloss:
      'The latest a market can run, set when it opens; a result can be proposed only from then on.',
  },
  {
    term: 'RPC',
    gloss:
      'The address your browser asks to read the chain. Any Solana devnet RPC gives the same accounts.',
  },
  {
    term: 'play mUSDC',
    gloss: 'The pm-AMM devnet play token: free from a faucet, with no real value and no prizes.',
  },
]

/** The night of a game for GET /nights/{date}: the ET day of its tip-off. */
export const nightDate = (g: Pick<GameDetail, 'scheduledTipoff'>): string => etDay(tipOf(g))

/** One error box (§10.1): what happened, what to do, the code; the docs link is chosen by code. */
export interface ErrorBox {
  code:
    | 'RPC_UNREACHABLE'
    | 'EVIDENCE_UNREACHABLE'
    | 'HASH_MISMATCH'
    | 'NOT_CANONICAL'
    | 'CONFIG_UNREADABLE'
  title: string
  hint: string
}

/**
 * The boxes the result read shows, with /limits' own titles (test/result-read.test.ts holds them
 * equal to lib/limits.ts CHECK_ERRORS, which this client file cannot import: it reads the SDK).
 */
export const ERROR_BOXES: Readonly<Record<ErrorBox['code'], Omit<ErrorBox, 'code'>>> = {
  RPC_UNREACHABLE: {
    title: 'The Solana RPC did not answer',
    hint: "Paste another Solana devnet RPC endpoint into the check's RPC field, then check again.",
  },
  EVIDENCE_UNREACHABLE: {
    title: 'The evidence did not load',
    hint: 'Neither the address on chain nor our copy answered. Try again later; nothing was hashed.',
  },
  HASH_MISMATCH: {
    title: 'The evidence does not hash to the hash on chain',
    hint: 'The file served is not the one the result was proposed with. Do not trust this result.',
  },
  NOT_CANONICAL: {
    title: 'The evidence is not in canonical form',
    hint: 'A result has one canonical file; this one was changed after it was written.',
  },
  CONFIG_UNREADABLE: {
    title: 'The Config account could not be read',
    hint: 'The proposer was not compared. Check again, or with another RPC endpoint.',
  },
}

/** The box a finished run calls for, by the first check that failed or could not run. */
export function errorBoxOf(result: VerifyResult | null, rpcFailed: boolean): ErrorBox | null {
  if (rpcFailed) return { code: 'RPC_UNREACHABLE', ...ERROR_BOXES.RPC_UNREACHABLE }
  if (!result) return null
  const failed = result.checks.find((c) => c.state === 'fail')
  const code: ErrorBox['code'] | null = failed
    ? failed.id === 'hash'
      ? 'HASH_MISMATCH'
      : failed.id === 'canonical'
        ? 'NOT_CANONICAL'
        : null
    : (() => {
        const u = result.checks.find((c) => c.state === 'unchecked')
        return u?.id === 'hash'
          ? 'EVIDENCE_UNREACHABLE'
          : u?.id === 'proposer'
            ? 'CONFIG_UNREADABLE'
            : null
      })()
  return code ? { code, ...ERROR_BOXES[code] } : null
}

/** What the page sends the browser island: our record, without the night's lines. */
export type SeedGame = Pick<
  GameDetail,
  | 'id'
  | 'league'
  | 'home'
  | 'away'
  | 'status'
  | 'homeScore'
  | 'awayScore'
  | 'scheduledTipoff'
  | 'period'
  | 'clockSecs'
  | 'markets'
>
export interface ResultSeed {
  market: string
  game: SeedGame
  resolution: Resolution
}

export function seedOf(d: Pick<ResultData, 'market' | 'game' | 'resolution'>): ResultSeed {
  const g = d.game
  return {
    market: d.market,
    game: {
      id: g.id,
      league: g.league,
      home: g.home,
      away: g.away,
      status: g.status,
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      scheduledTipoff: g.scheduledTipoff,
      period: g.period,
      clockSecs: g.clockSecs,
      markets: g.markets,
    },
    resolution: d.resolution,
  }
}
