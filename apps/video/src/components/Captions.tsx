// Burned-in captions: the voice-over line on screen, in the product voice, on a white card. A
// new line crossfades in 120 ms (the phase-label motion of spec §9).
import { interpolate, useCurrentFrame, useVideoConfig } from 'remotion'
import { type CaptionTrack, captionAt } from '../captions'
import { C, FONT } from '../theme'

export function Captions(p: {
  track: CaptionTrack
  bottom: number
  width: number
  size: number
  /** Lines already on screen as titles (the hook, the end card): not repeated as captions. */
  skip?: readonly string[]
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const ms = (frame / fps) * 1000
  const cap = captionAt(p.track, ms)
  if (!cap || p.skip?.includes(cap.text)) return null
  const opacity = interpolate(ms, [cap.startMs, cap.startMs + 120], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        bottom: p.bottom,
        transform: 'translateX(-50%)',
        width: p.width,
        display: 'flex',
        justifyContent: 'center',
        opacity,
      }}
    >
      <div
        style={{
          background: C.raised,
          border: `1.5px solid ${C.ruleFaint}`,
          borderRadius: 14,
          padding: `${p.size * 0.42}px ${p.size * 0.7}px`,
          fontFamily: FONT.product,
          fontWeight: 500,
          fontSize: p.size,
          lineHeight: 1.3,
          color: C.ink,
          textAlign: 'center',
          textWrap: 'balance',
        }}
      >
        {cap.text}
      </div>
    </div>
  )
}
