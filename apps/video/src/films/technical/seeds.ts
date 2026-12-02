// The chain reads the technical film draws: the OKC @ MIL halt and recycle (T3-04), and the 26
// seeds' return (T4-05), derived by `film:fetch -- --only seeds` from the saved recycle reads with
// seed-math.ts (the test recomputes it from the raw reads).
import halt from '../../../data/films/chain/4YHyCfcCEDTm7CyJMN6E3A4HzuC91xwcR4VZ9qEJmPXUkc6PppoWbVdQWikdkrB6g3L2Fxsm7id1cQquSnkUXoVx.json'
import recycle from '../../../data/films/chain/5uQfKDeqq2kC477CXrbaBD3T4yBtmGCzojQwW3u2BxPkPH1RgBxvWmhn5QTZMynPzM6S4cUc5wcLKzFhhME9Vho4.json'
import seedReturns from '../../../data/films/tech/seed-returns.json'
import type { SavedTx, SeedReturn } from './seed-math'

export { ownerDelta, tokenDelta } from './seed-math'

const TXS: Record<string, SavedTx> = Object.fromEntries(
  [halt, recycle].map((t) => {
    const tx = t as unknown as SavedTx
    return [tx.result.transaction.signatures[0] as string, tx]
  }),
)

/** A saved transaction the film draws; throws when it was not saved. */
export function chainTx(sig: string): SavedTx {
  const t = TXS[sig]
  if (!t) throw new Error(`no saved transaction ${sig}`)
  return t
}

export const SEED_RETURNS: SeedReturn[] = seedReturns
