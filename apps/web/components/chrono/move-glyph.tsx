// The legend of the dial's move ticks (M4): the same three marks, drawn small before the counts
// under the dial, so each shape and colour is named in words right after the price. A face mark,
// so its brass stays a dial's brass (v2 §8.1). No hooks: the server can render it.
import type { MoveBy } from '../../lib/chrono/moves'

export function MoveGlyph({ by }: { by: MoveBy }) {
  return (
    <svg
      viewBox="0 0 10 10"
      aria-hidden="true"
      className="mr-1 inline-block size-2.5 align-[-1px]"
      data-move-glyph={by}
    >
      {by === 'agent' ? (
        <line x1={5} y1={0.5} x2={5} y2={9.5} strokeWidth={2} className="stroke-brass" />
      ) : by === 'fan' ? (
        <circle cx={5} cy={5} r={3} className="fill-ink" />
      ) : (
        <rect
          x={2}
          y={2}
          width={6}
          height={6}
          strokeWidth={1.2}
          className="fill-surface-raised stroke-ink-muted"
        />
      )}
    </svg>
  )
}
