// The material every composition sits on (ivory, one ink) and the optional audio the controller
// adds later: a voice-over and a music bed, both off by default (this lane renders no audio).
import type { ReactNode } from 'react'
import { AbsoluteFill, Audio } from 'remotion'
import { C, FONT } from '../theme'

export type AudioProps = {
  /** A voice-over file (staticFile or URL), laid from frame 0. */
  voice?: string
  /** A music bed, under the voice. */
  music?: string
  /** The bed's volume, 0..1 (0.18 by default). */
  musicVolume?: number
}

export function Frame(p: { children: ReactNode; audio?: AudioProps }) {
  return (
    <AbsoluteFill style={{ background: C.surface, color: C.ink, fontFamily: FONT.product }}>
      {p.children}
      {p.audio?.music && <Audio src={p.audio.music} volume={p.audio.musicVolume ?? 0.18} />}
      {p.audio?.voice && <Audio src={p.audio.voice} />}
    </AbsoluteFill>
  )
}

export type Shape = 'tall' | 'wide' | 'square'
export const shapeOf = (w: number, h: number): Shape => (h > w ? 'tall' : w > h ? 'wide' : 'square')
