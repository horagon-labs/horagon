// Motion tokens (first screen v2 §9; M4), mirrored in app/globals.css. Only `transform` and
// `opacity` animate. The CSS carries the curves, so the client reads only plain numbers here, and
// test/needle-spring.test.ts holds the two together, sampling the JS spring itself.

/** Reduced motion: every change is a crossfade of this length, nothing moves (`.xfade-*`). */
export const XFADE_MS = 120

/**
 * The needle's spring, in motion's terms: the A2 rule of the old `useSpring` (culture R8,
 * springBounce below), whose bounce grows with the size of the move from 0.15 to 0.30, so its
 * overshoot is the old spring's own. One change: the visual duration is 0.45 s, not 0.6 s, so
 * every bounce settles (within 0.005 of the price) inside the 650 ms §9 allows; the 0.6 s spring
 * took up to about 830 ms. The overshoot depends on the bounce alone, so it is unchanged.
 */
export const NEEDLE_VISUAL_SECS = 0.45

/**
 * The bounces sampled into CSS, one `linear()` each (`.needle-swing[data-bounce="i"]`): a move
 * takes the one nearest its springBounce (needleBounce), within 0.025 of it.
 */
export const NEEDLE_BOUNCES = [0.15, 0.2, 0.25, 0.3] as const

/** The needle spring's bounce for a move of `dp` (0..1): bigger moves swing further (A2, R8). */
export const springBounce = (dp: number): number =>
  Math.min(0.3, 0.15 + 1.5 * Math.abs(Number.isFinite(dp) ? dp : 0))

/** The sampled curve for a bounce from springBounce: the index of the nearest in NEEDLE_BOUNCES. */
export const needleBounce = (bounce: number): number =>
  Math.min(NEEDLE_BOUNCES.length - 1, Math.max(0, Math.round((bounce - 0.15) / 0.05)))

/** `.needle-swing`'s length: every sampled spring has settled by then, and its last stop is 1. */
export const NEEDLE_MS = 650

/** Stops in each of the needle's `linear()` curves: one every 26 ms over NEEDLE_MS. */
export const NEEDLE_STOPS = 26

/**
 * The closing pulse's period (a logged M4 exception to v2 §9, app/globals.css): once a second over
 * the last 5 min, twice a second in the last minute.
 */
export const PULSE_MS = { near: 1_000, last: 500 } as const

/** The last minute: the closing pulse doubles its pace. */
export const PULSE_LAST_SECS = 60

/**
 * The `linear()` easing of a curve sampled at NEEDLE_STOPS evenly spaced times over NEEDLE_MS,
 * 4 decimals, the last stop pinned to 1 so the swing ends exactly on the price.
 */
export function sampledEase(curve: (ms: number) => number): string {
  const stops = Array.from({ length: NEEDLE_STOPS }, (_, i) => {
    const v = i === NEEDLE_STOPS - 1 ? 1 : curve((i * NEEDLE_MS) / (NEEDLE_STOPS - 1))
    return String(Math.round(v * 10_000) / 10_000)
  })
  return `linear(${stops.join(', ')})`
}
