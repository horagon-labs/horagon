// When a market's halt landed on chain (first screen v2 S8 `haltTs`): the halt transaction's
// block time, read once per market and kept for the life of the app, since a finalized block
// time never changes. One `getSignatureStatuses` call for every signature not known yet (with
// the transaction history, so an old halt is found), then one `getBlockTime` per slot. A read
// that fails, is slow, or finds no block time leaves the signature out (its haltTs is null) and
// is tried again only after HALT_TIME_RETRY_MS, so a down RPC costs one call a minute, not one
// a request. Only finalized statuses are kept.
import type { ApiDeps } from './deps'

/** A read slower than this answers with what is known. */
export const HALT_TIME_TIMEOUT_MS = 2_000
/** A signature whose read failed is not asked again for this long. */
export const HALT_TIME_RETRY_MS = 60_000
/** `getSignatureStatuses` takes at most 256 signatures per call. */
const MAX_SIGS_PER_CALL = 256

/** Halt signature to its block time (unix seconds); a signature not in the map is unknown. */
export type HaltTimes = (sigs: readonly string[]) => Promise<Map<string, number>>

export function haltTimeReader(deps: Pick<ApiDeps, 'connection'>): HaltTimes {
  const kept = new Map<string, number>()
  const failedAt = new Map<string, number>()

  async function read(sigs: string[]): Promise<void> {
    const statuses = await deps.connection.getSignatureStatuses(sigs, {
      searchTransactionHistory: true,
    })
    const slots = new Map<number, string[]>()
    statuses.value.forEach((st, i) => {
      const sig = sigs[i]
      if (!st || sig === undefined || st.err || st.confirmationStatus !== 'finalized') return
      const list = slots.get(st.slot)
      if (list) list.push(sig)
      else slots.set(st.slot, [sig])
    })
    await Promise.all(
      [...slots].map(async ([slot, list]) => {
        const time = await deps.connection.getBlockTime(slot).catch(() => null)
        if (typeof time !== 'number') return
        for (const sig of list) {
          kept.set(sig, time)
          failedAt.delete(sig)
        }
      }),
    )
  }

  return async (sigs) => {
    const now = Date.now()
    const wanted = [...new Set(sigs)].filter(
      (s) => !kept.has(s) && now - (failedAt.get(s) ?? -HALT_TIME_RETRY_MS) >= HALT_TIME_RETRY_MS,
    )
    if (wanted.length > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, HALT_TIME_TIMEOUT_MS)
      })
      const reads: Promise<void>[] = []
      for (let i = 0; i < wanted.length; i += MAX_SIGS_PER_CALL) {
        reads.push(read(wanted.slice(i, i + MAX_SIGS_PER_CALL)).catch(() => {}))
      }
      try {
        await Promise.race([Promise.all(reads), late])
      } finally {
        clearTimeout(timer)
      }
      for (const s of wanted) if (!kept.has(s)) failedAt.set(s, now)
    }
    const out = new Map<string, number>()
    for (const s of sigs) {
      const t = kept.get(s)
      if (t !== undefined) out.set(s, t)
    }
    return out
  }
}
