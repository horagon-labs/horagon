// The first-glance proof (docs/fleet-and-proof.md sections 4.2 and 4.3): GET /proof's counts of
// what Horagon has put on chain, the swaps split by who sent them, and the newest transactions for
// the home page's chain tape. Each wallet is classed once, in the count's order with the agents
// picked out of team and bot: the reference agent, a fleet agent (role team-agent), another team
// wallet, an outside agent (a bot-memo wallet that named itself), another bot (the memo, or 20
// swaps within 300 s on NBA markets), then a fan. No team wallet is ever a fan. A live display:
// `node scripts/count-fans.mjs` is the official count.
import {
  type ChainEvent,
  type Db,
  latestChainEvents,
  type ProofCounts,
  proofCounts,
  swapsByWallet,
  type TradeRow,
  type WalletSwaps,
  walletBlockTimes,
} from '@horagon/db'
import {
  formatAmount,
  type Proof,
  type ProofActorKind,
  type ProofEvent,
  REFERENCE_AGENT_WALLET,
  type TradeTally,
} from '@horagon/sdk'
import { isRateBot } from './activity'
import { TEAM_AGENT_WALLETS, TEAM_WALLETS } from './team-wallets'

/** The reference agent's name everywhere it is shown: the memo its swaps carry. */
export const REFERENCE_AGENT_NAME = 'horagon:bot'

/** How a wallet's swaps are counted on the proof surfaces. */
export type ProofClass =
  | 'reference-agent'
  | 'fleet-agent'
  | 'team'
  | 'outside-agent'
  | 'bot'
  | 'fan'

/** The agents' classes: disclosed bots that trade by a strategy. */
export const AGENT_CLASSES: ReadonlySet<ProofClass> = new Set([
  'reference-agent',
  'fleet-agent',
  'outside-agent',
])

/**
 * One wallet's class, in order. `times` (its NBA swap block times) is asked only for a wallet
 * that reaches the rate rule; without it the rule is not met.
 */
export function classifyWallet(
  w: Pick<WalletSwaps, 'wallet' | 'botMemo' | 'agentName'>,
  times: readonly number[] = [],
): ProofClass {
  if (w.wallet === REFERENCE_AGENT_WALLET) return 'reference-agent'
  if (TEAM_AGENT_WALLETS.has(w.wallet)) return 'fleet-agent'
  if (TEAM_WALLETS.has(w.wallet)) return 'team'
  if (w.botMemo && w.agentName !== null) return 'outside-agent'
  if (w.botMemo) return 'bot'
  if (isRateBot(times)) return 'bot'
  return 'fan'
}

/** The wallets that need their block times for the rate rule: neither team nor a memo bot. */
export function rateCandidates(rows: readonly WalletSwaps[]): string[] {
  return rows
    .filter((r) => r.wallet !== REFERENCE_AGENT_WALLET && !TEAM_WALLETS.has(r.wallet) && !r.botMemo)
    .map((r) => r.wallet)
}

export interface ClassedWallets {
  rows: WalletSwaps[]
  classOf: Map<string, ProofClass>
}

/** Every wallet with an NBA swap, and its class. Two grouped reads and one small one. */
export async function classedWallets(db: Db): Promise<ClassedWallets> {
  const rows = await swapsByWallet(db)
  const times = await walletBlockTimes(db, rateCandidates(rows))
  const classOf = new Map(rows.map((r) => [r.wallet, classifyWallet(r, times.get(r.wallet))]))
  return { rows, classOf }
}

/** An agent is "trading" with a swap in this window. */
export const TRADING_WINDOW_SECS = 7 * 86_400

/**
 * At most this many events on the tape: enough that the home page, which groups a run of the same
 * agent's swaps into one row, still fills its rows on a busy night.
 */
export const TAPE_LIMIT = 40
/** The newest this many results are always on the tape (latestChainEvents `keepResults`). */
export const TAPE_RESULTS = 2

const SIDES: Record<string, { side: 'home' | 'away'; action: 'bought' | 'sold' | 'swapped' }> = {
  usdcToYes: { side: 'home', action: 'bought' },
  usdcToNo: { side: 'away', action: 'bought' },
  yesToUsdc: { side: 'home', action: 'sold' },
  noToUsdc: { side: 'away', action: 'sold' },
  yesToNo: { side: 'away', action: 'swapped' },
  noToYes: { side: 'home', action: 'swapped' },
}

const ACTOR: Record<ProofClass, ProofActorKind> = {
  'reference-agent': 'reference-agent',
  'fleet-agent': 'fleet-agent',
  team: 'team',
  'outside-agent': 'outside-agent',
  bot: 'bot',
  fan: 'fan',
}

const outcomeSide = (o: string | null): 'home' | 'away' | null =>
  o === 'yes' ? 'home' : o === 'no' ? 'away' : null

/**
 * One chain event as the tape shows it: who sent it, by class, and what it did. The events are read
 * beside the classing reads, so a swap that landed between them comes from a wallet `classOf` does
 * not hold: it is classed by the static team lists and its own memo name, and left off the tape
 * (null) when that would make it a fan, since its bot memo and swap rate are not known here. A
 * team wallet is never shown as a fan.
 */
