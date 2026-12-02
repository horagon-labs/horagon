// The shot components both films share, in the product's own look (theme.ts: ivory, one ink,
// Space Grotesk for the product, JetBrains Mono for the machine). Text layers stay at four at
// most: the corner tag, one strip (the URL actually loaded, or the source a face is redrawn
// from), one caption, and a disclosure under-line where a price moves.
import type { CSSProperties, ReactNode } from 'react'
import {
  AbsoluteFill,
  Audio,
  interpolate,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import { bedVolume, srcOf } from '../components/Frame'
import { enter, leave } from '../components/motion'
import { C, FONT, MACHINE } from '../theme'
import { toFrame } from '../timeline'
import { type ClipSpec, stagedClip, zoomView } from './clip'
import type { FilmCut, VoiceSegment } from './timeline'
import type { Token } from './types'

export type FilmAudio = {
  /** The assembled voice track, in the public dir. */
  voice?: string
  /** The looped music bed, as long as the film. */
  music?: string
  musicVolume?: number
}

/** The bed's level at `ms`: down under the voice, up 6 dB in a gap over 1 s. */
export function duckAt(ms: number, segments: readonly VoiceSegment[]): number {
  const speaking = segments.some(
    (s) => ms >= s.atMs - 250 && ms <= s.atMs + (s.toMs - s.fromMs) + 600,
  )
  return speaking ? 1 : 2
}

/** Ivory, the corner tag, the voice and the bed under it. */
export function FilmFrame(p: {
  children: ReactNode
  audio?: FilmAudio
  cut: FilmCut
  cornerTag: string
}) {
  const { durationInFrames, fps } = useVideoConfig()
  const level = p.audio?.musicVolume ?? 0.12
  return (
    <AbsoluteFill style={{ background: C.surface, color: C.ink, fontFamily: FONT.product }}>
      {p.children}
      <CornerTag text={p.cornerTag} />
      {p.audio?.music && (
        <Audio
          src={srcOf(p.audio.music)}
          volume={(f) =>
            bedVolume(f, durationInFrames, fps, level) * duckAt((f / fps) * 1000, p.cut.segments)
          }
        />
      )}
      {p.audio?.voice && <Audio src={srcOf(p.audio.voice)} />}
    </AbsoluteFill>
  )
}

export function CornerTag(p: { text: string }) {
  return (
    <div
      style={{
        position: 'absolute',
        top: 26,
        right: 34,
        ...MACHINE,
        fontSize: 20,
        letterSpacing: '0.04em',
        color: C.ink,
        background: C.raised,
        border: `1.5px solid ${C.ink}`,
        borderRadius: 999,
        padding: '6px 16px',
      }}
    >
      {p.text}
    </div>
  )
}

/** The one strip: the URL a clip loaded, or the source a face is redrawn from. */
export function Strip(p: { text: string }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: 40,
        bottom: 22,
        maxWidth: 1840,
        ...MACHINE,
        fontSize: 19,
        color: C.muted,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {p.text}
    </div>
  )
}

/** A slot for a value not read yet: drawn plainly as one, never as a value. */
export function Slot(p: { name: string; size?: number }) {
  return (
    <span
      style={{
        ...MACHINE,
        fontSize: p.size ? p.size * 0.8 : undefined,
        background: C.sunk,
        border: `1.5px dashed ${C.error}`,
        color: C.error,
        borderRadius: 6,
        padding: '0 8px',
      }}
    >
      {`{{${p.name}}}`}
    </span>
  )
}

/** Text with its {{token}} slots marked. */
export function WithSlots(p: { text: string; size?: number }) {
  const parts = p.text.split(/(\{\{[a-z0-9_]+\}\})/i)
  return (
    <>
      {parts.map((s, i) => {
        const m = s.match(/^\{\{(.+)\}\}$/)
        const key = `${i}:${s}`
        return m ? (
          <Slot key={key} name={m[1] as string} size={p.size} />
        ) : (
          <span key={key}>{s}</span>
        )
      })}
    </>
  )
}

/** One caption at a time, on its span, over the bottom of the frame. */
export function FilmCaptions(p: { cut: FilmCut; size?: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const ms = (frame / fps) * 1000
  const all = p.cut.scenes.flatMap((s) => s.captions)
  const c = all.find((x) => ms >= x.span[0] && ms < x.span[1])
  if (!c) return null
  const size = p.size ?? 34
  const o = interpolate(ms, [c.span[0], c.span[0] + 120], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        bottom: 62,
        transform: 'translateX(-50%)',
        width: 1500,
        display: 'flex',
        justifyContent: 'center',
        opacity: o,
      }}
    >
      <div
        style={{
          background: C.raised,
          border: `1.5px solid ${C.ink}`,
          borderRadius: 14,
          padding: `${size * 0.36}px ${size * 0.7}px`,
          fontFamily: FONT.product,
          fontWeight: 500,
          fontSize: size,
          lineHeight: 1.28,
          textAlign: 'center',
          textWrap: 'balance',
        }}
      >
        <WithSlots text={c.caption.text} size={size} />
      </div>
    </div>
  )
}

