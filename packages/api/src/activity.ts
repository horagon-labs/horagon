// Who traded a game (R2b), for the game page: the reference agent, fans, and other team or bot
// wallets. Pure: the rows come from listMarketTrades, the memo wallets from walletsWithBotMemo.
// A live display in docs/metrics.md order; `node scripts/count-fans.mjs` is the official count.
import type { TradeRow } from '@horagon/db'
import {
  type AgentCapKind,
  agentCapEra,
  agentCapKind,
  formatAmount,
  type GameActivity,
  type GameMove,
  REFERENCE_AGENT_WALLET,
  type TradeTally,
} from '@horagon/sdk'

/**
 * Every `teamWallets` pubkey of docs/metrics-wallets.json, which is the source: append here when
 * it grows (test/activity.test.ts keeps the two equal). Not read at runtime, because the API runs
 * inside the apps/web Vercel function.
 */
export const TEAM_WALLETS: ReadonlySet<string> = new Set([
  'D6CYaG4YPm52oetuEy5yzXPSWsFv7yCWp2YAHeaodviR',
  'H6kzKfTP6Dq8YQmcGeL2tbNKmRSiXSpB3vpB1cyJ5jgx',
  '4fPyTjxT2haHHg28M4JRqBjVj4n3dTeEKptgFAz7mY9h',
  'AmqWjy4iVqK5RKF97YXawW7ZbGJo1U63bWF6Mo9vi9iQ',
  '32tQ3JDbnnQSqs51BDNzgcy82dW7AKK2EMKDo9ACBnrc',
  'J8npAeSbcmjiYpjQGkw4oLreJFGKRaMCVbMkCRdXi93G',
  'BpVRxrimzWvLcYr5tPDReybKKLJdgiJXXRRCZhn3f3dc',
  'BqwvXe6H4ZgCgg6D2dSDVFkCrN79X8C6ZC6RDXB5soo',
  '9qbjWVkoA4Z9SSieAcBnzG8K4zj8F3M955w7spAjK2XW',
  '9v2ZmruntFtM4HmUFNq3Nn3rpXhV3uh8FmyRWafVbcHN',
  '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z',
])

/** docs/metrics.md bot rule (b), as `BOT_RATE` in scripts/count-fans.mjs. */
export const BOT_RATE = { swaps: 20, seconds: 300 } as const

/** count-fans' rule (b): some 20 of the block times (unix seconds) fall within 300 s. */
export function isRateBot(blockTimesSecs: readonly number[]): boolean {
  const times = [...blockTimesSecs].sort((a, b) => a - b)
  const span = BOT_RATE.swaps - 1
  for (let i = 0; i + span < times.length; i++) {
    if ((times[i + span] as number) - (times[i] as number) < BOT_RATE.seconds) return true
  }
  return false
}

type Bucket = 'agent' | 'fans' | 'others'
/** A bucket's running totals: raw mUSDC as bigint, so the sum is exact; the newest block time. */
interface Sum {
  swaps: number
  wallets: number
  volume: bigint
  last: number | null
}
const empty = (): Sum => ({ swaps: 0, wallets: 0, volume: 0n, last: null })

const secs = (d: Date) => Math.floor(d.getTime() / 1000)

/** docs/metrics.md order: the agent, then team, then bot, then fan. */
function bucketOf(
  wallet: string,
  swaps: TradeRow[],
  memoWallets: ReadonlySet<string>,
  agent: string,
): Bucket {
  if (wallet === agent) return 'agent'
  if (TEAM_WALLETS.has(wallet)) return 'others'
  if (memoWallets.has(wallet) || swaps.some((r) => r.botMemo === true)) return 'others'
  if (isRateBot(swaps.map((r) => secs(r.blockTime)))) return 'others'
  return 'fans'
}

/** The swap directions that spend mUSDC: what the agent counts against its budget. */
const BUYS: ReadonlySet<string> = new Set(['usdcToYes', 'usdcToNo'])

/** The winner market the agent trades, and what its caps depend on: tip-off and the period. */
export interface CapContext {
  market: string
  /** Scheduled tip-off, unix seconds: picks the cap era (AGENT_CAP_ERAS). */
  tipoff: number
  /** The period the game reached (5 and up: overtime, which grows the caps from the pace era). */
  period: number
}

