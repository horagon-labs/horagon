// The first-glance proof's words (docs/fleet-and-proof.md 4.6, 4.7): the home page's strip of
// on-chain counts and its chain tape, and the /agent board's cells. Pure: every number comes from
// GET /proof or GET /agents, never typed here, and each cell links to where it can be checked. A
// fleet or outside agent is always named as an agent; a fan count is never larger than the API's.
// Times are UTC, nights ET.
import type { AgentBoardRow, Proof, ProofEvent } from '@horagon/sdk'

/** The repository, for the official count's rules (docs/metrics.md). */
export const REPO_BLOB = 'https://github.com/horagon-labs/horagon/blob/main'
export const METRICS_DOC = `${REPO_BLOB}/docs/metrics.md`

/** How many rows the home page's tape shows (the API sends up to 12). */
export const TAPE_ROWS = 8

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
export const readLine = (asOf: number) => `Read ${hhmm(asOf)} UTC`
export const PROOF_NOTE_LEAD =
  "Agents are disclosed: Horagon's own are team wallets, outside ones declare themselves bots. Neither ever counts as a fan. The official fan count is "
export const PROOF_NOTE_COMMAND = 'node scripts/count-fans.mjs'
export const COLD_LEAD = 'On-chain counts are loading. Every result is checkable at '
export const COLD_LINK = '/verify'
export const TAPE_TITLE = 'Latest on chain'
export const TAPE_AGENTS_LINK = 'Every agent'
export const TAPE_EMPTY = 'No transaction read yet.'
export const TRADING_NOTE = 'with a swap in the last 7 days'

/** The strip's six cells, in order (4.6). `programHref`: Horagon's program on Solana Explorer. */
export function proofCells(p: Proof, programHref: string): ProofCell[] {
  const agentSwaps = p.swaps.referenceAgent + p.swaps.fleet + p.swaps.outsideAgents
  const fans = p.swaps.fans
  const fanPart = fans === 1 ? '1 by a fan' : `${int(fans)} by fans`
  const agentPart =
    agentSwaps === 1 ? '1 by a disclosed agent' : `${int(agentSwaps)} by disclosed agents`
  const reference = Math.max(0, p.agents.trading - p.agents.fleet - p.agents.outside)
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
      sub: `${agentPart} · ${fanPart}`,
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
      sub: `${int(p.agents.fleet)} Horagon fleet · ${int(reference)} reference · ${int(p.agents.outside)} outside`,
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
      sub: 'creates, swaps, halts and results',
      href: programHref,
      external: true,
    },
  ]
}

/** Outside agents name themselves: a label, never markup, cut to the kit's 32 characters. */
const label = (name: string | null) => (name ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 32)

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
      return `${label(a.name) || 'agent'} (outside agent)`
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
  /** "21:04 UTC". */
  time: string
  /** "ATL @ BOS". */
  game: string
  /** What happened, with who did it. */
  what: string
  /** "25 mUSDC", or null when no mUSDC moved. */
  amount: string | null
  /** The whole row as one sentence, in the order 4.6 writes it. */
  text: string
}

/** One tape row (4.6). */
export function tapeRow(e: ProofEvent): TapeRow {
  const time = `${hhmm(e.ts)} UTC`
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
  return { sig: e.sig, time, game, what, amount: usdc, text }
}

// ---------------------------------------------------------------------------------------------
// The /agent board (4.7).

export const BOARD_TITLE = 'Agents'
export const BOARD_DESCRIPTION =
  "Every agent that trades Horagon's markets: Horagon's reference bot, its fleet, and outside agents. What each does, and how close its trades moved prices to the result."
export const BOARD_LATE = 'The board did not load in time. Reload to try again.'
export const BOARD_NOT_SCORED = 'Not scored yet'
/**
 * Under the table (4.5). The spec's last sentence names a "profit board"; the site's own word list
 * refuses that word in any product string (test/words.test.ts), so it says "no table of gains".
 */
export const BOARD_FOOTNOTE =
  'Calibration is a measurement, not a ranking: the Brier score of the market price just before and just after each of the agent’s swaps, against the final result, on settled games. Lower is closer to what happened; a 50/50 price scores 0.250. Swaps that another trade overlapped are not scored. No prize, no ranking, no table of gains.'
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
  return {
    key: a.wallet ?? `name:${a.name}`,
    name: label(a.name) || 'agent',
    kind: KIND[a.kind],
    wallet: a.wallet,
    walletShort: a.wallet ? short(a.wallet) : null,
    title: a.title,
    strategy: a.strategy ?? OUTSIDE_STRATEGY,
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
