// The product's own look, read from the web: the colour roles from apps/web lib/chrono/tokens
// (the mirror of app/globals.css @theme, checked for contrast by the web's tests), the two
// families (Space Grotesk for the product and the UI, JetBrains Mono for the machine), and the
// motion tokens of first-screen v2 §9. Light only.
import { Easing } from 'remotion'
import { COLORS } from '../../web/lib/chrono/tokens'

export const C = {
  surface: COLORS['enamel-950'],
  raised: COLORS['enamel-900'],
  sunk: COLORS['enamel-800'],
  ink: COLORS['ivory-100'],
  muted: COLORS['ash-400'],
  /** Open markets only: no frame of a past night uses it. */
  live: COLORS.live,
  error: COLORS['red-400'],
  rule: COLORS.line,
  ruleFaint: COLORS['rule-faint'],
  /** Inside a face only: the CloseIndex. */
  brass: COLORS['brass-700'],
} as const

export const FONT = {
  product: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
  machine: '"JetBrains Mono", ui-monospace, monospace',
} as const

/** The machine voice: tabular figures, no ligatures (first-screen v2 §4). */
export const MACHINE = {
  fontFamily: FONT.machine,
  fontVariantNumeric: 'tabular-nums',
  fontFeatureSettings: '"liga" 0, "calt" 0',
} as const

/** Motion tokens (first-screen v2 §9), in ms. */
export const MS = { instant: 90, quick: 160, base: 240, slow: 420, story: 720 } as const

/** out-expo for entrances; in-out-sine for breathing. */
export const OUT_EXPO = Easing.bezier(0.16, 1, 0.3, 1)
export const IN_OUT_SINE = Easing.bezier(0.37, 0, 0.63, 1)

/** The one spring (stiffness 380, damping 32). */
export const SPRING = { stiffness: 380, damping: 32, mass: 1 } as const

/** Frames in `ms` at `fps`. */
export const frames = (ms: number, fps: number) => Math.round((ms / 1000) * fps)
