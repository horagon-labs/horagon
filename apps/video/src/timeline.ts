// Scene times in ms. The voice-over lines (script.ts) sit inside these, and the frames follow.

export const FPS = 30

export const PROMO = {
  hook: [0, 3200],
  fall: [3200, 9400],
  comeback: [9400, 13600],
  disclosure: [13600, 16600],
  check: [16600, 21000],
  end: [21000, 24000],
} as const satisfies Record<string, readonly [number, number]>

export const RECAP = {
  title: [0, 3600],
  faces: [3600, 13200],
  hero: [13200, 21600],
  record: [21600, 25200],
  disclosure: [25200, 28800],
  end: [28800, 32000],
} as const satisfies Record<string, readonly [number, number]>

/** The recap hero's beats, in ms of the composition: the face and its captions share them. */
export const RECAP_HERO = {
  start: RECAP.hero[0] + 300,
  low: RECAP.hero[0] + 3400,
  leave: RECAP.hero[0] + 4600,
  final: RECAP.hero[1] - 1900,
  pin: RECAP.hero[1] - 1600,
} as const

export const PROMO_MS = PROMO.end[1]
export const RECAP_MS = RECAP.end[1]

export const toFrame = (ms: number) => Math.round((ms / 1000) * FPS)
