// A call on the face (first screen v2 §2.3 rows 8-10, §2.2 "inner band" and "marks"), as
// `faceModel` decides it, so the crown's dial and the kept face draw the same call the same way:
// - asked: a filled sector (25 % ink) in the inner band, from the needle to the ghost;
// - unsure: the same sector as a dotted outline, no fill;
// - recorded: the band clears and two receipt ticks stay, hollow before and filled after.
// CallMarks is a group inside the crown Dial's own 200-unit SVG (its `marks`); ReceiptFace is the
// receipt card's 64 px face: the price before as a hollow needle, after as a solid one, and the ◆
// at the fill's average. Both are part of the crown's chunk, loaded on intent (spec 11.3).
import { faceModel } from '../../lib/chrono/face'
import type { DialState } from '../../lib/chrono/state'
import { FaceSvg } from './kept-face'

export type CallMark = 'asked' | 'unsure' | 'recorded'

export function CallMarks(p: {
  state: DialState
  kind: CallMark
  /** YES prices, as the crown Dial draws them. */
  before: number
  after: number
  surface: 'sheet' | 'inline'
}) {
  const f = faceModel(
    {
      state: p.state,
      price: p.before,
      model: null,
      timeLeft: 1,
      call: { kind: p.kind, before: p.before, after: p.after },
      words: { side: '', now: 0 },
    },
    { surface: p.surface },
  )
  return (
    <g data-call={p.kind}>
      {f.pending && (
        <path
          // The band fades in (160 ms, or the 120 ms crossfade under reduced motion, §9).
          key={f.pending.meaning}
          d={f.pending.d}
          strokeWidth={f.pending.width}
          strokeDasharray={f.pending.dash}
          className={`call-band xfade ${f.pending.form === 'fill-25' ? 'fill-ink/25' : 'fill-none stroke-ink'}`}
          data-meaning={f.pending.meaning}
          data-form={f.pending.form}
        />
      )}
      {f.receiptTicks.map((t) => (
        <path
          key={t.meaning}
          d={t.d}
          strokeWidth={t.width}
          strokeLinejoin="round"
          className={t.form === 'hollow' ? 'fill-surface-raised stroke-ink' : 'fill-ink stroke-ink'}
          data-meaning={t.meaning}
          data-form={t.form}
        />
      ))}
    </g>
  )
}

/**
 * The receipt's 64 px face (§3.5, §2.4 "Receipt face 64"), drawn aria-hidden: the words say it.
 * No rim and no ring at this size (§2.4), so its sheet is paper on the white card: the needles
 * read as a face's, not as a stray stroke.
 */
export function ReceiptFace(p: {
  /** The bought side's price before the call and after it, 0..1. */
  before: number
  after: number
  /** The fill's average price on that side: the ◆. */
  entry: number | null
}) {
  const f = faceModel(
    {
      state: 'live',
      price: p.after,
      model: null,
      timeLeft: 0,
      receipt: { before: p.before, after: p.after },
      entry: p.entry,
      words: { side: '', now: 0 },
    },
    { surface: 'receipt' },
  )
  return (
    <div aria-hidden="true" className="receipt-face relative size-16 shrink-0" data-receipt-face>
      <FaceSvg f={f} sheet="fill-surface" />
    </div>
  )
}
