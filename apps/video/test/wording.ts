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
