// Replay: a strategy over recorded games, offline, with the runner's own guards and caps. It
// steps through each game every `interval` seconds, shows the model and the price as they were,
// and prints each call. It ignores the call's own price impact (the recorded price never moves
// for it) and shows no profit or loss: it is for seeing when and why a strategy calls.
//
// The recorded prices were moved by the reference agent's (horagon:bot) swaps: on these games
// no other wallet traded.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { gameClock, regulationSecsLeft } from './clock'
import { MIN_SWAP_USDC, type RunConfig } from './config'
import { frameSkip } from './guards'
import { marketTotals, memoryLedger } from './ledger'
import { sidePrice } from './size'
import { CallSchema, type Strategy, type StrategyInput } from './strategy'

const Int = z.number().int()
const Prob = z.number().min(0).max(1)

/** horagon.agent-sim.v1, the recorded-game format (the kit reads it with its own schema). */
export const RecordedGameSchema = z.strictObject({
  schema: z.literal('horagon.agent-sim.v1'),
  gameId: z.string().min(1),
  gameDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  home: z.string().min(1),
  away: z.string().min(1),
  tipoff: Int,
  finalTs: Int.nullable(),
  market: z.strictObject({
    pubkey: z.string().min(1),
    startTs: Int,
    endTs: Int,
    initialPriceBps: Int.min(1).max(9_999),
    seedUsdc: z.number().positive(),
  }),
  /** [ts, period, clockSecs, modelProb]. */
  snapshots: z.array(z.tuple([Int, Int.min(0), Int.min(0).nullable(), Prob.nullable()])),
  /** [ts, YES price]: the first point, then every change. */
  prices: z.array(z.tuple([Int, Prob])),
  fanTrades: z.array(
    z.strictObject({
      ts: Int,
      direction: z.enum(['usdcToYes', 'usdcToNo']),
      amountUsdc: z.number().positive(),
    }),
  ),
  activity: z.strictObject({
    agentSwaps: Int.min(0),
    agentVolumeUsdc: z.number().min(0),
    fanSwaps: Int.min(0),
    fanVolumeUsdc: z.number().min(0),
    lastAgentTradeTs: Int.nullable(),
    lastFanTradeTs: Int.nullable(),
  }),
  fetchedAt: Int,
})
export type RecordedGame = z.infer<typeof RecordedGameSchema>

/** The recorded games shipped with the kit. */
export const BUNDLED_FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url))

export function loadRecordedGames(dir: string = BUNDLED_FIXTURES): RecordedGame[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
  if (files.length === 0) throw new Error(`No recorded games (*.json) in ${dir}`)
  return files.map((f) => {
    const parsed = RecordedGameSchema.safeParse(JSON.parse(readFileSync(join(dir, f), 'utf8')))
    if (!parsed.success) throw new Error(`${f} is not a horagon.agent-sim.v1 recorded game`)
    return parsed.data
  })
}

export interface ReplayCall {
  ts: number
  clock: string
  side: 'home' | 'away'
  /** mUSDC, after the caps. */
  usdc: number
  /** The side's recorded price when it called. */
  price: number
  reason: string
}

export interface ReplayGame {
  gameId: string
  label: string
  calls: ReplayCall[]
  totalUsdc: number
}

const RAW = 1_000_000

/** The newest entry at or before `t` of a list sorted by time. */
function at<T extends readonly [number, ...unknown[]]>(list: readonly T[], t: number): T | null {
  let found: T | null = null
  for (const x of list) {
    if (x[0] > t) break
    found = x
  }
  return found
}

