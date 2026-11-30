'use client'
// A needle that swings on one CSS spring (spec 2.4, 9; M4). The `transform` attribute always
// holds the newest angle, so the server's first frame, a re-render and a test all read the true
// price. A move then plays as `.needle-swing` (app/globals.css): an inner group starts turned back
// to the old angle and runs to 0 on the `linear()` spring sampled from NEEDLE_SPRING
// (lib/chrono/motion-tokens.ts). Only `transform` animates, on the compositor, with no script per
// frame. Reduced motion: the needle jumps, and the old and the new needle crossfade in 120 ms.
// The Buzzer stop (`cut`) and a return after more than 10 s away jump with no swing. A move that
// lands mid-swing starts from the last price, not from the angle drawn: prices come every 3 s and
// a swing lasts 650 ms, so that is rare, and it costs a step of the swing left, never the price.
import { type CSSProperties, type ReactNode, useState } from 'react'
import { useMotionReduced } from '../../lib/chrono/feel'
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
  const [move, setMove] = useState<Move>({ angle, from: angle, n: 0, fade: false, swing: false })
  if (move.angle !== angle) {
    // A new price: decided once, during render, so the move and its frame commit together.
    const still = cut || justReturned()
    setMove({
      angle,
      from: move.angle,
      n: move.n + 1,
      fade: reduced && !still,
      swing: !reduced && !still,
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
