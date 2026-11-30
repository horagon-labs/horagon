// Untrusted text (first screen v2 §4): every value from outside Horagon (the score feed's team
// codes and scores, the evidence's source labels and URLs, the RPC host a viewer types, an RPC
// error or a program's reason) is shown only through FeedText. It strips C0 and C1 controls and
// the bidi overrides and isolates, cuts the value to `max` graphemes with "…", isolates its
// direction in <bdi>, and renders a text node only: never HTML, never a link. Always the machine
// voice (`ledger`, app/globals.css). Links out are built from ids (explorerTx, explorerAddress),
// never from these values. test/feed-text.test.tsx holds the lint: a component that renders a
// feed field outside FeedText fails it. No hooks: server pages ship it as HTML only.

/**
 * C0 and C1 controls with DEL (\p{Cc}), and the bidi embeddings, overrides (U+202A-E) and
 * isolates (U+2066-9). Written as a string so the escapes stay readable in the source.
 */
// biome-ignore lint/complexity/useRegexLiterals: a literal would hold the invisible characters.
const UNSAFE = new RegExp('[\\p{Cc}\\u202A-\\u202E\\u2066-\\u2069]', 'gu')

const graphemes = (s: string): string[] =>
  typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s), (g) => g.segment)
    : Array.from(s)

/** The value as FeedText shows it: cleaned, then at most `max` graphemes, "…" included. */
export function feedText(value: string | number, max = 80): string {
  const clean = String(value).replace(UNSAFE, '')
  const parts = graphemes(clean)
  return parts.length > max ? `${parts.slice(0, Math.max(0, max - 1)).join('')}…` : clean
}

export function FeedText({
  value,
  max,
  className = '',
}: {
  value: string | number
  max?: number
  className?: string
}) {
  return <bdi className={`ledger ${className}`}>{feedText(value, max)}</bdi>
}

/** A team code's longest shown form: codes are 2-4 letters, so 6 leaves room and cuts a name. */
export const TEAM_MAX = 6

/** "ATL @ BOS" from the feed: each code cleaned and cut on its own, the compound never broken. */
export function Matchup({
  away,
  home,
  className = '',
}: {
  away: string
  home: string
  className?: string
}) {
  return (
    <bdi className={`ledger ${className}`}>
      {`${feedText(away, TEAM_MAX)} @ ${feedText(home, TEAM_MAX)}`}
    </bdi>
  )
}
