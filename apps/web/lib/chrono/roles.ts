// The roles by their own names (first-screen v2 §8.1), for what is drawn outside the CSS, where
// no utility class reaches: the share images (components/og, components/share-card.tsx) and the
// Tape's canvas, which loads on intent (components/chrono/tape-chart.tsx). New code names a role
// here rather than an old name. A module of its own, apart from tokens.ts: the client's first
// load imports COLORS, and a module whose ROLES a client chunk used would carry them there too.
// test/chrono-tokens.test.ts holds each role equal to its COLORS twin.
export const ROLES = {
  surface: '#f7f6f2',
  'surface-raised': '#ffffff',
  'surface-sunk': '#eeece6',
  ink: '#17191d',
  'ink-muted': '#58585a',
  live: '#0b5fa5',
  error: '#b3261e',
  rule: '#84817a',
  'rule-faint': '#dad7cf',
  brass: '#8c7650',
} as const
