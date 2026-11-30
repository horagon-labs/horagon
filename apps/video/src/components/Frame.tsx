// The material every composition sits on (ivory, one ink) and its optional audio: the assembled
// voice-over and a music bed under it, both off by default. render.ts passes them as paths inside
// the audio folder, served as Remotion's public dir, so no audio ever sits in the repo.
import type { ReactNode } from 'react'
import { AbsoluteFill, Audio, interpolate, staticFile, useVideoConfig } from 'remotion'
import { C, FONT } from '../theme'

export type AudioProps = {
  /** The voice-over track, laid from frame 0: a path in the public dir, or a URL. */
  voice?: string
  /** A music bed, under the voice. */
  music?: string
  /** The bed's volume, 0..1 (0.18 by default). It rises over 420 ms and fades over the last 1.2 s. */
  musicVolume?: number
}

/** A path in the public dir becomes its served URL; a URL (or a served path) is kept. */
export const srcOf = (path: string) => (/^([a-z]+:|\/)/i.test(path) ? path : staticFile(path))

/** The bed's volume at `frame`: in over 420 ms, out over the last 1.2 s, never cut off. */
export function bedVolume(frame: number, frames: number, fps: number, level: number): number {
  return interpolate(
    frame,
    [0, fps * 0.42, Math.max(fps * 0.42, frames - fps * 1.2), frames],
    [0, level, level, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  )
}

export function Frame(p: { children: ReactNode; audio?: AudioProps }) {
  const { durationInFrames, fps } = useVideoConfig()
  const level = p.audio?.musicVolume ?? 0.18
  return (
    <AbsoluteFill style={{ background: C.surface, color: C.ink, fontFamily: FONT.product }}>
      {p.children}
      {p.audio?.music && (
        <Audio
          src={srcOf(p.audio.music)}
          volume={(f) => bedVolume(f, durationInFrames, fps, level)}
        />
      )}
      {p.audio?.voice && <Audio src={srcOf(p.audio.voice)} />}
    </AbsoluteFill>
  )
}

export type Shape = 'tall' | 'wide' | 'square'
export const shapeOf = (w: number, h: number): Shape => (h > w ? 'tall' : w > h ? 'wide' : 'square')
