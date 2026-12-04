// The first-glance proof's words (docs/fleet-and-proof.md 4.6, 4.7): the home page's strip of
// on-chain counts and its chain tape, and the /agent board's cells. Pure: every number comes from
// GET /proof or GET /agents, never typed here, and each cell links to where it can be checked. A
// fleet or outside agent is always named as an agent; a fan count is never larger than the API's.
// Times are UTC, nights ET.
import { type AgentBoardRow, fleetAgent, type Proof, type ProofEvent } from '@horagon/sdk'

/** The repository, for the official count's rules (docs/metrics.md). */
export const REPO_BLOB = 'https://github.com/horagon-labs/horagon/blob/main'
export const METRICS_DOC = `${REPO_BLOB}/docs/metrics.md`

/** How many rows the home page's tape shows (the API sends up to 40 events, grouped here). */
export const TAPE_ROWS = 8
/** While a market is open the tape is shorter, so the live board stays near the fold. */
export const TAPE_ROWS_OPEN = 5

/** The JSON every count of the strip comes from, with its breakdown. */
export const PROOF_SOURCE = '/api/v1/proof'

const int = (n: number) => n.toLocaleString('en-US')

/** A mUSDC amount for a numeral: whole above 1,000, else up to 2 decimals; separators always. */
export function amount(text: string): string {
  const n = Number(text)
  if (!Number.isFinite(n)) return text
  return n >= 1000
    ? Math.round(n).toLocaleString('en-US')
    : n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** `HH:MM` in UTC of unix seconds. */
export const hhmm = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 16)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Nov 27" for an ET date (YYYY-MM-DD), read as written: no time zone moves it. */
export function shortDate(date: string): string {
  const [, m, d] = date.split('-')
  return `${MONTHS[Number(m) - 1] ?? m} ${Number(d)}`
}

const utcDay = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10)

/**
 * "21:04 UTC" for a time on the reader's UTC date (`now`), "Dec 1 21:04 UTC" for any other, so
 * last night's swap never reads as a minute ago.
 */
