// The house wording rules, as a test helper: words never used, and no exclamation mark.
export const BANNED = [
  /\bbet(s|ting|tor)?\b/i,
  /\bwager/i,
  /\bodds\b/i,
  /\bgambl/i,
  /\bluck/i,
  /\bcrowd/i,
  /!/,
  /\bjackpot\b/i,
  /\bwin money\b/i,
]

export const problems = (text: string): string[] =>
  BANNED.filter((r) => r.test(text)).map((r) => `"${text}" breaks ${r}`)

/**
 * Times of day must carry their zone: "7:30 PM ET", "00:44Z". A game clock is not a time of day:
 * it follows its period ("Q3 6:07", "OT 1:12"), joined by a space or a no-break space.
 */
export function timeProblems(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?/g)) {
    const before = text.slice(0, m.index)
    const after = text.slice((m.index ?? 0) + m[0].length)
    const clock = /\b(Q\d|OT\d?)[\s\u00a0]$/.test(before)
    const zoned = /^(\s?(ET|UTC)\b|Z)/.test(after)
    if (!clock && !zoned) out.push(`"${text}": ${m[0]} has no zone`)
  }
  return out
}