export function tapeEvent(
  e: ChainEvent,
  classOf: ReadonlyMap<string, ProofClass>,
  names: ReadonlyMap<string, string | null>,
): ProofEvent | null {
  const base = { sig: e.sig, ts: e.ts, gameId: e.gameId, home: e.home, away: e.away }
  if (e.kind !== 'swap') {
    return {
      ...base,
      kind: e.kind,
      actor: { kind: 'keeper', name: null, wallet: null },
      side: null,
      action: null,
      usdc: null,
      outcome: outcomeSide(e.outcome),
    }
  }
  let cls = classOf.get(e.wallet)
  if (cls === undefined) {
    cls = classifyWallet({
      wallet: e.wallet,
      botMemo: e.agentName !== null,
      agentName: e.agentName,
    })
    if (cls === 'fan') return null
  }
  const name =
    cls === 'reference-agent'
      ? REFERENCE_AGENT_NAME
      : cls === 'fleet-agent' || cls === 'outside-agent'
        ? (e.agentName ?? names.get(e.wallet) ?? null)
        : null
  const how = SIDES[e.direction] ?? { side: null, action: null }
  return {
    ...base,
    kind: 'swap',
    actor: { kind: ACTOR[cls], name, wallet: e.wallet },
    side: how.side,
    action: how.action,
    usdc: formatAmount(e.usdc),
    outcome: null,
  }
}

/** GET /proof's body from its reads. Pure. */
export function buildProof(
  counts: ProofCounts,
  classed: ClassedWallets,
  events: readonly ChainEvent[],
  now: number,
): Proof {
  const swaps = { referenceAgent: 0, fleet: 0, outsideAgents: 0, otherTeam: 0, bots: 0, fans: 0 }
  const key: Record<ProofClass, keyof typeof swaps> = {
    'reference-agent': 'referenceAgent',
    'fleet-agent': 'fleet',
    'outside-agent': 'outsideAgents',
    team: 'otherTeam',
    bot: 'bots',
    fan: 'fans',
  }
  let total = 0n
  let agents = 0n
  let fans = 0n
  let fanWallets = 0
  const trading = { reference: 0, fleet: 0, outside: 0 }
  const names = new Map<string, string | null>()
  for (const r of classed.rows) {
    const cls = classed.classOf.get(r.wallet) ?? 'fan'
    swaps[key[cls]] += r.swaps
    total += r.volume
    names.set(r.wallet, r.agentName)
    if (AGENT_CLASSES.has(cls)) agents += r.volume
    if (cls === 'fan') {
      fans += r.volume
      fanWallets++
    }
    if (r.swaps > 0 && now - r.last <= TRADING_WINDOW_SECS) {
      if (cls === 'reference-agent') trading.reference++
      if (cls === 'fleet-agent') trading.fleet++
      if (cls === 'outside-agent') trading.outside++
    }
  }
  const swapCount = Object.values(swaps).reduce((a, b) => a + b, 0)
  return {
    asOf: now,
    markets: { created: counts.created, final: counts.final },
    nights: { count: counts.nights, first: counts.firstNight, last: counts.lastFinalNight },
    txs: {
      total:
        counts.creates +
        counts.halts +
        counts.proposals +
        counts.finals +
        counts.recycles +
        swapCount,
      creates: counts.creates,
      halts: counts.halts,
      proposals: counts.proposals,
      finals: counts.finals,
      recycles: counts.recycles,
      swaps: swapCount,
    },
    swaps,
    volumeUsdc: {
      total: formatAmount(total),
      agents: formatAmount(agents),
      fans: formatAmount(fans),
    },
    fans: { wallets: fanWallets },
    agents: {
      trading: trading.reference + trading.fleet + trading.outside,
      fleet: trading.fleet,
      outside: trading.outside,
    },
    tape: events.slice(0, TAPE_LIMIT).flatMap((e) => tapeEvent(e, classed.classOf, names) ?? []),
  }
}

/** GET /proof: three grouped reads, one small read and the newest events. */
export async function proofFor(db: Db, now: number): Promise<Proof> {
  const [counts, classed, events] = await Promise.all([
    proofCounts(db),
    classedWallets(db),
    latestChainEvents(db, TAPE_LIMIT, TAPE_RESULTS),
  ])
  return buildProof(counts, classed, events, now)
}

/**
 * The swaps of Horagon's fleet agents among a game's trades (a part of `others` in its activity),
 * or null when no fleet agent traded them.
 */
export function fleetTally(rows: readonly TradeRow[]): TradeTally | null {
  const wallets = new Set<string>()
  let swaps = 0
  let volume = 0n
  for (const r of rows) {
    if (!TEAM_AGENT_WALLETS.has(r.wallet)) continue
    wallets.add(r.wallet)
    swaps++
    volume += r.usdcAmount
  }
  return swaps === 0 ? null : { swaps, wallets: wallets.size, volumeUsdc: formatAmount(volume) }
}
