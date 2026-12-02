// Who traded a game (R2b), for the game page: the reference agent, fans, and other team or bot
// wallets, with the outside agents (packages/agent-kit) picked out of the bots. Pure: the rows
// come from listMarketTrades, the memo wallets from walletsWithBotMemo, the agent names from
// walletAgentNames. A live display in docs/metrics.md order; `node scripts/count-fans.mjs` is the
// official count.
import type { TradeRow } from '@horagon/db'
import {
  type AgentCapKind,
  agentCapEra,
  agentCapKind,
  type CounterpartyKind,
  formatAmount,
  GAME_MOVES_MAX,
  type GameActivity,
  type GameMove,
  type OutsideAgents,
  REFERENCE_AGENT_WALLET,
  type TradeTally,
} from '@horagon/sdk'
import { FLEET_WALLETS, TEAM_WALLETS } from './team-wallets'

// The team list comes from docs/metrics-wallets.json itself (team-wallets.ts): appending a wallet
// there is the only step.
export { TEAM_WALLETS } from './team-wallets'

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

function byWalletOf(rows: readonly TradeRow[]): Map<string, TradeRow[]> {
  const byWallet = new Map<string, TradeRow[]>()
  for (const r of rows) {
    const list = byWallet.get(r.wallet)
    if (list) list.push(r)
    else byWallet.set(r.wallet, [r])
  }
  return byWallet
}

/**
 * Who sent a wallet's swaps on this game, in this order: the reference agent (its wallet
 * exactly), another team wallet (named only when it is a fleet agent), an outside agent (a wallet that named itself with an
 * `agent:<name>` memo, beside the `horagon:bot` memo), another bot, then a fan. Whatever its
 * memo, the reference agent or a team wallet is never an outside agent. `swaps` is the wallet's
 * swaps on this game (bot rule (b)).
 */
export function counterpartyOf(
  wallet: string,
  swaps: readonly TradeRow[],
  memoWallets: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
  agent: string = REFERENCE_AGENT_WALLET,
): { kind: CounterpartyKind; name: string | null } {
  if (wallet === agent) return { kind: 'reference-agent', name: null }
  // A fleet agent (docs/fleet-wallets.json) is team, shown with the name its memo carries.
  if (TEAM_WALLETS.has(wallet)) {
    return {
      kind: 'team',
      name: FLEET_WALLETS.has(wallet) ? (names.get(wallet) ?? null) : null,
    }
  }
  const name = names.get(wallet)
  if (name !== undefined) return { kind: 'outside-agent', name }
  const bucket = bucketOf(wallet, [...swaps], memoWallets, agent)
  return { kind: bucket === 'fans' ? 'fan' : 'bot', name: null }
}

/**
 * The game's swaps by class, each wallet classed once in this order: the agent (its wallet
 * exactly, whatever the memo), another listed team wallet, a bot (a `horagon:bot` swap on any
 * market, or 20 swaps on this game within 300 s), then a fan. Team and bots go to `others`.
 * A null `bot_memo` counts as false. With `cap`, the agent's tally says when it reached its
 * per-game cap (agentCap). With `names` (walletAgentNames), `outsideAgents` picks out the wallets
 * of `others` that named themselves: a part of `others`, never counted a second time, and never
 * the agent or a team wallet. It is absent when no outside agent traded the game.
 */
export function gameActivity(
  rows: TradeRow[],
  memoWallets: ReadonlySet<string>,
  agent: string = REFERENCE_AGENT_WALLET,
  cap?: CapContext,
  names?: ReadonlyMap<string, string>,
): GameActivity {
  const byWallet = byWalletOf(rows)
  const sums: Record<Bucket, Sum> = { agent: empty(), fans: empty(), others: empty() }
  const outside = empty()
  const agents: OutsideAgents['agents'] = []
  const classOf = new Map<string, Bucket>()
  for (const [wallet, list] of byWallet) {
    const bucket = bucketOf(wallet, list, memoWallets, agent)
    classOf.set(wallet, bucket)
    const s = sums[bucket]
    s.wallets++
    const name = names?.get(wallet)
    const named = bucket === 'others' && name !== undefined && !TEAM_WALLETS.has(wallet)
    const mine = empty()
    for (const r of list) {
      s.swaps++
      s.volume += r.usdcAmount
      const t = secs(r.blockTime)
      if (s.last === null || t > s.last) s.last = t
      if (named) {
        mine.swaps++
        mine.volume += r.usdcAmount
        if (mine.last === null || t > mine.last) mine.last = t
      }
    }
    if (named && mine.last !== null) {
      outside.wallets++
      outside.swaps += mine.swaps
      outside.volume += mine.volume
      agents.push({
        name: name as string,
        wallet,
        swaps: mine.swaps,
        volumeUsdc: formatAmount(mine.volume),
        lastTs: mine.last,
      })
    }
  }
  // Newest first, then by wallet: a stable order for the display.
  agents.sort((a, b) => b.lastTs - a.lastTs || (a.wallet < b.wallet ? -1 : 1))
  const tally = (b: Bucket): TradeTally => ({
    swaps: sums[b].swaps,
    wallets: sums[b].wallets,
    volumeUsdc: formatAmount(sums[b].volume),
  })
  const activity: GameActivity = {
    agent: { ...tally('agent'), wallet: agent, ...agentCap(rows, cap, agent) },
    fans: tally('fans'),
    others: tally('others'),
    // Absent when no outside agent traded the game: the field stays out of older displays' way.
    ...(agents.length > 0
      ? {
          outsideAgents: {
            swaps: outside.swaps,
            wallets: outside.wallets,
            volumeUsdc: formatAmount(outside.volume),
            agents,
          },
        }
      : {}),
    lastFanTradeTs: sums.fans.last,
    lastAgentTradeTs: sums.agent.last,
  }
  if (cap) {
    const all = gameMoves(rows, cap.market, classOf)
    const omitted = all.length - GAME_MOVES_MAX
    activity.moves = omitted > 0 ? all.slice(omitted) : all
    if (omitted > 0) activity.movesOmitted = omitted
  }
  return activity
}

const MOVE_BY = { agent: 'agent', fans: 'fan', others: 'other' } as const

/**
 * The game page's ticks (M4): every swap on the winner market, oldest first, with who sent it in
 * the class its wallet took for the tallies. Read from the rows, never from a price change. The
 * answer keeps the newest GAME_MOVES_MAX of them (gameActivity).
 */
function gameMoves(
  rows: readonly TradeRow[],
  market: string,
  classOf: ReadonlyMap<string, Bucket>,
): GameMove[] {
  const moves: GameMove[] = []
  for (const r of rows) {
    const bucket = r.market === market ? classOf.get(r.wallet) : undefined
    if (!bucket) continue
    // A fleet agent's move stays `other` (its tally class) and is marked as Horagon's.
    const fleet = bucket === 'others' && FLEET_WALLETS.has(r.wallet)
    moves.push({ ts: secs(r.blockTime), by: MOVE_BY[bucket], ...(fleet ? { fleet: true } : {}) })
  }
  return moves.sort((a, b) => a.ts - b.ts)
}