export function utcStamp(ts: number, now: number = ts): string {
  const day = utcDay(ts)
  return day === utcDay(now) ? `${hhmm(ts)} UTC` : `${shortDate(day)} ${hhmm(ts)} UTC`
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

export interface ProofCell {
  /** The numeral, in the machine voice. */
  value: string
  /** A unit set smaller after the numeral. */
  unit?: string
  label: string
  sub: string
  href: string
  /** Said on hover and to assistive technology after the cell's own words. */
  note?: string
  /** A link off the site (Solana Explorer). */
  external?: boolean
}

export const PROOF_EYEBROW = 'On chain so far'
export const readLine = (asOf: number, now: number = asOf) => `Read ${utcStamp(asOf, now)}`
export const PROOF_NOTE_LEAD =
  "Agents are disclosed: Horagon's own are team wallets, outside ones declare themselves bots. Neither ever counts as a fan. The official fan count is "
export const PROOF_NOTE_COMMAND = 'node scripts/count-fans.mjs'
/** Where the transactions are: two programs, each linked on Solana Explorer. */
export const PROGRAMS_LEAD = 'Swaps run on the '
export const PROGRAMS_AMM = 'pm-AMM program'
export const PROGRAMS_MID = '; creates, halts and results on '
export const PROGRAMS_HORAGON = "Horagon's program"
export const COLD_LEAD =
  'On-chain counts were not read in time for this page. Every result is checkable at '
export const COLD_LINK = '/verify'
export const TAPE_TITLE = 'Latest on chain'
export const TAPE_AGENTS_LINK = 'Every agent'
export const TAPE_EMPTY = 'No transaction read yet.'
export const TRADING_NOTE = 'with a swap in the last 7 days'

/** The agents cell's sub: only the groups with an agent trading, so no "0 outside" (4.6). */
function agentsSub(p: Proof): string {
  const reference = Math.max(0, p.agents.trading - p.agents.fleet - p.agents.outside)
  const parts = [
    p.agents.fleet > 0 ? `${int(p.agents.fleet)} Horagon fleet` : null,
    reference > 0 ? `${int(reference)} reference` : null,
    p.agents.outside > 0 ? `${int(p.agents.outside)} outside` : null,
  ].filter((x): x is string => x !== null)
  return parts.length > 0 ? parts.join(' · ') : 'none in the last 7 days'
}

/**
 * The strip's six cells, in order (4.6). The transactions cell links to GET /proof itself: its
 * swaps run on the pm-AMM program and the rest on Horagon's, so no single explorer page holds the
 * total; the strip's note links both programs.
 */
export function proofCells(p: Proof): ProofCell[] {
  const agentSwaps = p.swaps.referenceAgent + p.swaps.fleet + p.swaps.outsideAgents
  const fans = p.swaps.fans
  const fanPart = fans === 1 ? '1 by a fan' : `${int(fans)} by fans`
  const agentPart =
    agentSwaps === 1 ? '1 by a disclosed agent' : `${int(agentSwaps)} by disclosed agents`
  // Every group of senders is named, so the parts add up to the total; an empty one is left out.
  const team = p.swaps.otherTeam
  const bots = p.swaps.bots
  const swapsSub = [
    agentPart,
    team > 0 ? `${int(team)} by the team` : null,
    bots > 0 ? (bots === 1 ? '1 by a bot' : `${int(bots)} by bots`) : null,
    fanPart,
  ]
    .filter((x): x is string => x !== null)
    .join(' · ')
  return [
    {
      value: int(p.markets.final),
      label: plural(p.markets.final, 'result final on chain', 'results final on chain'),
      sub: `of ${int(p.markets.created)} ${plural(p.markets.created, 'market', 'markets')} created`,
      href: '/verify',
    },
    {
      value: int(p.txs.swaps),
      label: plural(p.txs.swaps, 'swap', 'swaps'),
      sub: swapsSub,
      href: '/agent',
    },
    {
      value: amount(p.volumeUsdc.total),
      unit: 'mUSDC',
      label: 'play-money volume',
      sub: `${amount(p.volumeUsdc.fans)} from fans`,
      href: '/agent',
    },
    {
      value: int(p.agents.trading),
      label: plural(p.agents.trading, 'agent trading', 'agents trading'),
      sub: agentsSub(p),
      href: '/agent',
      note: TRADING_NOTE,
    },
    {
      value: int(p.nights.count),
      label: plural(p.nights.count, 'NBA night run', 'NBA nights run'),
      sub: p.nights.first ? `since ${shortDate(p.nights.first)} ET` : 'none yet',
      href: p.nights.last ? `/nights/${p.nights.last}` : '/verify',
    },
    {
      value: int(p.txs.total),
      label: plural(p.txs.total, 'transaction', 'transactions'),
      sub: 'creates, swaps, halts, results and recycles',
      href: PROOF_SOURCE,
      note: 'the breakdown, as JSON',
    },
  ]
}

/** Outside agents name themselves: a label, never markup, cut to the kit's 32 characters. */
const label = (name: string | null) => (name ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 32)

/**
 * An outside agent that took a fleet agent's name (or the fleet's prefix): the memo is free text,
 * so the site says plainly that it is not Horagon's.
 */
export const posesAsFleet = (name: string | null) =>
  name !== null && (fleetAgent(name) !== undefined || name.toLowerCase().startsWith('fleet-'))

/** Who sent a swap, in words (4.6). */
export function actorWords(a: ProofEvent['actor']): string {
  switch (a.kind) {
    case 'fan':
      return 'A fan'
    case 'reference-agent':
      return 'horagon:bot'
    case 'fleet-agent':
      return `${label(a.name) || 'fleet agent'} (Horagon agent)`
    case 'outside-agent':
      return posesAsFleet(a.name)
        ? `${label(a.name)} (outside agent, not Horagon's)`
        : `${label(a.name) || 'agent'} (outside agent)`
    case 'bot':
      return 'A bot'
    case 'team':
      return 'A team wallet'
    case 'keeper':
      return 'Horagon'
  }
}

export interface TapeRow {
  sig: string
  /** "21:04 UTC", or "Dec 1 21:04 UTC" off the reader's UTC date. */
  time: string
  /** How many swaps the row stands for: a run of the same actor's same move is one row. */
  count: number
  /** "ATL @ BOS". */
  game: string
  /** What happened, with who did it. */
  what: string
  /** "25 mUSDC", or null when no mUSDC moved. */
  amount: string | null
  /** The whole row as one sentence, in the order 4.6 writes it. */
  text: string
}

/** One tape row (4.6). `now`: the reader's time, for the date (utcStamp). */
export function tapeRow(e: ProofEvent, now: number = e.ts): TapeRow {
  const time = utcStamp(e.ts, now)
  const game = `${e.away} @ ${e.home}`
  const teamOf = (side: 'home' | 'away' | null) =>
    side === 'home' ? e.home : side === 'away' ? e.away : null
  let what: string
  let usdc: string | null = null
  if (e.kind === 'swap') {
    const team = teamOf(e.side) ?? 'a side'
    const verb = e.action === 'swapped' ? 'swapped into' : (e.action ?? 'traded')
    what = `${actorWords(e.actor)} ${verb} ${team}`
    if (e.usdc !== null && e.action !== 'swapped') usdc = `${amount(e.usdc)} mUSDC`
  } else {
    const won = teamOf(e.outcome)
    const head = e.kind === 'propose' ? 'Result proposed on chain' : 'Result final on chain'
    what = won ? `${head}: ${won} won` : head
  }
  const text = [time, game, what, usdc].filter(Boolean).join(' · ')
  return { sig: e.sig, time, game, what, amount: usdc, text, count: 1 }
}

/** Two events of one run: the same actor's same move on the same game. */
const sameRun = (a: ProofEvent, b: ProofEvent) =>
  a.kind === 'swap' &&
  b.kind === 'swap' &&
  a.gameId === b.gameId &&
  a.side === b.side &&
  a.action === b.action &&
  a.actor.kind === b.actor.kind &&
  a.actor.name === b.actor.name &&
  a.actor.wallet === b.actor.wallet

const usdcSum = (xs: readonly ProofEvent[]) => {
  let n = 0
  for (const x of xs) n += Number(x.usdc ?? 0)
  return String(Math.round(n * 1e6) / 1e6)
}

/**
 * The tape's rows (4.6), newest first: a run of consecutive swaps with the same actor, game, side
 * and action is one row ("horagon:bot bought MIN · 6 swaps · 198.6 mUSDC") linking its newest
 * transaction, so one busy bot never fills the tape alone. The newest final result always has a
 * row: when the first `max` rows hold none, it takes the last row's place (it is older than every
 * row it follows, so the order stays newest first).
 */
export function tapeRows(tape: readonly ProofEvent[], now: number, max: number): TapeRow[] {
  const runs: ProofEvent[][] = []
  for (const e of tape) {
    const last = runs[runs.length - 1]
    if (last && sameRun(last[0] as ProofEvent, e)) last.push(e)
    else runs.push([e])
  }
  const rowOf = (run: ProofEvent[]): TapeRow => {
    const head = tapeRow(run[0] as ProofEvent, now)
    if (run.length === 1) return head
    const swaps = `${run.length} swaps`
    const usdc = head.amount === null ? null : `${amount(usdcSum(run))} mUSDC`
    const text = [head.time, head.game, head.what, swaps, usdc].filter(Boolean).join(' · ')
    return { ...head, what: `${head.what} · ${swaps}`, amount: usdc, text, count: run.length }
  }
  const shown = runs.slice(0, Math.max(0, max))
  const isFinal = (r: ProofEvent[]) => (r[0] as ProofEvent).kind === 'finalize'
  const final = runs.slice(shown.length).find(isFinal)
  if (!shown.some(isFinal) && final && shown.length > 0) shown[shown.length - 1] = final
  return shown.map(rowOf)
}

// ---------------------------------------------------------------------------------------------
// The /agent board (4.7).

export const BOARD_TITLE = 'Agents'
export const BOARD_DESCRIPTION =
  "Every agent built to trade Horagon's markets: Horagon's reference bot, its fleet, and any outside agent once it trades. What each does, and how close its trades moved prices to the result."
export const BOARD_LATE = 'The board did not load in time. Reload to try again.'
export const BOARD_NOT_SCORED = 'Not scored yet'
/**
 * Under the table (4.5). The spec's last sentence names a "profit board"; the site's own word list
 * refuses that word in any product string (test/words.test.ts), so it says "no table of gains".
 */
export const BOARD_FOOTNOTE =
  'Calibration is a measurement, not a ranking: the Brier score of the market price just before and just after each of the agent’s swaps, against the final result, on settled games. Lower is closer to what happened; a 50/50 price scores 0.250. Swaps that another trade overlapped are not scored. No prize, no ranking, no table of gains.'
/** Under the calibration column's header: what the number is and which way is better. */
export const CALIBRATION_HINT = 'Brier score; lower is closer; a 50/50 price scores 0.250'
/** The fleet agents with no swap yet, folded into one row (4.7). */
export const fleetWaitingLead = (n: number) =>
  `${n} Horagon fleet ${n === 1 ? 'agent has' : 'agents have'} no swap yet`
export const FLEET_WAITING_MORE = 'Their strategies'
export const FLEET_LISTED_LEAD = 'Listed as team wallets in docs/metrics-wallets.json, never fans:'
export const WALLETS_DOC = `${REPO_BLOB}/docs/metrics-wallets.json`

export const BOARD_COLUMNS = [
  'Agent',
  'Strategy',
  'Swaps',
  'Games',
  'Volume (mUSDC)',
  'Calibration',
] as const

const KIND: Record<AgentBoardRow['kind'], string> = {
  'reference-agent': 'Horagon reference',
  'fleet-agent': 'Horagon fleet',
  'outside-agent': 'Outside agent',
}

export const OUTSIDE_STRATEGY = 'Self-declared; see its swaps'

/**
 * The strategy line of a row the API sends none for, by kind: only an outside agent's is
 * self-declared. A fleet wallet whose swaps carry no roster name is still Horagon's own.
 */
export const NO_STRATEGY: Readonly<Record<AgentBoardRow['kind'], string>> = {
  'outside-agent': OUTSIDE_STRATEGY,
  'fleet-agent': 'Horagon fleet agent; its swaps name no strategy',
  'reference-agent': 'Horagon reference agent; no strategy line sent',
}

export interface BoardRow {
  key: string
  name: string
  kind: string
  wallet: string | null
  /** "7Da2…mY9h": the link text; the full key rides in its label. */
  walletShort: string | null
  title: string | null
  strategy: string
  swaps: string
  games: string
  volume: string
  /**
   * The Brier scores before and after, "0.342" and "0.337", drawn with an arrow glyph between them
   * (the fonts carry no arrow character); null when nothing is scored.
   */
  calibration: { before: string; after: string } | null
  /** "2 swaps scored", or null when nothing is scored. */
  scored: string | null
}

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`

export function boardRow(a: AgentBoardRow): BoardRow {
  const c = a.calibration
  const scored = c.scored > 0 && c.brierBefore !== null && c.brierAfter !== null
  const named = label(a.name) || 'agent'
  return {
    key: a.wallet ?? `name:${a.name}`,
    // An outside agent under a fleet agent's name is said not to be Horagon's (memo names are free).
    name: a.kind === 'outside-agent' && posesAsFleet(a.name) ? `${named} (not Horagon's)` : named,
    kind: KIND[a.kind],
    wallet: a.wallet,
    walletShort: a.wallet ? short(a.wallet) : null,
    title: a.title,
    strategy: a.strategy ?? NO_STRATEGY[a.kind],
    swaps: int(a.swaps),
    games: int(a.games),
    volume: amount(a.volumeUsdc),
    calibration: scored
      ? {
          before: (c.brierBefore as number).toFixed(3),
          after: (c.brierAfter as number).toFixed(3),
        }
      : null,
    scored: scored ? `${int(c.scored)} ${plural(c.scored, 'swap', 'swaps')} scored` : null,
  }
}

/**
 * The board's rows (4.7), in the API's fixed order: every agent with a swap, and horagon:bot
 * always; the fleet agents with no swap yet are `waiting`, shown folded as one row, so a board
 * before the fleet's first live night is not five rows of zeros.
 */
export function boardRows(rows: readonly AgentBoardRow[]): {
  active: BoardRow[]
  waiting: BoardRow[]
} {
  const isWaiting = (a: AgentBoardRow) => a.kind === 'fleet-agent' && a.swaps === 0
  return {
    active: rows.filter((a) => !isWaiting(a)).map(boardRow),
    waiting: rows.filter(isWaiting).map(boardRow),
  }
}
