// The kept face (first-screen v2 §2), drawn for video from the web's own dial geometry
// (apps/web lib/chrono/geometry: the 270° scale, polar points, arcs). One layer per meaning:
// the case is the market (single ink rim: NBA), the ring is time, the needle is the price, ▲ is
// our model, the brass bar is where the price stood when trading stopped. A past night carries
// no live blue: the needle and ring are ink-muted, and the face is engraved with its date.
import { arcPath, polar, priceToAngle } from '../../../web/lib/chrono/geometry'
import { C, FONT } from '../theme'

const CX = 100
const TICKS = Array.from({ length: 11 }, (_, i) => i / 10)
const NUMBERS = [
  [0, 70, -142],
  [0.5, 69, 0],
  [1, 70, 142],
] as const

export interface FaceProps {
  /** Rendered width in px. */
  size: number
  /** The winner's chance on the needle, 0..1; null draws no needle. */
  prob: number | null
  /** Our model's chance (▲), 0..1. */
  model?: number | null
  /** Where the winner opened: a hollow ring mark on the scale. */
  open?: number | null
  /** The CloseIndex: where the price stood when trading stopped. */
  close?: number | null
  /** The time ring's share left, 0..1; null: no ring (a final result removes it). */
  ring?: number | null
  /** The ring's opacity, for its removal at Final (a state change, never a decoration). */
  ringOpacity?: number
  /** The big number in the face, e.g. "6". */
  number?: string | null
  /** What the number means, e.g. "ATL to win". */
  caption?: string | null
  /** Text cut into the case's bottom gap, e.g. "Nov 27 · ET". */
  engraving?: string | null
  /** The settle beat at Final: 0..1 of a ring closing on the hub (r12 → r5). */
  settle?: number
  /** "mini" drops the marks a small face cannot carry (spec §2.4). */
  density?: 'hero' | 'mini'
}

const pts = (...p: { x: number; y: number }[]) => p.map((q) => `${q.x},${q.y}`).join(' ')

export function Face(p: FaceProps) {
  const mini = p.density === 'mini'
  const needleAngle = p.prob === null ? null : priceToAngle(p.prob)
  return (
    <svg
      width={p.size}
      height={p.size}
      viewBox="0 0 200 200"
      role="img"
      aria-label={p.caption ?? 'Horagon face'}
      style={{ display: 'block', overflow: 'visible' }}
    >
      {/* A flat white sheet: no gradient, no shadow. */}
      <circle cx={CX} cy={CX} r={97} fill={C.raised} />
      <circle cx={CX} cy={CX} r={97} fill="none" stroke={C.ink} strokeWidth={mini ? 2 : 1.5} />
      {!mini && (
        <circle cx={CX} cy={CX} r={93} fill="none" stroke={C.ruleFaint} strokeWidth={0.75} />
      )}
      <circle cx={CX} cy={CX} r={89} fill="none" stroke={C.ruleFaint} strokeWidth={3} />
      {p.ring != null && p.ring > 0 && (
        <path
          d={arcPath(CX, CX, 89, 0, 360 * p.ring)}
          fill="none"
          stroke={C.muted}
          strokeWidth={3}
          strokeLinecap="round"
          opacity={p.ringOpacity ?? 1}
        />
      )}
      <g stroke={C.muted}>
        {TICKS.filter((t) => !mini || t === 0 || t === 0.5 || t === 1).map((t) => {
          const a = priceToAngle(t)
          const major = t === 0 || t === 0.5 || t === 1
          const o = polar(CX, CX, 84, a)
          const i = polar(CX, CX, major ? 76 : 80, a)
          return (
            <line
              key={t}
              x1={o.x}
              y1={o.y}
              x2={i.x}
              y2={i.y}
              strokeWidth={mini ? 2.5 : major ? 1.5 : 1}
            />
          )
        })}
      </g>
      {p.open != null && (
        // Where the winner opened: a hollow ring on the scale band.
        <circle
          cx={polar(CX, CX, 80, priceToAngle(p.open)).x}
          cy={polar(CX, CX, 80, priceToAngle(p.open)).y}
          r={mini ? 6 : 3.6}
          fill={C.raised}
          stroke={C.ink}
          strokeWidth={mini ? 2.5 : 1.4}
        />
      )}
      {p.model != null && !mini && (
        <polygon
          points={pts(
            polar(CX, CX, 86, priceToAngle(p.model) - 3.8),
            polar(CX, CX, 86, priceToAngle(p.model) + 3.8),
            polar(CX, CX, 78.5, priceToAngle(p.model)),
          )}
          fill={C.ink}
        />
      )}
      {p.close != null && !mini && (
        <g transform={`rotate(${priceToAngle(p.close)} ${CX} ${CX})`}>
          <line x1={CX} y1={CX - 93} x2={CX} y2={CX - 84} stroke={C.brass} strokeWidth={2.2} />
        </g>
      )}
      {needleAngle !== null && (
        <g transform={`rotate(${needleAngle} ${CX} ${CX})`}>
          <line
            x1={CX}
            y1={CX + 8}
            x2={CX}
            y2={CX - 72}
            stroke={C.ink}
            strokeWidth={mini ? 5 : 2.5}
            strokeLinecap="round"
          />
        </g>
      )}
      {!mini &&
        NUMBERS.map(([t, r, a]) => {
          const at = polar(CX, CX, r, a)
          return (
            <text
              key={t}
              x={at.x}
              y={at.y}
              textAnchor="middle"
              dominantBaseline="middle"
              fontFamily={FONT.machine}
              fontSize={9}
              fill={C.muted}
              stroke={C.raised}
              strokeWidth={2.5}
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {t * 100}
            </text>
          )
        })}
      <circle cx={CX} cy={CX} r={mini ? 9 : 5} fill={C.ink} />
      <circle cx={CX} cy={CX} r={mini ? 3 : 1.6} fill={C.raised} />
      {p.settle != null && p.settle > 0 && p.settle < 1 && (
        <circle
          cx={CX}
          cy={CX}
          r={12}
          fill="none"
          stroke={C.ink}
          strokeWidth={1.5}
          opacity={1 - p.settle}
          // A scale transform, never an animated radius (spec §9: settle).
          transform={`translate(${CX} ${CX}) scale(${1 - (7 / 12) * p.settle}) translate(${-CX} ${-CX})`}
        />
      )}
      {p.number != null && (
        <text
          x={CX}
          y={136}
          textAnchor="middle"
          fontFamily={FONT.machine}
          fontWeight={500}
          fontSize={28}
          fill={C.ink}
          stroke={C.raised}
          strokeWidth={6}
          strokeLinejoin="round"
          paintOrder="stroke"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {p.number}
          <tspan fontSize={13} dx={1}>
            %
          </tspan>
        </text>
      )}
      {p.caption && !mini && (
        <text
          x={CX}
          y={150}
          textAnchor="middle"
          fontFamily={FONT.product}
          fontWeight={500}
          fontSize={7.5}
          letterSpacing={1.3}
          fill={C.ink}
          stroke={C.raised}
          strokeWidth={3}
          paintOrder="stroke"
        >
          {p.caption.toUpperCase()}
        </text>
      )}
      {p.engraving && !mini && (
        <text
          x={CX}
          y={174}
          textAnchor="middle"
          fontFamily={FONT.machine}
          fontSize={6}
          letterSpacing={0.6}
          fill={C.muted}
        >
          {p.engraving}
        </text>
      )}
    </svg>
  )
}
