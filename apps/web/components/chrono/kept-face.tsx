// The kept face, server-rendered (first-screen v2 §2, R18): it ships no JS. It draws what
// `faceModel` decided and nothing else, so the hero, the receipt and the result read show the
// same face the client Dial draws for the same market. Every part carries its meaning, band,
// primitive and form as data attributes: the shape-grammar and density tests read them.
import {
  FACE_C,
  type FaceInput,
  type FaceModel,
  type FaceSurface,
  faceModel,
  rotateAt,
  type Shape,
} from '../../lib/chrono/face'

const C = FACE_C

const STROKE = {
  live: 'stroke-live',
  ink: 'stroke-ink',
  muted: 'stroke-ink-muted',
  error: 'stroke-error',
} as const

/** A needle's fill: only the receipt's, ink or muted (live never fills a needle). */
const FILL = {
  live: 'fill-ink',
  ink: 'fill-ink',
  muted: 'fill-ink-muted',
  error: 'fill-error',
} as const

/** The data attributes of one drawn part. */
const sig = (s: Shape) => ({
  'data-meaning': s.meaning,
  'data-band': s.band,
  'data-primitive': s.primitive,
  'data-form': s.form,
})

const cls = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

export interface KeptFaceProps {
  input: FaceInput
  surface: FaceSurface
  /** The rendered size in px the marks are sized for; the surface's smallest when left out. */
  size?: number
  /**
   * What the number means: "ATL's chance". Inside the face under the number from 224 px up;
   * below that, under the face, so a bare percent never names no side (§2.1).
   */
  caption?: string
  /** Show the face's words under it (default true); they are its text alternative then. */
  words?: boolean
  className?: string
}