export interface AgentCap {
  cappedAt: number | null
  capKind: AgentCapKind | null
}

/**
 * When the agent reached its per-game cap on `cap.market`, as the agent itself counts (the
 * keeper's walletMarketTotals): its swaps there, and the mUSDC of its buys, against the caps of
 * the game's era for the period reached. Caps only grow and the agent never trades past them,
 * so it was capped from its last swap on when its final totals meet them: `cappedAt` is that
 * swap's block time. Read from totals only, a flat price while the agent sat in its band is
 * never a cap. Null without a context, an era, or a swap.
 */
export function agentCap(
  rows: readonly TradeRow[],
  cap: CapContext | undefined,
  agent: string = REFERENCE_AGENT_WALLET,
): AgentCap {
  const none: AgentCap = { cappedAt: null, capKind: null }
  if (!cap) return none
  const era = agentCapEra(cap.tipoff)
  if (!era) return none
  let swaps = 0
  let spentRaw = 0n
  let last: number | null = null
  for (const r of rows) {
    if (r.wallet !== agent || r.market !== cap.market) continue
    swaps++
    if (BUYS.has(r.direction)) spentRaw += r.usdcAmount
    const t = secs(r.blockTime)
    if (last === null || t > last) last = t
  }
  if (last === null) return none
  const kind = agentCapKind(era, cap.period, { swaps, spentRaw })
  return kind ? { cappedAt: last, capKind: kind } : none
}

/**
 * The game's swaps by class, each wallet classed once in this order: the agent (its wallet
 * exactly, whatever the memo), another listed team wallet, a bot (a `horagon:bot` swap on any
 * market, or 20 swaps on this game within 300 s), then a fan. Team and bots go to `others`.
 * A null `bot_memo` counts as false. With `cap`, the agent's tally says when it reached its
 * per-game cap (agentCap).
 */
export function gameActivity(
  rows: TradeRow[],
  memoWallets: ReadonlySet<string>,
  agent: string = REFERENCE_AGENT_WALLET,
  cap?: CapContext,
): GameActivity {
  const byWallet = new Map<string, TradeRow[]>()
  for (const r of rows) {
    const list = byWallet.get(r.wallet)
    if (list) list.push(r)
    else byWallet.set(r.wallet, [r])
  }
  const sums: Record<Bucket, Sum> = { agent: empty(), fans: empty(), others: empty() }
  const classOf = new Map<string, Bucket>()
  for (const [wallet, list] of byWallet) {
    const bucket = bucketOf(wallet, list, memoWallets, agent)
    classOf.set(wallet, bucket)
    const s = sums[bucket]
    s.wallets++
    for (const r of list) {
      s.swaps++
      s.volume += r.usdcAmount
      const t = secs(r.blockTime)
      if (s.last === null || t > s.last) s.last = t
    }
  }
  const tally = (b: Bucket): TradeTally => ({
    swaps: sums[b].swaps,
    wallets: sums[b].wallets,
    volumeUsdc: formatAmount(sums[b].volume),
  })
  const activity: GameActivity = {
    agent: { ...tally('agent'), wallet: agent, ...agentCap(rows, cap, agent) },
    fans: tally('fans'),
    others: tally('others'),
    lastFanTradeTs: sums.fans.last,
    lastAgentTradeTs: sums.agent.last,
  }
  if (cap) activity.moves = gameMoves(rows, cap.market, classOf)
  return activity
}

const MOVE_BY = { agent: 'agent', fans: 'fan', others: 'other' } as const

/**
 * The game page's ticks (M4): every swap on the winner market, oldest first, with who sent it in
 * the class its wallet took for the tallies. Read from the rows, never from a price change.
 */
function gameMoves(
  rows: readonly TradeRow[],
  market: string,
  classOf: ReadonlyMap<string, Bucket>,
): GameMove[] {
  const moves: GameMove[] = []
  for (const r of rows) {
    const bucket = r.market === market ? classOf.get(r.wallet) : undefined
    if (bucket) moves.push({ ts: secs(r.blockTime), by: MOVE_BY[bucket] })
  }
  return moves.sort((a, b) => a.ts - b.ts)
}
