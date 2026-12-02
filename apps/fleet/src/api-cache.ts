// One HoragonClient for the whole fleet, its reads of tonight's games, a game's model history and
// a game's newest swaps held for 10 s: five runners in one tick read the same games, so they share
// one answer. Writes (faucet, claim builds) and per-wallet reads pass through. A failed read is
// never cached.
import type { RunnerApi } from '@horagon/agent-kit'
import type { HoragonClient } from '@horagon/sdk'

export const READ_CACHE_SECS = 10

export type FleetApi = RunnerApi & {
  games: RunnerApi['games'] & Pick<HoragonClient['games'], 'swaps'>
} & Pick<HoragonClient, 'faucet'>

export interface CachedApi extends FleetApi {
  /** Entries held now (the memory test's measure). */
  cacheSize(): number
}

export function cachedApi(
  api: FleetApi,
  nowMs: () => number = Date.now,
  ttlSecs: number = READ_CACHE_SECS,
): CachedApi {
  const cache = new Map<string, { at: number; value: Promise<unknown> }>()
  const read = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const now = nowMs()
    const hit = cache.get(key)
    if (hit && now - hit.at < ttlSecs * 1000) return hit.value as Promise<T>
    for (const [k, v] of cache) if (now - v.at >= ttlSecs * 1000) cache.delete(k)
    const value = load()
    cache.set(key, { at: now, value })
    value.catch(() => {
      if (cache.get(key)?.value === value) cache.delete(key)
    })
    return value
  }
  return {
    games: {
      list: (q = {}) => read(`list:${JSON.stringify(q)}`, () => api.games.list(q)),
      get: (id) => api.games.get(id),
      history: (id) => read(`history:${id}`, () => api.games.history(id)),
      swaps: (id, q = {}) => read(`swaps:${id}:${q.limit ?? ''}`, () => api.games.swaps(id, q)),
    },
    claims: { build: (req) => api.claims.build(req) },
    portfolio: (wallet) => api.portfolio(wallet),
    practice: () => api.practice(),
    faucet: (wallet) => api.faucet(wallet),
    cacheSize: () => cache.size,
  }
}