/** The face itself: the SVG and the number, `aria-hidden` (the words or the label speak). */
export function FaceSvg({
  f,
  sheet = 'fill-surface-raised',
}: {
  f: FaceModel
  /** The sheet's fill: white on paper; paper where the face sits on a white card. */
  sheet?: 'fill-surface-raised' | 'fill-surface'
}) {
  const rim = f.case
  const needleLine = (n: FaceModel['needles'][number], key: string) =>
    n.d ? (
      <path
        key={key}
        d={n.d}
        strokeWidth={n.width}
        strokeLinejoin="round"
        className={
          n.hollow ? cls('fill-surface-raised', STROKE[n.tone]) : cls(FILL[n.tone], STROKE[n.tone])
        }
        {...sig(n)}
      />
    ) : (
      <g
        key={key}
        transform={rotateAt(n.angle)}
        className={STROKE[n.tone]}
        data-needle="price"
        {...sig(n)}
      >
        <line
          x1={C}
          y1={C + 8}
          x2={C}
          y2={C - n.length}
          strokeWidth={n.width}
          // A dashed needle (toward a proposal) gets butt caps, as the dashed ring does: round
          // ones would eat half the stroke into each end of every gap.
          strokeLinecap={n.dash ? 'butt' : 'round'}
          strokeDasharray={n.dash}
        />
      </g>
    )
  return (
    <svg
      viewBox="0 0 200 200"
      aria-hidden="true"
      className="absolute inset-0 size-full overflow-visible"
    >
      {/* A flat white sheet: no gradient, no shadow. */}
      <circle cx={C} cy={C} r={97} className={sheet} data-sheet />
      {f.case &&
        (f.case.cut ? (
          <path
            d={f.case.cut}
            fill="none"
            strokeWidth={f.case.width}
            className={STROKE[f.case.tone]}
            data-rim
            {...sig(f.case)}
          />
        ) : (
          <g className={STROKE[f.case.tone]} fill="none" data-rim {...sig(f.case)}>
            {f.case.radii.map((r) => (
              <circle key={r} cx={C} cy={C} r={r} strokeWidth={rim?.width} />
            ))}
          </g>
        ))}
      {f.stale && (
        <path
          d={f.stale.d}
          fill="none"
          strokeWidth={f.stale.width}
          className="stroke-error"
          data-stale
          {...sig(f.stale)}
        />
      )}
      {f.track && (
        <circle
          cx={C}
          cy={C}
          r={89}
          fill="none"
          strokeWidth={f.track.width}
          strokeDasharray={f.track.dash}
          className={f.track.dash ? 'stroke-rule' : 'stroke-rule-faint'}
          data-track={f.track.form}
        />
      )}
      {f.ring && (
        <path
          d={f.ring.d}
          fill="none"
          strokeWidth={f.ring.width}
          // A dashed ring gets butt caps: round ones would fill the dashes' gaps.
          strokeLinecap={f.ring.dash ? 'butt' : 'round'}
          strokeDasharray={f.ring.dash}
          className={STROKE[f.ring.tone]}
          data-ring
          data-share={Math.round(f.ring.share * 1000) / 1000}
          {...sig(f.ring)}
        />
      )}
      {f.ticks && (
        <g
          className={cls(
            'stroke-ink-muted',
            f.ticks.blink && 'animate-blink',
            f.ticks.recede && 'opacity-40',
          )}
          data-ticks={f.ticks.lines.length}
          {...sig(f.ticks)}
        >
          {f.ticks.lines.map((l) => (
            <line
              key={`${l.a.x},${l.a.y}`}
              x1={l.a.x}
              y1={l.a.y}
              x2={l.b.x}
              y2={l.b.y}
              strokeWidth={l.width}
            />
          ))}
        </g>
      )}
      {f.wedge && (
        <path
          d={f.wedge.d}
          fill="none"
          strokeWidth={f.wedge.width}
          strokeLinejoin="round"
          className="stroke-ink"
          {...sig(f.wedge)}
        />
      )}
      {f.modelArc && (
        <path
          d={f.modelArc.d}
          fill="none"
          strokeWidth={f.modelArc.width}
          strokeDasharray={f.modelArc.dash}
          className="stroke-ink"
          data-model-arc
          {...sig(f.modelArc)}
        />
      )}
      {f.pending && (
        <path
          d={f.pending.d}
          strokeWidth={f.pending.width}
          strokeDasharray={f.pending.dash}
          className={f.pending.form === 'fill-25' ? 'fill-ink/25' : 'fill-none stroke-ink'}
          {...sig(f.pending)}
        />
      )}
      {f.receiptTicks.map((t) => (
        <path
          key={t.meaning}
          d={t.d}
          strokeWidth={t.width}
          strokeLinejoin="round"
          className={t.form === 'hollow' ? 'fill-surface-raised stroke-ink' : 'fill-ink stroke-ink'}
          {...sig(t)}
        />
      ))}
      {f.closeIndex && (
        <g transform={rotateAt(f.closeIndex.angle)} data-close-index {...sig(f.closeIndex)}>
          <line
            x1={C}
            y1={C - f.closeIndex.to}
            x2={C}
            y2={C - f.closeIndex.from}
            strokeWidth={f.closeIndex.width}
            className="stroke-brass"
          />
        </g>
      )}
      {f.model && <path d={f.model.d} className="fill-ink" data-model {...sig(f.model)} />}
      {f.ghost && (
        <g
          transform={rotateAt(f.ghost.angle)}
          className={cls(STROKE[f.ghost.tone], f.ghost.shake && 'animate-shake')}
          data-needle="ghost"
          {...sig(f.ghost)}
        >
          <line
            x1={C}
            y1={C}
            x2={C}
            y2={C - f.ghost.length}
            strokeWidth={f.ghost.width}
            strokeDasharray={f.ghost.dash}
          />
        </g>
      )}
      {f.needles.map((n) => needleLine(n, n.meaning))}
      {f.stopPin && (
        <circle
          cx={f.stopPin.at.x}
          cy={f.stopPin.at.y}
          r={f.stopPin.r}
          strokeWidth={f.stopPin.width}
          className="fill-surface-raised stroke-brass"
          data-stop-pin
          {...sig(f.stopPin)}
        />
      )}
      {f.numerals.map((n) => (
        <text
          key={n.text}
          x={n.at.x}
          y={n.at.y}
          textAnchor="middle"
          dominantBaseline="middle"
          strokeWidth={2.5}
          strokeLinejoin="round"
          paintOrder="stroke"
          fontSize={n.size}
          className="fill-ink-muted stroke-surface-raised font-mono"
        >
          {n.text}
        </text>
      ))}
      {f.entry &&
        // ◆ in Live blue, or ink on a quiet face (last night's, Practice on `/`).
        (f.entry.tone === 'live' ? (
          <path d={f.entry.d} className="fill-live" data-entry {...sig(f.entry)} />
        ) : (
          <path d={f.entry.d} className="fill-ink" data-entry {...sig(f.entry)} />
        ))}
      {f.needles.length > 0 && (
        <>
          <circle cx={C} cy={C} r={f.hub.r} className="fill-ink" data-hub />
          <circle cx={C} cy={C} r={f.hub.pin} className="fill-surface-raised" />
        </>
      )}
      {f.engraving && (
        <text
          x={f.engraving.at.x}
          y={f.engraving.at.y}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={f.engraving.size}
          letterSpacing={f.engraving.text.length > 3 ? 1.6 : 0.4}
          className="fill-ink-muted font-mono uppercase"
          data-engraving
          {...sig(f.engraving)}
        >
          {f.engraving.text}
        </text>
      )}
    </svg>
  )
}