/** A shot shown over its span, with a 240 ms fade at each cut. */
export function ShotSpan(p: { span: readonly [number, number]; children: ReactNode }) {
  const from = toFrame(p.span[0])
  const length = Math.max(1, toFrame(p.span[1]) - from)
  return (
    <Sequence from={from} durationInFrames={length} layout="none">
      <Fade length={length}>{p.children}</Fade>
    </Sequence>
  )
}

function Fade(p: { children: ReactNode; length: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const o = Math.min(enter(frame, 0, fps, 240), leave(frame, p.length, fps, 200))
  return <AbsoluteFill style={{ opacity: o }}>{p.children}</AbsoluteFill>
}

/** A captured clip, framed on ivory with the URL it loaded under it. */
export function ClipShot(p: { id: string; clip: ClipSpec }) {
  const frame = useCurrentFrame()
  const { durationInFrames, fps } = useVideoConfig()
  if (p.clip.crop) return <PhoneClip id={p.id} clip={p.clip} />
  const push = p.clip.push ?? 0
  const w = 1568
  const h = 882
  const view = p.clip.zoom ? zoomView(p.clip.zoom, Math.min(1, frame / (fps * 3)), w, h) : null
  const z = 1 + push * Math.min(1, frame / Math.max(1, durationInFrames))
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: (1920 - w) / 2,
          top: 72,
          width: w,
          height: h,
          overflow: 'hidden',
          borderRadius: 12,
          border: `1.5px solid ${C.ink}`,
          background: C.raised,
        }}
      >
        <OffthreadVideo
          src={staticFile(stagedClip(p.id))}
          muted
          style={
            view
              ? {
                  width: w,
                  height: h,
                  transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`,
                  transformOrigin: '0 0',
                }
              : { width: w, height: h, transform: `scale(${z})`, transformOrigin: '50% 40%' }
          }
        />
        {p.clip.burned && (
          <div
            style={{
              position: 'absolute',
              top: 16,
              left: 16,
              ...MACHINE,
              fontSize: 22,
              background: C.ink,
              color: C.raised,
              padding: '6px 12px',
              borderRadius: 6,
            }}
          >
            {p.clip.burned}
          </div>
        )}
      </div>
      <Strip text={p.clip.captured ? `${p.clip.url} · ${p.clip.captured}` : p.clip.url} />
    </AbsoluteFill>
  )
}

/** A phone-size take: its region of the staged clip alone, tall, with its note beside it. */
function PhoneClip(p: { id: string; clip: ClipSpec }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const crop = p.clip.crop as NonNullable<ClipSpec['crop']>
  const H = 900
  const s = H / crop.h
  const W = Math.round(crop.w * s)
  const view = p.clip.zoom
    ? zoomView(p.clip.zoom, Math.min(1, frame / (fps * 3)), W, H)
    : { z: 1, tx: 0, ty: 0 }
  const left = 700 - W / 2
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left,
          top: 36,
          width: W,
          height: H,
          overflow: 'hidden',
          borderRadius: 22,
          border: `2px solid ${C.ink}`,
          background: C.raised,
        }}
      >
        <div
          style={{
            width: W,
            height: H,
            transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`,
            transformOrigin: '0 0',
          }}
        >
          <OffthreadVideo
            src={staticFile(stagedClip(p.id))}
            muted
            style={{
              position: 'absolute',
              left: -crop.x * s,
              top: -crop.y * s,
              width: 1568 * s,
              height: 882 * s,
              maxWidth: 'none',
            }}
          />
        </div>
      </div>
      {p.clip.burned && (
        <div
          style={{
            position: 'absolute',
            left: left + W + 70,
            top: 300,
            width: 1920 - (left + W + 70) - 120,
            ...MACHINE,
            fontSize: 26,
            lineHeight: 1.5,
            color: C.muted,
            borderLeft: `4px solid ${C.brass}`,
            paddingLeft: 26,
          }}
        >
          {p.clip.burned}
        </div>
      )}
      <Strip text={p.clip.captured ? `${p.clip.url} · ${p.clip.captured}` : p.clip.url} />
    </AbsoluteFill>
  )
}

/** A centred card on ivory: the base of every drawn shot. */
export function Card(p: { children: ReactNode; width?: number; style?: CSSProperties }) {
  return (
    <AbsoluteFill
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        paddingBottom: 110,
      }}
    >
      <div style={{ width: p.width ?? 1500, ...p.style }}>{p.children}</div>
    </AbsoluteFill>
  )
}

