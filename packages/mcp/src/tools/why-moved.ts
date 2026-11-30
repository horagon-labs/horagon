// Why the price moved: each change in the indexed price line, next to the swaps the chain
// recorded in that stretch and the wallet that signed each one, the game at that moment and the
// model then. The price line comes from the API's /history; who traded comes from the chain.
import { decodeMarketAccount, formatAmount, HoragonError } from '@horagon/sdk'
import { PublicKey } from '@solana/web3.js'
import { type ChainSwap, marketSwaps } from '../chain'
import { classifyWallets, type WalletClass } from '../classify'
import type { Deps } from '../deps'
import { AGENT_DISCLOSURE, AGENT_NAME, gameClock, PLAY_MONEY, pct, pts, utc } from '../format'
import { matchup, scoreLine, toolResult, winnerMarket } from './common'

export const WHY_MOVED_DESCRIPTION =
  'Explain why a Horagon market price moved (play money on Solana devnet). For each change in the indexed price line it lists the swaps the chain recorded in that stretch, the wallet that signed each one and its class (the Reference agent (horagon:bot), a fan, or another wallet), the game score, period and clock then, and the model chance then. It says plainly when the reference agent caused a move. Wallets are read on chain through the RPC, not taken from the API. Read-only. Optional from/to: ISO 8601 UTC times or unix seconds.'

/** A price change smaller than this is the same price (float noise in the index). */
const SAME_PRICE = 1e-6
/** Block times and the 5 s index clock can disagree by a second or two. */
const SLACK_SECS = 2

export type MoveBy = WalletClass | 'mixed' | 'unattributed'

/** What a swap did, in the game's own team names. */
function action(direction: string, home: string, away: string, amount: bigint): string {
  const usdc = `${(Number(amount) / 1e6).toFixed(2)} mUSDC`
  const shares = `${(Number(amount) / 1e6).toFixed(2)} shares`
  switch (direction) {
    case 'usdcToYes':
      return `bought ${home} for ${usdc}`
    case 'usdcToNo':
      return `bought ${away} for ${usdc}`
    case 'yesToUsdc':
      return `sold ${shares} of ${home}`
    case 'noToUsdc':
      return `sold ${shares} of ${away}`
    case 'yesToNo':
      return `switched ${shares} from ${home} to ${away}`
    default:
      return `switched ${shares} from ${away} to ${home}`
  }
}

function toSecs(v: string | number | undefined): number | undefined {
  if (v === undefined) return undefined
  if (typeof v === 'number') return v
  if (/^\d+$/.test(v)) return Number(v)
  const t = Date.parse(v)
  if (Number.isNaN(t)) throw new HoragonError('INVALID_INPUT', `not a time: ${v}`)
  return Math.floor(t / 1000)
}

/**
 * The fan line. Wallets are classed from this game's swaps only, so a wallet that the official
 * count (docs/metrics.md, bot rules read on every counted market) calls a bot can look like a fan
 * here: when this read finds more fan swaps than the API's tally for the game, the line says so.
 */
export function fanSentence(
  read: { swaps: number; wallets: number },
  apiFanSwaps: number,
): { text: string; caveat: string | null } {
  if (read.swaps === 0) return { text: 'No fan traded in this window.', caveat: null }
  const caveat =
    read.swaps > apiFanSwaps
      ? `these wallets are classed from this game's swaps alone; the API's official tally, which reads the bot rules on every market, counts ${apiFanSwaps} fan swaps on this game, so some of them count as bots there`
      : null
  return {
    text: `Fans sent ${read.swaps} swaps from ${read.wallets} wallets in this window${caveat ? `, by this game's swaps alone: ${caveat}` : ''}.`,
    caveat,
  }
}

export interface WhyMovedInput {
  gameId: string
  from?: string | number | undefined
  to?: string | number | undefined
}

