/** A base58 Solana address, or null: anything else never reaches the API. */
export function marketOf(raw: string): string | null {
  let m: string
  try {
    m = decodeURIComponent(raw)
  } catch {
    return null
  }
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m) ? m : null
}