/** A clearly marked stand-in for a shot or value that does not exist yet (draft only). */
export function Slate(p: { title: string; lines: string[]; tokens: Token[] }) {
  return (
    <Card width={1400}>
      <div
        style={{
          border: `4px dashed ${C.error}`,
          borderRadius: 18,
          padding: '56px 64px',
          background: C.raised,
          display: 'flex',
          flexDirection: 'column',
          gap: 26,
        }}
      >
        <div style={{ ...MACHINE, fontSize: 24, color: C.error, letterSpacing: '0.14em' }}>
          DRAFT · PLACEHOLDER
        </div>
        <div style={{ fontFamily: FONT.product, fontWeight: 500, fontSize: 64, lineHeight: 1.05 }}>
          {p.title}
        </div>
        {p.lines.map((l) => (
          <div key={l} style={{ fontSize: 28, lineHeight: 1.35, color: C.muted }}>
            {l}
          </div>
        ))}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
          {p.tokens.map((t) => (
            <div key={t.token} style={{ fontSize: 24, display: 'flex', gap: 14 }}>
              <Slot name={t.token} size={30} />
              <span style={{ color: C.muted }}>{t.source}</span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}

/** Lines of a real file at a named commit, the cited ones lit. Never typed: read by git show. */
export function CodeShot(p: {
  path: string
  commit: string
  first: number
  lines: string[]
  lit: readonly [number, number]
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const last = p.first + p.lines.length - 1
  return (
    <Card width={1640}>
      <div
        style={{
          border: `1.5px solid ${C.ink}`,
          borderRadius: 14,
          background: C.raised,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            ...MACHINE,
            fontSize: 22,
            padding: '16px 26px',
            borderBottom: `1.5px solid ${C.ruleFaint}`,
            color: C.muted,
          }}
        >
          {`${p.path}:${p.first}-${last} @ ${p.commit}`}
        </div>
        <div style={{ padding: '22px 0' }}>
          {p.lines.map((l, i) => {
            const n = p.first + i
            const on = n >= p.lit[0] && n <= p.lit[1]
            const a = on ? enter(frame, Math.round(fps * 0.5) + i * 4, fps, 420) : 0
            return (
              <div
                key={n}
                style={{
                  display: 'flex',
                  gap: 26,
                  padding: '6px 26px',
                  background: on ? `rgba(140, 118, 80, ${0.16 * a})` : 'transparent',
                  borderLeft: `4px solid ${on && a > 0.5 ? C.brass : 'transparent'}`,
                }}
              >
                <span
                  style={{
                    ...MACHINE,
                    fontSize: 24,
                    color: C.muted,
                    width: 56,
                    textAlign: 'right',
                  }}
                >
                  {n}
                </span>
                <span
                  style={{
                    ...MACHINE,
                    fontSize: 26,
                    lineHeight: 1.45,
                    color: on ? C.ink : C.muted,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {l || ' '}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </Card>
  )
}

/** One file's excerpt for CodePanels: its saved lines at a commit, the ranges shown, the lit lines. */
export interface CodePanel {
  path: string
  commit: string
  /** Every line of the file at `commit` (git show), 1-based by index + 1. */
  lines: readonly string[]
  /** The ranges shown, inclusive; a gap between two is drawn as ⋮. */
  ranges: ReadonlyArray<readonly [number, number]>
  /** The cited lines, lit. */
  lit: readonly number[]
}

/** The header a panel prints: `path:a-b, c-d @ commit`. */
export const panelHeader = (p: Pick<CodePanel, 'path' | 'commit' | 'ranges'>) =>
  `${p.path}:${p.ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ')} @ ${p.commit}`

/**
 * Excerpts of real files at named commits, one panel per file, stacked: each line is the saved
 * line at its number (never typed), the cited lines lit. The type size follows the line count.
 */
export function CodePanels(p: { panels: readonly CodePanel[]; size?: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const rows = p.panels.reduce(
    (a, x) => a + x.ranges.reduce((b, [s, e]) => b + e - s + 1, 0) + x.ranges.length + 1,
    0,
  )
  const size = p.size ?? Math.max(17, Math.min(26, Math.floor(760 / Math.max(1, rows) / 1.5)))
  let k = 0
  return (
    <Card width={1700}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {p.panels.map((x) => (
          <div
            key={`${x.path}@${x.commit}`}
            style={{
              border: `1.5px solid ${C.ink}`,
              borderRadius: 14,
              background: C.raised,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                ...MACHINE,
                fontSize: Math.min(22, size),
                padding: '12px 24px',
                borderBottom: `1.5px solid ${C.ruleFaint}`,
                color: C.muted,
              }}
            >
              {panelHeader(x)}
            </div>
            <div style={{ padding: '10px 0' }}>
              {x.ranges.map(([s, e], r) => (
                <div key={`${s}-${e}`}>
                  {r > 0 && (
                    <div style={{ ...MACHINE, fontSize: size, color: C.muted, paddingLeft: 40 }}>
                      ⋮
                    </div>
                  )}
                  {Array.from({ length: e - s + 1 }, (_, i) => s + i).map((n) => {
                    const on = x.lit.includes(n)
                    k += 1
                    const a = on ? enter(frame, Math.round(fps * 0.5) + k * 2, fps, 420) : 0
                    const text = x.lines[n - 1]
                    if (text === undefined) throw new Error(`${x.path}@${x.commit}: no line ${n}`)
                    return (
                      <div
                        key={n}
                        style={{
                          display: 'flex',
                          gap: 22,
                          padding: '2px 24px',
                          background: on ? `rgba(140, 118, 80, ${0.16 * a})` : 'transparent',
                          borderLeft: `4px solid ${on && a > 0.5 ? C.brass : 'transparent'}`,
                        }}
                      >
                        <span
                          style={{
                            ...MACHINE,
                            fontSize: size * 0.9,
                            color: C.muted,
                            minWidth: size * 2.6,
                            textAlign: 'right',
                            lineHeight: 1.45,
                          }}
                        >
                          {n}
                        </span>
                        <span
                          style={{
                            ...MACHINE,
                            fontSize: size,
                            lineHeight: 1.45,
                            color: on ? C.ink : C.muted,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                          }}
                        >
                          {text || ' '}
                        </span>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

/** A real terminal session's printed text, revealed line by line, its waits shortened. */
export function TerminalShot(p: {
  command: string
  lines: string[]
  label: string
  perLineMs?: number
  /** The type size (default 21). */
  size?: number
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const ms = (frame / fps) * 1000
  const shown = Math.floor(Math.max(0, ms - 500) / (p.perLineMs ?? 160))
  return (
    <Card width={1700}>
      <div
        style={{
          background: C.ink,
          color: C.raised,
          borderRadius: 14,
          padding: '26px 32px',
          ...MACHINE,
          fontSize: p.size ?? 21,
          lineHeight: 1.42,
          height: 780,
          overflow: 'hidden',
        }}
      >
        <div style={{ color: C.brass }}>{`$ ${p.command}`}</div>
        {p.lines.slice(0, shown).map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a printed line's place is its identity (lines repeat)
          <div key={i} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {l || ' '}
          </div>
        ))}
      </div>
      <div style={{ ...MACHINE, fontSize: 20, color: C.muted, marginTop: 14 }}>{p.label}</div>
    </Card>
  )
}

/** A long id in mono groups of 4. */
export const groups4 = (s: string) => s.match(/.{1,4}/g)?.join(' ') ?? s
/** "32tQ…Bnrc" */
export const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`

/** A transaction drawn from its devnet read: rows of label and value. */
export function ChainCard(p: {
  head: string
  sig: string
  rows: Array<[string, string]>
  foot: string
}) {
  return (
    <Card width={1560}>
      <div
        style={{
          border: `1.5px solid ${C.ink}`,
          borderRadius: 14,
          background: C.raised,
          padding: '36px 44px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        <div style={{ fontWeight: 500, fontSize: 40 }}>{p.head}</div>
        <div style={{ ...MACHINE, fontSize: 23, color: C.ink, lineHeight: 1.45 }}>
          {groups4(p.sig)}
        </div>
        <div style={{ height: 1.5, background: C.ruleFaint }} />
        {p.rows.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', gap: 24, fontSize: 28 }}>
            <span style={{ width: 360, color: C.muted }}>{k}</span>
            <span style={{ ...MACHINE }}>{v}</span>
          </div>
        ))}
        <div style={{ ...MACHINE, fontSize: 19, color: C.muted, wordBreak: 'break-all' }}>
          {p.foot}
        </div>
      </div>
    </Card>
  )
}

/** A quoted passage of a committed file, with its path, commit and commit time. */
export function QuoteCard(p: { header: string; text: string }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a = enter(frame, 0, fps, 720)
  return (
    <Card width={1500}>
      <div style={{ ...MACHINE, fontSize: 22, color: C.muted, marginBottom: 30 }}>{p.header}</div>
      <div
        style={{
          opacity: a,
          transform: `translateY(${(1 - a) * 16}px)`,
          borderLeft: `6px solid ${C.brass}`,
          paddingLeft: 40,
          fontSize: 50,
          lineHeight: 1.25,
          fontWeight: 500,
          whiteSpace: 'pre-wrap',
        }}
      >
        {p.text}
      </div>
    </Card>
  )
}
