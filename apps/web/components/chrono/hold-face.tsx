// The HoldButton's face (first screen v2 §3.6, §2.4 "Button face 40"): the needle at the price now
// and the ghost at the price after the call, as `faceModel` draws them on the `button` surface
// (no case, no ticks, no model). It sits inside the bezel, whose ring the button winds; the paper
// disc, edged in ink, leaves that ring 4 px wide. Drawn from the crown's own price and quote, so
// it always agrees with the dial above it. Part of the crown's chunk, loaded on intent (spec 11.3).
import { FACE_C, type FaceNeedle, faceModel, rotateAt } from '../../lib/chrono/face'
import type { DialState } from '../../lib/chrono/state'

const C = FACE_C

const STROKE = { live: 'stroke-live', ink: 'stroke-ink', muted: 'stroke-ink-muted' } as const

/** The disc's radius in the 200-unit box: 16 of the bezel's 20 px. */
export const DISC_R = 80

function Needle({ n, name }: { n: FaceNeedle; name: 'price' | 'ghost' }) {
  return (
    <g transform={rotateAt(n.angle)} className={STROKE[n.tone]} data-needle={name}>
      <line
        x1={C}
        y1={C}
        x2={C}
        y2={C - n.length}
        strokeWidth={n.width}
        strokeLinecap={n.dash ? 'butt' : 'round'}
        strokeDasharray={n.dash}
      />
    </g>
  )
}

export function HoldFace(p: {
  state: DialState
  /** The price the dial above shows, 0..1; null draws no needle. */
  price: number | null
  /** The price after the call, from the quote on screen; null draws no ghost. */
  ghost: number | null
  /** A new quote is loading: the ghost is a plain rule until it lands. */
  ghostPending?: boolean
}) {
  const f = faceModel(
    {
      state: p.state,
      price: p.price,
      model: null,
      timeLeft: 0,
      quote: p.ghost === null ? null : { after: p.ghost, pending: p.ghostPending === true },
      words: { side: '', now: 0 },
    },
    { surface: 'button' },
  )
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" className="absolute inset-0 size-full" data-face>
      {/* An ink edge keeps the paper apart from the ring once it closes in the same paper. */}
      <circle cx={C} cy={C} r={DISC_R} strokeWidth={6} className="fill-surface stroke-ink" />
      {f.ghost && <Needle n={f.ghost} name="ghost" />}
      {f.needles.map((n) => (
        <Needle key={n.meaning} n={n} name="price" />
      ))}
      {f.needles.length > 0 && <circle cx={C} cy={C} r={f.hub.r} className="fill-ink" />}
    </svg>
  )
}