/**
 * The server face (R18): `faceModel(input, { surface, size })` drawn as SVG with the number on
 * paper over it. A first paint and the final layout at once: the box is square at its width.
 */
export function KeptFace(p: KeptFaceProps) {
  const f = faceModel(p.input, { surface: p.surface, size: p.size })
  const words = p.words !== false && f.lines.length > 0
  // The caption fits between the number and the 0 / 100 numerals from 224 px up (§2.4); below
  // that it goes under the face, so the side is still named beside the percent.
  const big = f.size >= 224
  const below = !big && Boolean(p.caption) && f.number !== null
  // The number and its caption are drawn aria-hidden; this says them, in the caption's words
  // when there is one ("ATL's chance 6%").
  const spoken = f.spoken && p.caption && f.number ? `${p.caption} ${f.number.text}%` : f.spoken
  const label = f.row === 'loading' ? f.label : [...f.lines, spoken].filter(Boolean).join('. ')
  return (
    <figure
      data-kept-face
      data-row={f.row}
      data-state={p.input.state}
      data-surface={f.surface}
      data-size={f.size}
      className={cls('m-0', p.className)}
    >
      <div
        {...(words ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
        className="@container relative aspect-square w-full"
      >
        <FaceSvg f={f} />
        {f.number && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-[53%] flex flex-col items-center gap-0.5 text-center"
            data-number
          >
            <span
              className={cls(
                'flex items-baseline bg-surface-raised font-mono leading-none tabular-nums',
                f.number.tone === 'ink' ? 'text-ink' : 'text-ink-muted',
              )}
              style={{ fontSize: 'clamp(1rem, 13.5cqw, 2.75rem)' }}
            >
              {f.number.text}
              {f.number.percent && <span style={{ fontSize: '0.45em' }}>%</span>}
            </span>
            {big && p.caption && (
              <span
                className="max-w-[78%] bg-surface-raised text-12 uppercase tracking-[0.14em] text-ink-muted"
                data-caption
              >
                {p.caption}
              </span>
            )}
          </div>
        )}
      </div>
      {below && (
        <div
          aria-hidden="true"
          className="mt-1 text-center text-12 uppercase tracking-[0.14em] text-ink-muted"
          data-caption
        >
          {p.caption}
        </div>
      )}
      {words && (
        <figcaption className="mt-3 space-y-1 text-pretty text-13 text-ink-muted" data-lines>
          {f.lines.map((line, k) => (
            <p key={line} className={k === 0 ? 'text-ink' : undefined}>
              {line}
            </p>
          ))}
          {spoken && (
            <p className="sr-only" data-spoken>
              {spoken}
            </p>
          )}
        </figcaption>
      )}
    </figure>
  )
}
