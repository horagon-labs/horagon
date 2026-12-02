// The fleet-wide gates (docs/fleet-and-proof.md 3.4). The coordinator wraps each strategy's
// `decide`: the strategy always sees the input first (so its memory stays whole), and a call it
// makes then passes every gate or is held (null, logged as `held <reason>`). A call that passes is
// clamped to the pool's depth and the caps left.
//
// Its record of fleet swaps is the agents' own kit ledgers, which the kit writes before each send
// (a dry run's would-be calls included, in its memory ledger): every send that is not seen failing
// counts, as the kit's own caps count it. Rounds run one agent after another, so the next agent's
// gates see every fleet swap of the tick, and a restart keeps the live record (the ledger files).
import {
  type Call,
  type Ledger,
  MIN_SWAP_USDC,
  type Strategy,
  type StrategyInput,
  sendsOf,
  sidePrice,
} from '@horagon/agent-kit'
import { etNight } from '@horagon/sdk'
import type { BotSwap } from './fans'
import { utc } from './utc'

export const GATES = {
  /** Gate 3: no buying the other side of a market within this many seconds of another agent. */
  pingPongSecs: 600,
  /** Gate 4: no fleet swap on a market within this many seconds of a fan's swap there. */
  fanCourtesySecs: 90,
  /**
   * Gate 4b: no fleet swap against the way horagon:bot just pushed a market's price within this
   * many seconds of its swap. The bot's anomaly watch disables a market when the gap to the model
   * grows with no other trade stored within 120 s; this keeps the fleet out of that window.
   */
  botCourtesySecs: 150,
  /** Gate 5: all fleet agents together, per market. */
  gameSwaps: 30,
  gameUsdc: 900,
  /** Gate 6: per agent, per ET night. */
  nightSwaps: 40,
  nightUsdc: 800,
  /** Gate 7: a swap's mUSDC at most this share of the pool's depth (L_eff). */
  depthShare: 0.03,
  /** Gate 7: maxPrice at most the side's price plus this (a 3-point move at most). */
  priceStep: 0.03,
  /** The highest maxPrice the kit takes is under 1. */
  maxPriceCeiling: 0.99,
} as const

export type HoldReason =
  | 'stop-file'
  | 'no-depth'
  | 'market-gap'
  | 'ping-pong'
  | 'fleet-game-cap'
  | 'night-cap'
  | 'fan-read-failed'
  | 'fan-courtesy'
  | 'bot-courtesy'
  | 'clutch-reserve'
  | 'too-small'
  | 'max-price'

export type Gated = { hold: HoldReason; detail?: string } | { call: Call }

/** One fleet swap as the ledgers hold it. */
export interface FleetSwap {
  agent: string
  ts: number
  market: string
  side: 'home' | 'away' | null
  /** mUSDC. */
  usdc: number
}

export interface CoordinatorDeps {
  /** Every fleet agent's kit ledger, by name: the same objects the runners write. */
  ledgers: ReadonlyMap<string, Ledger>
  fans: {
    lastFanSwapAt(gameId: string, market: string, now: number): Promise<number | null>
    lastBotSwap(gameId: string, market: string, now: number): Promise<BotSwap | null>
    clutchActive(gameId: string, market: string): Promise<boolean>
  }
  /** Whether the STOP file is there now. */
  stopped: () => boolean
  /** Gate 2: at most one fleet swap per market in this many seconds. */
  marketGapSecs: number
  log: (line: string) => void
}

const RAW = 1_000_000
const floorUsdc = (n: number) => Math.floor(n * RAW) / RAW

export class Coordinator {
  holds = 0

  constructor(private readonly d: CoordinatorDeps) {}

  /** Every fleet swap that counts (not seen failing), optionally on one market. */
  fleetSwaps(market?: string): FleetSwap[] {
    const out: FleetSwap[] = []
    for (const [agent, ledger] of this.d.ledgers) {
      for (const s of sendsOf(ledger.lines())) {
        if (s.kind !== 'swap' || s.final === 'failed') continue
        if (market !== undefined && s.market !== market) continue
        out.push({
          agent,
          ts: s.ts,
          market: s.market,
          side: s.side,
          usdc: Number(s.amountIn) / RAW,
        })
      }
    }
    return out
  }

