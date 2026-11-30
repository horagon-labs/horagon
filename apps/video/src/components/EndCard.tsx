// The end card: the thesis, the address and the play-money line. The mark is the web's own
// DialMark, its needle in ink: nothing on a past night is live.
import { useCurrentFrame, useVideoConfig } from 'remotion'
import { DialMark } from '../../../web/components/chrono/dial-mark'
import { END_CARD } from '../copy'
import { C, FONT, MACHINE } from '../theme'
import { enter } from './motion'

export function EndCard(p: { at: number; scale: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a = enter(frame, p.at, fps, 720)
  const b = enter(frame, p.at + fps * 0.35, fps, 720)
  const s = p.scale
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 36 * s,
      }}
    >
      <div style={{ opacity: a, transform: `translateY(${(1 - a) * 24 * s}px)` }}>
        <DialMark size={120 * s} face={C.raised} ring={C.brass} needle={C.ink} hub={C.ink} />
      </div>
      <div
        style={{
          opacity: a,
          transform: `translateY(${(1 - a) * 24 * s}px)`,
          fontFamily: FONT.product,
          fontWeight: 500,
          fontSize: 112 * s,
          lineHeight: 1.04,
          letterSpacing: '-0.015em',
          color: C.ink,
          textAlign: 'center',
        }}
      >
        {END_CARD.thesis}
      </div>
      <div
        style={{
          opacity: b,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 14 * s,
        }}
      >
        <div style={{ ...MACHINE, fontSize: 46 * s, color: C.ink }}>{END_CARD.site}</div>
        <div style={{ fontFamily: FONT.product, fontSize: 36 * s, color: C.muted }}>
          {END_CARD.playMoney}
        </div>
      </div>
    </div>
  )
}
