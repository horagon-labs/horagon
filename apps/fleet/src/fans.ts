// Fan courtesy (gate 4 of docs/fleet-and-proof.md 3.4): the newest swaps of a live game, as the
// API classes them (`by.kind`). A fleet wallet is a team wallet there, never a fan, so the fleet
// never holds itself off; the read is cached 10 s by the shared API cache.
import type { HoragonClient } from '@horagon/sdk'

/** The newest swaps read per game. */
export const FAN_SWAPS_LIMIT = 20

export class FanWatch {
  constructor(private readonly api: { games: Pick<HoragonClient['games'], 'swaps'> }) {}

  /** The newest fan swap on `market` of game `gameId` (unix seconds), or null. Throws when the read fails. */
  async lastFanSwapAt(gameId: string, market: string): Promise<number | null> {
    const { swaps } = await this.api.games.swaps(gameId, { limit: FAN_SWAPS_LIMIT })
    let last: number | null = null
    for (const s of swaps) {
      if (s.market === market && s.by.kind === 'fan' && (last === null || s.ts > last)) last = s.ts
    }
    return last
  }
}