  /** The gates, in order, for `agent`'s call on the market of `input`. */
  async gate(agent: string, input: StrategyInput, call: Call): Promise<Gated> {
    const now = input.now
    const market = input.market.pubkey
    // 1. The kill switch: the STOP file holds every agent.
    if (this.d.stopped()) return { hold: 'stop-file' }
    const depth = input.market.liquidityUsdc
    if (depth === null || !(depth > 0)) return { hold: 'no-depth' }
    const onMarket = this.fleetSwaps(market)
    // 2. Market spacing: one fleet swap per market per gap, whichever agent sent it.
    const newest = onMarket.reduce<number | null>(
      (m, s) => (m === null || s.ts > m ? s.ts : m),
      null,
    )
    if (newest !== null && now - newest < this.d.marketGapSecs) {
      return { hold: 'market-gap', detail: `last fleet swap ${now - newest} s ago` }
    }
    // 3. No ping-pong: not the other side of another agent's buy within 600 s.
    const against = onMarket.find(
      (s) =>
        s.agent !== agent &&
        s.side !== null &&
        s.side !== call.side &&
        now - s.ts < GATES.pingPongSecs,
    )
    if (against) {
      return {
        hold: 'ping-pong',
        detail: `${against.agent} bought ${against.side} ${now - against.ts} s ago`,
      }
    }
    // 5. The fleet's cap per market.
    const gameSpent = onMarket.reduce((s, x) => s + x.usdc, 0)
    if (onMarket.length >= GATES.gameSwaps || GATES.gameUsdc - gameSpent < MIN_SWAP_USDC) {
      return {
        hold: 'fleet-game-cap',
        detail: `${onMarket.length} swaps, ${floorUsdc(gameSpent)} mUSDC`,
      }
    }
    // 6. The agent's cap per ET night (the night of each send's time).
    const night = etNight(now)
    const mine = this.fleetSwaps().filter((s) => s.agent === agent && etNight(s.ts) === night)
    const nightSpent = mine.reduce((s, x) => s + x.usdc, 0)
    if (mine.length >= GATES.nightSwaps || GATES.nightUsdc - nightSpent < MIN_SWAP_USDC) {
      return {
        hold: 'night-cap',
        detail: `${mine.length} swaps, ${floorUsdc(nightSpent)} mUSDC on ${night}`,
      }
    }
    // 4 and 4b. Fan and bot courtesy, last: the gates that read the network (one cached read).
    let fanAt: number | null
    let bot: BotSwap | null
    let clutch: boolean
    try {
      fanAt = await this.d.fans.lastFanSwapAt(input.game.id, market, now)
      bot = await this.d.fans.lastBotSwap(input.game.id, market, now)
      clutch = await this.d.fans.clutchActive(input.game.id, market)
    } catch (err) {
      return { hold: 'fan-read-failed', detail: (err as Error).message }
    }
    if (fanAt !== null && now - fanAt < GATES.fanCourtesySecs) {
      return { hold: 'fan-courtesy', detail: `a fan swapped ${now - fanAt} s ago` }
    }
    if (bot !== null && bot.side !== call.side && now - bot.ts < GATES.botCourtesySecs) {
      return {
        hold: 'bot-courtesy',
        detail: `horagon:bot pushed ${bot.side ?? 'the price'} ${now - bot.ts} s ago`,
      }
    }
    // 4c. Not while the Clutch Window's team reserve is in the pool: team agent against team money.
    if (clutch) return { hold: 'clutch-reserve' }
    // 7. The clamp: depth share, the caps left, and a 3-point price step at most.
    const usdc = floorUsdc(
      Math.min(
        call.usdc,
        depth * GATES.depthShare,
        GATES.gameUsdc - gameSpent,
        GATES.nightUsdc - nightSpent,
      ),
    )
    if (usdc < MIN_SWAP_USDC) {
      return {
        hold: 'too-small',
        detail: `${usdc} mUSDC after the clamp (depth ${floorUsdc(depth)})`,
      }
    }
    const price = sidePrice(call.side, input.market.homePrice)
    const maxPrice =
      Math.round(
        Math.min(call.maxPrice ?? 1, price + GATES.priceStep, GATES.maxPriceCeiling) * 10_000,
      ) / 10_000
    if (!(maxPrice > price)) {
      return { hold: 'max-price', detail: `max ${maxPrice} at a price of ${price.toFixed(3)}` }
    }
    return { call: { ...call, usdc, maxPrice } }
  }

  /** The strategy as the kit runner takes it: the strategy first, then the gates. */
  wrap(agent: string, strategy: Strategy): Strategy {
    return {
      name: agent,
      decide: async (input) => {
        const call = await strategy.decide(input)
        if (!call) return null
        const gated = await this.gate(agent, input, call)
        if ('call' in gated) return gated.call
        this.holds++
        if (this.shouldLog(agent, input.market.pubkey, gated.hold, input.now)) {
          this.d.log(
            `${utc(input.now)} [${agent}] ${input.game.away}@${input.game.home} held ${gated.hold}${gated.detail ? ` (${gated.detail})` : ''}: ${call.side} ${call.usdc} mUSDC, ${call.reason}`,
          )
        }
        return null
      },
    }
  }

  /** The last hold logged per agent and market: a repeat of it is logged once per 5 min. */
  private readonly logged = new Map<string, { hold: HoldReason; at: number }>()

  private shouldLog(agent: string, market: string, hold: HoldReason, now: number): boolean {
    for (const [k, v] of this.logged) if (now - v.at >= HOLD_LOG_SECS) this.logged.delete(k)
    const key = `${agent} ${market}`
    if (this.logged.get(key)?.hold === hold) return false
    this.logged.set(key, { hold, at: now })
    return true
  }
}

/** A hold repeated on the same agent and market is logged again after this many seconds. */
export const HOLD_LOG_SECS = 300
