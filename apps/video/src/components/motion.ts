// The motion helpers every scene uses: out-expo entrances and the one spring (theme.ts tokens).
import { interpolate, spring } from 'remotion'
import { OUT_EXPO, SPRING } from '../theme'

/** 0 → 1 over `ms` from frame `at`, out-expo. */
export function enter(frame: number, at: number, fps: number, ms = 420): number {
  return interpolate(frame, [at, at + (ms / 1000) * fps], [0, 1], {
    easing: OUT_EXPO,
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
}

/** 1 → 0 over `ms` ending at frame `until`. */
export function leave(frame: number, until: number, fps: number, ms = 240): number {
  return interpolate(frame, [until - (ms / 1000) * fps, until], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
}

/** The one spring, from frame `at`. */
export const springAt = (frame: number, at: number, fps: number) =>
  spring({ frame: frame - at, fps, config: SPRING })
