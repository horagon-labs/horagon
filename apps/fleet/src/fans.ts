// Courtesy reads (gates 4 and 4b of docs/fleet-and-proof.md 3.4): the newest swaps of a live game,
// as the API classes them (`by.kind`). Gate 4 waits after a fan; gate 4b waits after horagon:bot
// (the reference agent) before trading against the way it just moved the price. A fleet wallet is
// a team wallet there, never a fan, so the fleet never holds itself off; both gates read the same
// response, cached 10 s by the shared API cache. A page of swaps that is full and lies wholly inside
// the courtesy window may have cut an older fan or bot swap off, so it holds (it throws) instead of
// passing. Gate 4c: no fleet swap while the Clutch Window's team reserve is in the pool
// (docs/clutch-window.md), so a team agent never trades against team liquidity. It reads the chain
// (the attestor's LpPosition on the market, at confirmed) as well as the API, whose row reads
// `pending` (shown as no clutch) from before the deposit is sent until it is confirmed and re-read.
import { decodeLpPosition, type HoragonClient, lpPositionAddress } from '@horagon/sdk'
import { type Connection, PublicKey } from '@solana/web3.js'
import { GATES } from './coordinator'

/** The newest swaps read per game. */
export const FAN_SWAPS_LIMIT = 100

/** The widest courtesy window: a full page must reach back past it. */
const COURTESY_SECS = Math.max(GATES.fanCourtesySecs, GATES.botCourtesySecs)

/** Whether a team reserve is in pm-AMM market `market` now. Throws when the read fails. */
export type ReserveRead = (market: string) => Promise<boolean>

/**
 * The chain read of gate 4c: whether the attestor's LpPosition ["lp", market, attestor] exists with
 * shares > 0, at confirmed, uncached.
 */
export function attestorReserve(
  connection: Pick<Connection, 'getMultipleAccountsInfo'>,
  attestor: PublicKey,
): ReserveRead {
  return async (market) => {
    const pda = lpPositionAddress(new PublicKey(market), attestor)
    const [info] = await connection.getMultipleAccountsInfo([pda], { commitment: 'confirmed' })
    if (!info) return false
    return decodeLpPosition(info.data).shares > 0n
  }
}

/** Which way a swap pushed the home price: buying home, or selling away, pushes it up. */
const PUSH: Record<string, 'home' | 'away'> = {
  usdcToYes: 'home',
  noToYes: 'home',
  noToUsdc: 'home',
  usdcToNo: 'away',
  yesToNo: 'away',
  yesToUsdc: 'away',
}

export interface BotSwap {
  /** Unix seconds. */
  ts: number
  /** The side its swap pushed the price toward; null for a direction not known here. */
  side: 'home' | 'away' | null
}

export class FanWatch {
  constructor(
    private readonly api: { games: Pick<HoragonClient['games'], 'swaps' | 'get'> },
    private readonly reserve: ReserveRead | null = null,
  ) {}

  private async newest(gameId: string, market: string, kind: string, now: number) {
    const { swaps } = await this.api.games.swaps(gameId, { limit: FAN_SWAPS_LIMIT })
    if (swaps.length >= FAN_SWAPS_LIMIT) {
      const oldest = Math.min(...swaps.map((s) => s.ts))
      if (oldest > now - COURTESY_SECS) {
        throw new Error(
          `the newest ${FAN_SWAPS_LIMIT} swaps all fall within ${COURTESY_SECS} s; an older fan or bot swap may be cut off`,
        )
      }
    }
    let last: (typeof swaps)[number] | null = null
    for (const s of swaps) {
      if (s.market === market && s.by.kind === kind && (last === null || s.ts > last.ts)) last = s
    }
    return last
  }

  /** The newest fan swap on `market` of game `gameId` (unix seconds), or null. Throws when the read fails. */
  async lastFanSwapAt(gameId: string, market: string, now: number): Promise<number | null> {
    return (await this.newest(gameId, market, 'fan', now))?.ts ?? null
  }

  /**
   * Whether the Clutch Window's team reserve is in the pool of `market` (game `gameId`) now: the
   * chain read when one is set, then the API's `active` state. Throws when a read fails.
   */
  async clutchActive(gameId: string, market: string): Promise<boolean> {
    if (this.reserve && (await this.reserve(market))) return true
    const game = await this.api.games.get(gameId)
    return game.clutch?.state === 'active'
  }

  /** horagon:bot's newest swap on `market`, and which way it pushed; null when none is listed. Throws when the read fails. */
  async lastBotSwap(gameId: string, market: string, now: number): Promise<BotSwap | null> {
    const s = await this.newest(gameId, market, 'reference-agent', now)
    return s ? { ts: s.ts, side: PUSH[s.direction] ?? null } : null
  }
}