export async function whyDidPriceMove(
  deps: Deps,
  input: WhyMovedInput,
  onProgress?: (done: number, total: number) => void,
) {
  const [game, history] = await Promise.all([
    deps.api.game(input.gameId),
    deps.api.history(input.gameId),
  ])
  const m = winnerMarket(game)
  const marketKey = new PublicKey(m.pubkey)
  const info = await deps.rpc.getAccountInfo(marketKey, 'confirmed')
  if (!info) throw new HoragonError('NOT_FOUND', `market ${m.pubkey} not found on chain`)
  const acct = decodeMarketAccount(info)
  const fromIn = toSecs(input.from)
  const toIn = toSecs(input.to)
  // With a window, only its transactions are read (a public RPC reads about one a second).
  const chain = await marketSwaps(deps.rpc, marketKey, acct.collateralMint.toBase58(), {
    ...(fromIn === undefined ? {} : { from: fromIn - 60 }),
    ...(toIn === undefined ? {} : { to: toIn + 60 }),
    ...(onProgress ? { onProgress } : {}),
    ...(deps.chainPace ?? {}),
  })
  const classes = classifyWallets(chain.swaps)

  const prices = history.prices.filter((p) => p.market === m.pubkey).sort((a, b) => a.ts - b.ts)
  const snaps = [...history.snapshots].sort((a, b) => a.ts - b.ts)
  const from = fromIn ?? prices[0]?.ts ?? 0
  const to = toIn ?? prices.at(-1)?.ts ?? deps.now()
  if (to < from) throw new HoragonError('INVALID_INPUT', '`to` is before `from`')

  const stateAt = (ts: number) => {
    const s = snaps.filter((x) => x.ts <= ts).at(-1)
    return s
      ? {
          score: { home: s.homeScore, away: s.awayScore },
          clock: gameClock(s.period, s.clockSecs),
          period: s.period,
          clockSecs: s.clockSecs,
          modelHomeChance: s.modelProb,
        }
      : { score: null, clock: 'pre-game', period: 0, clockSecs: null, modelHomeChance: null }
  }

  const used = new Set<ChainSwap>()
  const moves: Array<{
    from: string | null
    to: string | null
    fromTs: number
    toTs: number
    homeChanceBefore: number
    homeChanceAfter: number
    deltaPts: number
    by: MoveBy
    agentCaused: boolean
    towardModel: boolean | null
    game: ReturnType<typeof stateAt>
    swaps: Array<Record<string, unknown>>
  }> = []
  for (let i = 1; i < prices.length; i++) {
    const a = prices[i - 1] as (typeof prices)[number]
    const b = prices[i] as (typeof prices)[number]
    if (Math.abs(b.price - a.price) < SAME_PRICE) continue
    if (b.ts < from || a.ts > to) continue
    const inside = chain.swaps.filter(
      (s) => !used.has(s) && s.blockTime > a.ts - SLACK_SECS && s.blockTime <= b.ts + SLACK_SECS,
    )
    for (const s of inside) used.add(s)
    const kinds = new Set(inside.map((s) => classes.get(s.wallet) as WalletClass))
    const by: MoveBy =
      kinds.size === 0 ? 'unattributed' : kinds.size === 1 ? ([...kinds][0] as MoveBy) : 'mixed'
    const state = stateAt(b.ts)
    const model = state.modelHomeChance
    moves.push({
      from: utc(a.ts),
      to: utc(b.ts),
      fromTs: a.ts,
      toTs: b.ts,
      homeChanceBefore: a.price,
      homeChanceAfter: b.price,
      deltaPts: Math.round((b.price - a.price) * 1000) / 10,
      by,
      agentCaused: by === 'agent',
      towardModel: model === null ? null : Math.abs(b.price - model) < Math.abs(a.price - model),
      game: state,
      swaps: inside.map((s) => ({
        signature: s.signature,
        blockTime: utc(s.blockTime),
        wallet: s.wallet,
        class: classes.get(s.wallet),
        label: classes.get(s.wallet) === 'agent' ? AGENT_NAME : classes.get(s.wallet),
        action: action(s.direction, game.home, game.away, s.amountInRaw),
        direction: s.direction,
        amountIn: formatAmount(s.amountInRaw),
        usdcChange: formatAmount(s.usdcDeltaRaw),
        botMemo: s.botMemo,
      })),
    })
  }

  const windowSwaps = chain.swaps.filter(
    (s) => s.blockTime >= from - SLACK_SECS && s.blockTime <= to,
  )
  const tally = (c: WalletClass) => {
    const list = windowSwaps.filter((s) => classes.get(s.wallet) === c)
    return { swaps: list.length, wallets: new Set(list.map((s) => s.wallet)).size }
  }
  const byClass = { agent: tally('agent'), fan: tally('fan'), other: tally('other') }
  const count = (by: MoveBy) => moves.filter((x) => x.by === by).length
  const net = (by: MoveBy) =>
    Math.round(moves.filter((x) => x.by === by).reduce((n, x) => n + x.deltaPts, 0) * 10) / 10
  const lastAgent = chain.swaps.filter((s) => classes.get(s.wallet) === 'agent').at(-1)
  const lastPrice = prices.at(-1)
  // Only a read that runs to the market's last transaction can say nobody traded since.
  const stoodStill =
    toIn === undefined &&
    lastAgent &&
    lastPrice &&
    !chain.swaps.some((s) => s.blockTime > lastAgent.blockTime)
      ? {
          since: utc(lastAgent.blockTime),
          game: stateAt(lastAgent.blockTime),
          homeChance: lastPrice.price,
        }
      : null

  const api = game.activity
  const fans = fanSentence(byClass.fan, api.fans.swaps)
  const whole = toIn === undefined && fromIn === undefined
  const readTally = whole
    ? {
        label: 'the whole market',
        agent: chain.swaps.filter((s) => classes.get(s.wallet) === 'agent').length,
        fan: chain.swaps.filter((s) => classes.get(s.wallet) === 'fan').length,
        other: chain.swaps.filter((s) => classes.get(s.wallet) === 'other').length,
      }
    : {
        label: `the ${windowSwaps.length} swaps of the window`,
        agent: byClass.agent.swaps,
        fan: byClass.fan.swaps,
        other: byClass.other.swaps,
      }
  const lines = [
    `${game.id} ${matchup(game)}: ${scoreLine(game)}. Prices are the chance ${game.home} wins.`,
    `Window ${utc(from)} to ${utc(to)}: ${moves.length} price moves, ${windowSwaps.length} swaps read on chain (${chain.transactions} transactions on the market).`,
    `${AGENT_NAME} caused ${count('agent')} of ${moves.length} moves (net ${net('agent').toFixed(1)} pts); fans ${count('fan')}; other wallets ${count('other')}; mixed ${count('mixed')}; no swap found ${count('unattributed')}.`,
    fans.text,
  ]
  const biggest = [...moves].sort((x, y) => Math.abs(y.deltaPts) - Math.abs(x.deltaPts)).slice(0, 5)
  if (biggest.length > 0) lines.push('Largest moves:')
  for (const x of biggest) {
    const who =
      x.by === 'agent'
        ? `${AGENT_NAME} ${x.swaps.map((s) => s.action).join(', ')}`
        : x.by === 'unattributed'
          ? 'no swap found on chain in this stretch'
          : `${x.by} wallets: ${x.swaps.map((s) => `${s.label} ${s.action}`).join(', ')}`
    const score = x.game.score
      ? `${game.away} ${x.game.score.away}-${x.game.score.home} ${game.home}`
      : ''
    lines.push(
      `- ${x.to} ${x.game.clock} ${score}: ${pct(x.homeChanceBefore)} -> ${pct(x.homeChanceAfter)} (${pts(x.deltaPts / 100)}), model ${pct(x.game.modelHomeChance)}${x.towardModel === null ? '' : x.towardModel ? ', toward the model' : ', away from the model'}. ${who}.`,
    )
  }
  if (stoodStill) {
    lines.push(
      `After the last swap by the ${AGENT_NAME} at ${stoodStill.since} (${stoodStill.game.clock}) no wallet has traded, so the price has stood still at ${pct(stoodStill.homeChance)} since.`,
    )
  }
  lines.push(
    `API tally for comparison: agent ${api.agent.swaps} swaps, fans ${api.fans.swaps}, others ${api.others.swaps}; read on chain (${readTally.label}): agent ${readTally.agent}, fans ${readTally.fan}, others ${readTally.other}.`,
    AGENT_DISCLOSURE,
    PLAY_MONEY,
  )

  return toolResult(lines.join('\n'), {
    gameId: game.id,
    matchup: matchup(game),
    market: m.pubkey,
    window: { from: utc(from), to: utc(to) },
    moves,
    summary: {
      moves: moves.length,
      byAgent: count('agent'),
      byFans: count('fan'),
      byOthers: count('other'),
      mixed: count('mixed'),
      unattributed: count('unattributed'),
      netPtsByAgent: net('agent'),
      swapsInWindow: byClass,
      fanCaveat: fans.caveat,
    },
    stoodStill,
    chain: {
      transactions: chain.transactions,
      swaps: chain.swaps.length,
      unreadable: chain.unreadable,
      swapsNotMatchedToAMove: windowSwaps.filter((s) => !used.has(s)).map((s) => s.signature),
    },
    apiActivity: api,
    disclosure: AGENT_DISCLOSURE,
    notice: PLAY_MONEY,
  })
}
