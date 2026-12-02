// What a fleet strategy remembers of one market: the inputs it saw over the last 20 minutes, and
// the first price it saw after tip-off. Dropped when the market leaves the live list (forget) and
// trimmed by time, so the memory never grows past 20 minutes of readings per live market. A
// restart forgets it: an agent then needs a few minutes of readings before it acts again.
import type { StrategyInput } from '@horagon/agent-kit'

/** Readings older than this are dropped. */
export const MEMORY_SECS = 1_200

export interface Reading {
  /** Unix seconds. */
  now: number
  /** YES price: the home team's chance on the market. */
  homePrice: number
  /** The model's chance for the home team; null when the API had none. */
  model: number | null
  homeScore: number
  awayScore: number
}

export interface MarketMemory {
  /** Oldest first, the newest last: the reading just seen. */
  readings: readonly Reading[]
  /** The first price seen on this market after tip-off. */
  firstPrice: number
}

interface Held {
  readings: Reading[]
  firstPrice: number
}

export class Memory {
  private readonly markets = new Map<string, Held>()

  /** Records the input as the market's newest reading and returns the market's memory. */
  see(input: StrategyInput): MarketMemory {
    const reading: Reading = {
      now: input.now,
      homePrice: input.market.homePrice,
      model: input.model.home,
      homeScore: input.game.homeScore,
      awayScore: input.game.awayScore,
    }
    let held = this.markets.get(input.market.pubkey)
    if (!held) {
      held = { readings: [], firstPrice: reading.homePrice }
      this.markets.set(input.market.pubkey, held)
    }
    const last = held.readings.at(-1)
    // One reading per moment: a second look at the same time (or an earlier one) replaces it.
    if (last && last.now >= reading.now) held.readings[held.readings.length - 1] = reading
    else held.readings.push(reading)
    const cutoff = reading.now - MEMORY_SECS
    while ((held.readings[0]?.now ?? cutoff) < cutoff) held.readings.shift()
    return held
  }

  /** Drops every market not in `live`. */
  forget(live: ReadonlySet<string>): void {
    for (const market of this.markets.keys()) if (!live.has(market)) this.markets.delete(market)
  }

  /** Readings held across all markets (the memory test's measure). */
  held(): number {
    let n = 0
    for (const m of this.markets.values()) n += m.readings.length
    return n
  }

  marketCount(): number {
    return this.markets.size
  }
}

/**
 * The oldest reading within `maxAge` seconds of `now`, when it is at least `minAge` old: the
 * baseline a move or a run is measured from. Null when the memory does not reach back far enough.
 */
export function baseline(
  readings: readonly Reading[],
  now: number,
  minAge: number,
  maxAge: number,
): Reading | null {
  const first = readings.find((r) => now - r.now <= maxAge)
  return first && now - first.now >= minAge ? first : null
}
