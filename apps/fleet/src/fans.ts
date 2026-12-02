// Courtesy reads (gates 4 and 4b of docs/fleet-and-proof.md 3.4): the newest swaps of a live game,
// as the API classes them (`by.kind`). Gate 4 waits after a fan; gate 4b waits after horagon:bot
// (the reference agent) before trading against the way it just moved the price. A fleet wallet is
// a team wallet there, never a fan, so the fleet never holds itself off; both gates read the same
// response, cached 10 s by the shared API cache. Gate 4c reads the game itself: no fleet swap while
// the Clutch Window's team reserve is in the pool (docs/clutch-window.md), so a team agent never
// trades against team liquidity.
import type { HoragonClient } from '@horagon/sdk'

/** The newest swaps read per game. */
export const FAN_SWAPS_LIMIT = 20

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
  constructor(private readonly api: { games: Pick<HoragonClient['games'], 'swaps' | 'get'> }) {}

  private async newest(gameId: string, market: string, kind: string) {
    const { swaps } = await this.api.games.swaps(gameId, { limit: FAN_SWAPS_LIMIT })
    let last: (typeof swaps)[number] | null = null
    for (const s of swaps) {
      if (s.market === market && s.by.kind === kind && (last === null || s.ts > last.ts)) last = s
    }
    return last
  }

  /** The newest fan swap on `market` of game `gameId` (unix seconds), or null. Throws when the read fails. */
  async lastFanSwapAt(gameId: string, market: string): Promise<number | null> {
    return (await this.newest(gameId, market, 'fan'))?.ts ?? null
  }

  /** Whether the Clutch Window's team reserve is in game `gameId`'s pool now. Throws when the read fails. */
  async clutchActive(gameId: string): Promise<boolean> {
    const game = await this.api.games.get(gameId)
    return game.clutch?.state === 'active'
  }

  /** horagon:bot's newest swap on `market`, and which way it pushed; null when none is listed. Throws when the read fails. */
  async lastBotSwap(gameId: string, market: string): Promise<BotSwap | null> {
    const s = await this.newest(gameId, market, 'reference-agent')
    return s ? { ts: s.ts, side: PUSH[s.direction] ?? null } : null
  }
}
