// What each counted market's seed came back with: the Authority's mUSDC delta in the market's
// recycle transaction (a public devnet getTransaction read). Pure, so the fetch script derives the
// saved table with it and the test recomputes the table from the raw reads.

/** The Authority PDA: it owns every pool's LP position and the treasury (README "Program ids"). */
export const AUTHORITY = 'mSFBJEB98CWSVaJwjQqRsTgmdPuoctnuav9Phi4SjX2'
/** Devnet mUSDC (packages/sdk/src/pm-amm/constants.ts). */
export const MUSDC = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ'

interface TokenBalance {
  accountIndex: number
  owner?: string
  mint: string
  uiTokenAmount: { amount: string; decimals: number }
}
export interface SavedTx {
  fetchedAt: string
  result: {
    blockTime: number
    meta: {
      err: unknown
      fee: number
      preTokenBalances: TokenBalance[]
      postTokenBalances: TokenBalance[]
      logMessages: string[]
    }
    transaction: { signatures: string[] }
  }
}

/** The change of one token account in a transaction, in whole units. */
export function tokenDelta(tx: SavedTx, accountIndex: number): number {
  const pre = tx.result.meta.preTokenBalances.find((b) => b.accountIndex === accountIndex)
  const post = tx.result.meta.postTokenBalances.find((b) => b.accountIndex === accountIndex)
  const d = (post ?? pre) as TokenBalance
  const raw = BigInt(post?.uiTokenAmount.amount ?? '0') - BigInt(pre?.uiTokenAmount.amount ?? '0')
  return Number(raw) / 10 ** d.uiTokenAmount.decimals
}

/** The owner's change in one mint over a transaction, in whole units. */
export function ownerDelta(tx: SavedTx, owner: string, mint: string): number {
  const idx = new Set(
    [...tx.result.meta.preTokenBalances, ...tx.result.meta.postTokenBalances]
      .filter((b) => b.owner === owner && b.mint === mint)
      .map((b) => b.accountIndex),
  )
  return [...idx].reduce((a, i) => a + tokenDelta(tx, i), 0)
}

export interface SeedReturn {
  id: string
  game: string
  seed: number
  back: number
  sig: string
  readAt: string
}

interface MarketBody {
  id: string
  away: string
  home: string
  markets: Array<{ seedUsdc: string }>
  resolutions: Array<{ recycleSig?: string | null }>
}

/** One row per market with a recycle: its seed and the mUSDC its recycle brought back. */
export function seedReturns(
  markets: readonly MarketBody[],
  txOf: (sig: string) => SavedTx,
): SeedReturn[] {
  return markets.flatMap((m) => {
    const sig = m.resolutions[0]?.recycleSig
    if (!sig) return []
    const tx = txOf(sig)
    if (tx.result.meta.err !== null) throw new Error(`${m.id}: recycle ${sig} failed on chain`)
    const back = Math.round(ownerDelta(tx, AUTHORITY, MUSDC) * 1e6) / 1e6
    return [
      {
        id: m.id,
        game: `${m.away} @ ${m.home}`,
        seed: Number(m.markets[0]?.seedUsdc),
        back,
        sig,
        readAt: tx.fetchedAt,
      },
    ]
  })
}