export async function replayGame(
  game: RecordedGame,
  strategy: Strategy,
  config: RunConfig,
): Promise<ReplayGame> {
  const ledger = memoryLedger()
  const caps = config.caps
  const snaps = [...game.snapshots].sort((a, b) => a[0] - b[0])
  const prices = [...game.prices].sort((a, b) => a[0] - b[0])
  const calls: ReplayCall[] = []
  const first = snaps[0]?.[0]
  const last = game.finalTs ?? snaps.at(-1)?.[0]
  if (first === undefined || last === undefined) {
    return { gameId: game.gameId, label: `${game.away}@${game.home}`, calls, totalUsdc: 0 }
  }
  let homeShares = 0
  let awayShares = 0
  let n = 0
  for (let t = first; t <= last; t += config.intervalSecs) {
    const snap = at(snaps, t)
    if (!snap) continue
    const [snapTs, period, clockSecs, model] = snap
    const price = at(prices, t)?.[1] ?? null
    const final = game.finalTs !== null && t >= game.finalTs
    const totals = marketTotals(ledger.lines(), game.market.pubkey)
    const left = {
      usdc: caps.perGame - Number(totals.spentRaw) / RAW,
      swaps: caps.swapsPerGame - totals.swaps,
    }
    const frame = {
      now: t,
      gameStatus: final ? 'final' : t >= game.tipoff ? 'live' : 'scheduled',
      tipoff: game.tipoff,
      period,
      clockSecs,
      marketStatus: final ? 'halted' : 'open',
      marketClosed: t >= game.market.endTs,
      endTs: game.market.endTs,
      homePrice: price,
      model,
      modelAgeSecs: t - snapTs,
      lastOwnSwapAt: totals.lastSwapAt,
      usdcLeft: left.usdc,
      swapsLeft: left.swaps,
    }
    if (frameSkip(frame)) continue
    const homePrice = price as number
    const input: StrategyInput = {
      now: t,
      game: {
        id: game.gameId,
        league: 'NBA',
        home: game.home,
        away: game.away,
        status: 'live',
        period,
        clockSecs,
        homeScore: 0,
        awayScore: 0,
        tipoff: game.tipoff,
      },
      market: {
        pubkey: game.market.pubkey,
        endTs: game.market.endTs,
        homePrice,
        liquidityUsdc: null,
      },
      model: { home: model, ageSecs: t - snapTs },
      timeLeft: {
        marketSecs: game.market.endTs - t,
        gameSecs: regulationSecsLeft(period, clockSecs),
      },
      position: {
        homeShares,
        awayShares,
        spentUsdc: Number(totals.spentRaw) / RAW,
        swaps: totals.swaps,
        lastSwapAt: totals.lastSwapAt,
      },
      caps: { usdcLeft: left.usdc, swapsLeft: left.swaps, perSwapMax: caps.perSwap },
    }
    const parsed = CallSchema.safeParse(await strategy.decide(input))
    if (!parsed.success) continue
    const call = parsed.data
    const usdc = Math.floor(Math.min(call.usdc, caps.perSwap, left.usdc) * RAW) / RAW
    if (usdc < MIN_SWAP_USDC) continue
    const mine = sidePrice(call.side, homePrice)
    // No pool here: maxPrice is checked against the recorded price, before any impact.
    if (call.maxPrice !== undefined && mine > call.maxPrice) continue
    ledger.append({
      type: 'send',
      ts: t,
      kind: 'swap',
      gameId: game.gameId,
      market: game.market.pubkey,
      side: call.side,
      amountIn: String(Math.round(usdc * RAW)),
      sig: `replay-${++n}`,
      status: 'sending',
    })
    // Shares at the recorded price after the 2% fee, ignoring the swap's own impact.
    const shares = (usdc * 0.98) / Math.max(mine, 1e-6)
    if (call.side === 'home') homeShares += shares
    else awayShares += shares
    calls.push({
      ts: t,
      clock: gameClock(period, clockSecs),
      side: call.side,
      usdc,
      price: mine,
      reason: call.reason,
    })
  }
  const totalUsdc = Math.round(calls.reduce((s, c) => s + c.usdc, 0) * RAW) / RAW
  return { gameId: game.gameId, label: `${game.away}@${game.home}`, calls, totalUsdc }
}

export async function replay(
  games: readonly RecordedGame[],
  strategy: Strategy,
  config: RunConfig,
  log: (line: string) => void,
): Promise<ReplayGame[]> {
  const out: ReplayGame[] = []
  for (const g of games) {
    const r = await replayGame(g, strategy, config)
    log(`${r.gameId} ${r.label} (${g.gameDate} ET)`)
    for (const c of r.calls) {
      log(
        `  ${c.clock}  ${c.side} ${c.usdc} mUSDC, ${c.side} price ${c.price.toFixed(3)}: ${c.reason}`,
      )
    }
    log(`  ${r.calls.length} calls, ${r.totalUsdc} mUSDC`)
    out.push(r)
  }
  const calls = out.reduce((s, r) => s + r.calls.length, 0)
  const usdc = Math.round(out.reduce((s, r) => s + r.totalUsdc, 0) * RAW) / RAW
  log(`${out.length} games, ${calls} calls, ${usdc} mUSDC.`)
  log(
    'Replay ignores the price impact of its own calls and shows no profit or loss. The recorded prices were moved by the reference agent (horagon:bot); these files record no fan trade.',
  )
  return out
}
