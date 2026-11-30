// A long id in full, never shortened (skill §3.2): mono, groups of 4 on a fixed grid, with a
// hanging label, so two values compare row by row.
import { C, MACHINE } from '../theme'

export const groupsOf4 = (value: string): string[] => value.match(/.{1,4}/g) ?? []

/** The groups with their offset in the value, which keys them. */
const placed = (value: string) => groupsOf4(value).map((text, k) => ({ at: k * 4, text }))

export function LongId(p: {
  label: string
  value: string
  /** Groups per row. */
  perRow: number
  fontSize: number
  labelWidth: number
  /** 0..1: how many groups are drawn (the check reading the value), all by default. */
  shown?: number
  tone?: 'ink' | 'muted'
}) {
  const groups = placed(p.value)
  const visible = Math.ceil(groups.length * (p.shown ?? 1))
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: p.label ? p.fontSize * 0.8 : 0 }}>
      <div
        style={{
          whiteSpace: 'pre-line',
          lineHeight: 1.5,
          width: p.labelWidth,
          flex: 'none',
          fontFamily: MACHINE.fontFamily,
          fontSize: p.fontSize * 0.72,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: C.muted,
        }}
      >
        {p.label}
      </div>
      <div
        style={{
          ...MACHINE,
          display: 'grid',
          gridTemplateColumns: `repeat(${p.perRow}, 4ch)`,
          columnGap: '0.6ch',
          rowGap: p.fontSize * 0.28,
          fontSize: p.fontSize,
          lineHeight: 1.2,
          color: p.tone === 'muted' ? C.muted : C.ink,
        }}
      >
        {groups.map((g) => (
          <span key={g.at} style={{ opacity: g.at / 4 < visible ? 1 : 0 }}>
            {g.text}
          </span>
        ))}
      </div>
    </div>
  )
}
