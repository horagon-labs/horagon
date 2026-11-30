// Motion tokens (first screen v2 §9; M4), mirrored in app/globals.css. Only `transform` and
// `opacity` animate. The CSS carries the curves, so the client reads only plain numbers here, and
// test/needle-spring.test.ts holds the two together, sampling the JS spring itself.

/** Reduced motion: every change is a crossfade of this length, nothing moves (`.xfade-*`). */
export const XFADE_MS = 120

/**
 * The needle's one spring, in motion's terms. It settles (within 0.005 of the target) at about
 * 617 ms, with an overshoot of about 2.8 % of the move.
 */
export const NEEDLE_SPRING = { visualDuration: 0.45, bounce: 0.25 } as const

/** `.needle-swing`'s length: the sampled spring has settled by then, and its last stop is 1. */
export const NEEDLE_MS = 650

/** Stops in the needle's `linear()`: one every 26 ms over NEEDLE_MS. */
export const NEEDLE_STOPS = 26

/** The closing pulse's period: once a second over the last 5 min, twice in the last minute. */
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
