// The hero's face over its real path: the needle steps through the game's own price points (each
// frame shows a price the market really stood at, with the score and clock of that moment) from
// the open down to the winner's low, holds there, then climbs to the first Final read. At the
// result the needle springs to 100, the time ring is removed and the brass CloseIndex keeps
// where the price stood when trading stopped.
import { interpolate, useCurrentFrame, useVideoConfig } from 'remotion'
import { timeLeftFraction } from '../../../web/lib/chrono/geometry'
import { engraving, faceCaption, finalLine, LABEL, LEGEND, lowChip, whoMoved } from '../copy'
import type { PathPoint, StoryGame } from '../story'
import { C, FONT, MACHINE } from '../theme'
import { Face } from './Face'
import { enter, springAt } from './motion'

export interface HeroTiming {
  /** Frames: the fall starts, reaches the low, leaves the low, reaches Final, the result pins. */
  start: number
  low: number
  leave: number
  final: number
  pin: number
}

/** The path index shown at `frame`: linear in index, so every frame is a real point. */
export function pathIndex(frame: number, t: HeroTiming, lowIdx: number, last: number): number {
  if (frame <= t.start) return 0
  if (frame < t.low) return Math.round(interpolate(frame, [t.start, t.low], [0, lowIdx]))
  if (frame < t.leave) return lowIdx
  if (frame < t.final) return Math.round(interpolate(frame, [t.leave, t.final], [lowIdx, last]))
  return last
}

/** What the face's marks mean, drawn with the same shapes (no glyph outside the font). */
function Legend(p: { s: number; open: string; model: boolean }) {
  const size = 22 * p.s
  const text = { ...MACHINE, fontSize: 24 * p.s, color: C.muted }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 * p.s }}>
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx={8} cy={8} r={5.5} fill={C.raised} stroke={C.ink} strokeWidth={2} />
      </svg>
      <span style={text}>{LEGEND.opened(p.open)}</span>
      {p.model && (
        <>
          <svg
            width={size}
            height={size}
            viewBox="0 0 16 16"
            aria-hidden="true"
            style={{ marginLeft: 20 * p.s }}
          >
            <polygon points="8,13 2.5,3.5 13.5,3.5" fill={C.ink} />
          </svg>
          <span style={text}>{LEGEND.model}</span>
        </>
      )}
    </div>
  )
}

export function lowIndex(path: readonly PathPoint[], g: StoryGame): number {
  const k = path.findIndex((p) => p.ts === g.low?.ts)
  return Math.max(0, k)
}

export function HeroFace(p: {
  game: StoryGame
  path: PathPoint[]
  timing: HeroTiming
  size: number
  /** Type scale: 1 at 1080 px wide. */
  s: number
  /** column: the words under the face; row: beside it (the wide frame). */
  direction?: 'column' | 'row'
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const g = p.game
  const lowIdx = lowIndex(p.path, g)
  const last = p.path.length - 1
  const at = p.path[pathIndex(frame, p.timing, lowIdx, last)] as PathPoint
  const pinned = frame >= p.timing.pin
  const pin = springAt(frame, p.timing.pin, fps)
  const closed = g.closed ?? at.prob
  const prob = pinned ? closed + (1 - closed) * pin : at.prob
  const openTs = (p.path[0] as PathPoint).ts
  const ring = g.endTs ? timeLeftFraction(openTs, g.endTs, at.ts) : null
  const ringOut = interpolate(frame, [p.timing.pin, p.timing.pin + fps * 0.24], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const settle = interpolate(frame, [p.timing.pin, p.timing.pin + fps * 0.6], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const atLow = frame >= p.timing.low
  const chipIn = enter(frame, p.timing.low, fps, 420)
  const resultIn = enter(frame, p.timing.pin, fps, 420)
  const homeWon = g.winner === g.home
  const awayScore = homeWon ? at.loserScore : at.winnerScore
  const homeScore = homeWon ? at.winnerScore : at.loserScore
  const s = p.s
  const row = p.direction === 'row'
  const center = !row
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: row ? 'row' : 'column',
        alignItems: 'center',
        gap: (row ? 72 : 28) * s,
      }}
    >
      <Face
        size={p.size}
        prob={prob}
        model={pinned ? null : at.model}
        open={(p.path[0] as PathPoint).prob}
        close={pinned ? closed : null}
        ring={ring}
        ringOpacity={ringOut}
        number={pinned ? null : at.pct.replace('%', '')}
        caption={faceCaption(g.winner, pinned)}
        engraving={engraving(g)}
        settle={settle}
      />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: center ? 'center' : 'flex-start',
          gap: 14 * s,
          minWidth: row ? 760 * s : undefined,
        }}
      >
        <div style={{ ...MACHINE, fontSize: 54 * s, color: C.ink, display: 'flex', gap: 28 * s }}>
          <span>
            {g.away} {awayScore}
          </span>
          <span style={{ color: C.muted }}>–</span>
          <span>
            {homeScore} {g.home}
          </span>
          <span style={{ color: C.muted, marginLeft: 12 * s }}>
            {pinned ? LABEL.final : at.clock}
          </span>
        </div>
        <div style={{ position: 'relative', height: 64 * s, width: '100%' }}>
          {atLow && !pinned && (
            <div
              style={{
                position: 'absolute',
                left: center ? '50%' : 0,
                transform: `translateX(${center ? '-50%' : '0'}) translateY(${(1 - chipIn) * 12 * s}px)`,
                opacity: chipIn,
                ...MACHINE,
                fontSize: 34 * s,
                color: C.ink,
                border: `2px solid ${C.ink}`,
                borderRadius: 999,
                padding: `${8 * s}px ${22 * s}px`,
                whiteSpace: 'nowrap',
              }}
            >
              {lowChip(g)}
            </div>
          )}
          {pinned && (
            <div
              style={{
                position: 'absolute',
                left: center ? '50%' : 0,
                transform: `translateX(${center ? '-50%' : '0'}) translateY(${(1 - resultIn) * 12 * s}px)`,
                opacity: resultIn,
                fontFamily: FONT.product,
                fontWeight: 500,
                fontSize: 38 * s,
                color: C.ink,
                whiteSpace: 'nowrap',
              }}
            >
              {finalLine(g)}
            </div>
          )}
        </div>
        <div style={{ ...MACHINE, fontSize: 26 * s, color: C.muted, whiteSpace: 'nowrap' }}>
          {whoMoved(g)}
        </div>
        <Legend s={s} open={(p.path[0] as PathPoint).pct} model={!pinned && at.model !== null} />
      </div>
    </div>
  )
}
