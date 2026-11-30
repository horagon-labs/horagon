// The full API client on demand (first screen v2 §11): the game screen and the trade read
// through HoragonClient (lib/api.ts) and its zod checks as before, but the client, zod and the
// SDK schemas load beside the first paint instead of before it. The server's first frame (R5)
// draws the game until the first poll answers, so nothing on screen waits on this load. Every
// caller shares one import, and a failed load is retried on the next call (the poll's next tick).
import type { HoragonClient } from '@horagon/sdk/client'

let pending: Promise<HoragonClient> | undefined

/** The full client, loaded once. */
export function fullApi(): Promise<HoragonClient> {
  if (pending === undefined) {
    pending = import('./api').then(
      (m) => m.api,
      (err: unknown) => {
        pending = undefined
        throw err
      },
    )
  }
  return pending
}
