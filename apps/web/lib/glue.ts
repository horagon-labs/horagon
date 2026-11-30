// NBSP glue (first screen v2 §4, skill §6.2): compounds that must never break across a line, in
// one list, applied by `glue()`. Headings, buttons and short labels go through it (or hold the
// same no-break characters already), and test/glue.test.ts checks that every rendered one is
// glued, plus that no message carries a broken escape (the literal text "00a0").
//
// U+00A0 binds a space. "pm-AMM" binds its hyphen with U+2060 (word joiner): the non-breaking
// hyphen U+2011 is not in the self-hosted fonts, and a joiner draws nothing.

export const NBSP = String.fromCharCode(0xa0)
export const WORD_JOINER = String.fromCharCode(0x2060)

/** One compound: what it matches, and its glued form. */
interface Rule {
  name: string
  match: RegExp
  glue: (whole: string) => string
}

const spaces = (s: string) => s.replace(/ /g, NBSP)

/** The list (§4): every pattern is global, and gluing twice changes nothing. */
export const GLUE_RULES: readonly Rule[] = [
  // "ATL @ BOS"
  { name: 'matchup', match: /\b[A-Z]{2,4} @ [A-Z]{2,4}\b/g, glue: spaces },
  // "4:00 PM ET", "4:00 PM"
  { name: 'clock time', match: /\b\d{1,2}:\d{2} [AP]M( ET| UTC)?\b/g, glue: spaces },
  // "Q4 2:37", "OT1 0:41"
  { name: 'game clock', match: /\b(Q[1-4]|OT\d?) \d{1,2}:\d{2}\b/g, glue: spaces },
  // "10 play mUSDC", "1,000 play mUSDC", "493.74 mUSDC"
  { name: 'amount', match: /\b\d[\d,.]* (play )?mUSDC\b/g, glue: spaces },
  // "Solana devnet"
  { name: 'cluster', match: /\bSolana devnet\b/g, glue: spaces },
  // "Hold to call ATL"
  { name: 'hold label', match: /\bHold to call [A-Z]{2,4}\b/g, glue: spaces },
  // "7 of 7"
  { name: 'count of', match: /\b\d+ of \d+\b/g, glue: spaces },
  // "6× faster"
  { name: 'speed', match: /\b\d+× faster\b/g, glue: spaces },
  // "pm-AMM"
  { name: 'pm-AMM', match: /\bpm-AMM\b/g, glue: () => `pm-${WORD_JOINER}AMM` },
]

/** `text` with every compound of the list bound. "horagon:bot" never breaks: no rule needed. */
export function glue(text: string): string {
  let out = text
  for (const r of GLUE_RULES) out = out.replace(r.match, (whole) => r.glue(whole))
  return out
}
