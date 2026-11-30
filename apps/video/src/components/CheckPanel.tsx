// The result being checked: the sha256 of the published evidence beside the hash stored on chain
// (both from the replayed /verify checks), the verdict in the web's own words, then the proposal
// and finalize signatures in full, grouped in 4s, in the machine voice.
import { useCurrentFrame, useVideoConfig } from 'remotion'
import { CHECK, readLine, sigLabel } from '../copy'
import type { StoryGame } from '../story'
import { C, FONT, MACHINE } from '../theme'
import { LongId } from './LongId'
import { enter } from './motion'

function Tick({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx={8} cy={8} r={7.25} fill="none" stroke={C.ink} strokeWidth={1.5} />
      <path
        d="M4.8 8.3 L7 10.4 L11.3 5.8"
        fill="none"
        stroke={C.ink}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function CheckPanel(p: {
  game: StoryGame
  at: number
  s: number
  /** Groups per row for the hashes and the signatures. */
  perRow: number
  stacked: boolean
  width: number
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const r = p.game.result
  if (!r) return null
  const s = p.s
  const sec = (x: number) => p.at + Math.round(x * fps)
  const fs = 30 * s
  const labelWidth = (p.stacked ? 0 : p.width > 1000 ? 300 : 250) * s
  const row = (label: string, value: string, from: number) => (
    <div style={{ opacity: enter(frame, sec(from), fps, 240) }}>
      {p.stacked ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 * s }}>
          <div
            style={{
              ...MACHINE,
              fontSize: 22 * s,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: C.muted,
            }}
          >
            {label.replaceAll('\n', ' · ')}
          </div>
          <LongId label="" value={value} perRow={p.perRow} fontSize={fs} labelWidth={0} />
        </div>
      ) : (
        <LongId
          label={label}
          value={value}
          perRow={p.perRow}
          fontSize={fs}
          labelWidth={labelWidth}
        />
      )}
    </div>
  )
  const match = enter(frame, sec(1.5), fps, 420)
  // Every signature shown was read from the chain and carries this GameMarket.
  const onMarket = [r.proposeSig, r.finalizeSig].every(
    (sig, k) => !sig || r.sigOnMarket[k] === true,
  )
  const sigs = [
    [CHECK.propose, r.proposeSig, r.sigStatus[0], r.sigOnMarket[0]],
    [CHECK.finalize, r.finalizeSig, r.sigStatus[1], r.sigOnMarket[1]],
  ] as const
  return (
    <div style={{ width: p.width, display: 'flex', flexDirection: 'column', gap: 30 * s }}>
      <div
        style={{
          fontFamily: FONT.product,
          fontWeight: 500,
          fontSize: 64 * s,
          letterSpacing: '-0.015em',
          lineHeight: 1.06,
          color: C.ink,
          opacity: enter(frame, p.at, fps, 420),
        }}
      >
        {CHECK.title}
      </div>
      {row(CHECK.computed, r.computedHash, 0.25)}
      {row(CHECK.onChain, r.onChainHash, 0.8)}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16 * s,
          opacity: match,
          transform: `translateY(${(1 - match) * 10 * s}px)`,
          fontFamily: FONT.product,
          fontWeight: 500,
          fontSize: 34 * s,
          color: C.ink,
          textWrap: 'balance',
        }}
      >
        <Tick size={40 * s} />
        <span style={{ flex: 1 }}>{r.verdict}</span>
      </div>
      {sigs.map(([kind, sig, status, onIt], k) =>
        sig ? (
          <div key={kind}>
            {row(sigLabel(kind, status ?? null, onIt ?? null), sig, 2.2 + k * 0.5)}
          </div>
        ) : null,
      )}
      <div
        style={{
          ...MACHINE,
          fontSize: 22 * s,
          lineHeight: 1.6,
          color: C.muted,
          opacity: enter(frame, sec(3.1), fps, 240),
        }}
      >
        {onMarket && <div>{CHECK.bothOnMarket}</div>}
        <div>{readLine(r.rpc)}</div>
      </div>
    </div>
  )
}
