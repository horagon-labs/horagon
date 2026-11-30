'use client'
// A needle that swings on a CSS spring (spec 2.4, 9; M4). The `transform` attribute always
// holds the newest angle, so the server's first frame, a re-render and a test all read the true
// price. A move then plays as `.needle-swing` (app/globals.css): an inner group starts turned back
// to the old angle and runs to 0 on a `linear()` spring sampled in lib/chrono/motion-tokens.ts.
// The overshoot grows with the size of the move (A2, R8: clutch.ts springBounce picks the
// curve). Only `transform` animates, on the compositor, with no script per frame. Reduced
// motion: the needle jumps, and the old and the new needle crossfade in 120 ms. The Buzzer stop (`cut`) and a return after more than 10 s away jump with no swing. A move that
// lands mid-swing starts from the last price, not from the angle drawn: prices come every 3 s and
// a swing lasts 650 ms, so that is rare, and it costs a step of the swing left, never the price.
import { type CSSProperties, type ReactNode, useState } from 'react'
import { springBounce } from '../../lib/chrono/clutch'
import { useMotionReduced } from '../../lib/chrono/feel'
import { SWEEP } from '../../lib/chrono/geometry'
import { needleBounce } from '../../lib/chrono/motion-tokens'
import { justReturned } from '../../lib/chrono/now'

export const rotateAbout = (angle: number, center = 100): string =>
  `rotate(${Math.round(angle * 100) / 100} ${center} ${center})`

interface Move {
  angle: number
  /** The angle before the newest move. */
  from: number
  /** Moves seen on this page: a key, so each move plays once. */
  n: number
  /** Reduced motion at the move: a crossfade; else `swing` decides. */
  fade: boolean
  swing: boolean
  /** The sampled curve of this move's bounce (the sweep is the whole price, 0..1). */
  bounce: number
}

export function Needle(props: {
  angle: number
  kind: 'price' | 'ghost'
  center?: number
  className?: string
  /** The Buzzer stop: the needle stands where it is, no swing left. */
  cut?: boolean
  children: ReactNode
}) {
  const { angle, center = 100 } = props
  const reduced = useMotionReduced()
  const cut = props.cut === true
  const [move, setMove] = useState<Move>({
    angle,
    from: angle,
    n: 0,
    fade: false,
    swing: false,
    bounce: 0,
  })
  if (move.angle !== angle) {
    // A new price: decided once, during render, so the move and its frame commit together.
    const still = cut || justReturned()
    setMove({
      angle,
      from: move.angle,
      n: move.n + 1,
      fade: reduced && !still,
      swing: !reduced && !still,
      bounce: needleBounce(springBounce((angle - move.angle) / SWEEP)),
    })
  }
  const swing = move.swing && !cut
  const cls = props.className ?? ''
  const at = rotateAbout(angle, center)
  return (
    <>
      {move.fade && (
        // The old needle fades out where it stood while the new one fades in (reduced motion).
        <g
          key={`was-${move.n}`}
          transform={rotateAbout(move.from, center)}
          className={`${cls} xfade xfade-out`}
          data-needle-was={props.kind}
        >
          {props.children}
        </g>
      )}
      <g
        key={move.fade ? `now-${move.n}` : 'now'}
        transform={at}
        className={move.fade ? `${cls} xfade xfade-in` : cls || undefined}
        data-needle={props.kind}
      >
        {swing ? (
          <g
            key={move.n}
            className="needle-swing"
            style={
              {
                '--needle-from': `${Math.round((move.from - angle) * 100) / 100}deg`,
                transformOrigin: `${center}px ${center}px`,
              } as CSSProperties
            }
            data-swing
            data-bounce={move.bounce}
          >
            {props.children}
          </g>
        ) : (
          props.children
        )}
      </g>
    </>
  )
}
