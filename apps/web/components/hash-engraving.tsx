// The evidence hash engraved round the result face's case (first screen v2 §2.1, §6 item 5): 16
// groups of 4 on a ring just outside the rim, aria-hidden (the LongId rows under "Check it
// yourself" are the readable copy). It is cut in rule-faint at first paint and turns ink only
// once this browser recomputed the hash and it matched; on a mismatch, each differing group takes
// the error rule beneath it and the error ink, so the difference reads by shape too. The ink and
// error layers fade in by opacity alone (`xfade`: 240 ms, 120 ms under reduced motion), never a
// colour transition. No hooks: the island renders it, and the server's HTML holds the faint ring.
import { arcPath, polar } from '../lib/chrono/geometry'
import { hashGroups } from '../lib/result-read'

/** The ring's box: the 200-unit face plus 18 units each side for the engraving. */
export const ENGRAVING_BOX = 236
const C = ENGRAVING_BOX / 2
/** The text's baseline radius; the face's rim is r97 inside the box's centre. */
const R_TEXT = 106
const R_RULE = 111.5
const STEP = 360 / 16

export type EngravingState = 'faint' | 'match' | 'mismatch'

export function HashEngraving({
  hash,
  state,
  differing = [],
}: {
  /** 64 hex: the hash on chain (our record's until the run read the chain). */
  hash: string
  state: EngravingState
  /** The groups (0-based) where the browser's hash differs, on a mismatch. */
  differing?: readonly number[]
}) {
  const groups = hashGroups(hash)
  const text = (g: string, i: number, className: string) => {
    // Each group upright along the ring, centred in its 22.5° sector, reading clockwise.
    const a = (i + 0.5) * STEP
    const p = polar(C, C, R_TEXT, a)
    return (
      <text
        key={`${className}-${i}`}
        x={p.x}
        y={p.y}
        transform={`rotate(${Math.round(a * 100) / 100} ${p.x} ${p.y})`}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={6.6}
        letterSpacing={0.6}
        className={className}
        data-hash-group={i}
      >
        {g}
      </text>
    )
  }
  return (
    <svg
      viewBox={`0 0 ${ENGRAVING_BOX} ${ENGRAVING_BOX}`}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full overflow-visible font-mono"
      data-engraving-hash={state}
    >
      <g className="fill-rule-faint" data-layer="faint">
        {groups.map((g, i) => text(g, i, 'fill-rule-faint'))}
      </g>
      <g
        className={`xfade transition-opacity duration-240 ease-out ${state === 'match' ? 'opacity-100' : 'opacity-0'}`}
        data-layer="ink"
      >
        {groups.map((g, i) => text(g, i, 'fill-ink'))}
      </g>
      <g
        className={`xfade transition-opacity duration-240 ease-out ${state === 'mismatch' ? 'opacity-100' : 'opacity-0'}`}
        data-layer="error"
      >
        {state === 'mismatch' &&
          differing.map((i) => {
            const g = groups[i]
            if (g === undefined) return null
            return (
              <g key={i} data-differs={i}>
                <path
                  d={arcPath(C, C, R_RULE, i * STEP + 3, (i + 1) * STEP - 3)}
                  fill="none"
                  strokeWidth={2}
                  strokeLinecap="butt"
                  className="stroke-error"
                />
                {text(g, i, 'fill-error')}
              </g>
            )
          })}
      </g>
    </svg>
  )
}
