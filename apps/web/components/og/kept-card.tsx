// The kept face on a share image (UI v2 M6), drawn by next/og (Satori) at 1200 × 630. Satori
// takes inline styles only, every element with more than one child is a flex box, and an inline
// SVG is drawn as an image, so the face here is `faceModel`'s own layers with their colours as
// attributes, and its text (the numerals, the big number, "6×") is laid over it as HTML in the
// card's own fonts (assets/fonts, served from this site). Server only: a share image ships no JS.
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { FACE_C, type FaceModel, faceModel, rotateAt } from '../../lib/chrono/face'
import { ROLES } from '../../lib/chrono/tokens'
import { MARK_COLORS } from '../../lib/icons'
import { CARD_FACE_PX, CARD_SURFACE, type KeptCard } from '../../lib/og-card'
import { DialMark } from '../chrono/dial-mark'
import { CARD_NOTICE_STYLE } from '../share-card'

const C = FACE_C

/** The roles of app/globals.css (lib/chrono/tokens.ts ROLES), as SVG and style values. */
const INK = ROLES.ink
const MUTED = ROLES['ink-muted']
const PAPER = ROLES.surface
const RAISED = ROLES['surface-raised']
const BRASS = ROLES.brass
const RULE = ROLES.rule
const RULE_FAINT = ROLES['rule-faint']

const TONE = { live: ROLES.live, ink: INK, muted: MUTED, error: ROLES.error } as const

/** The card's two voices (§8.2): the product in Space Grotesk, the machine in JetBrains Mono. */
export const SANS = 'Space Grotesk'
export const MONO = 'JetBrains Mono'

/** The face's layers as SVG, the same parts in the same order as the server KeptFace draws. */
function FaceLayers({ f, px }: { f: FaceModel; px: number }) {
  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 200 200"
      aria-hidden="true"
      style={{ position: 'absolute', left: 0, top: 0 }}
    >
      <circle cx={C} cy={C} r={97} fill={RAISED} />
      {f.case &&
        (f.case.cut ? (
          <path d={f.case.cut} fill="none" strokeWidth={f.case.width} stroke={TONE[f.case.tone]} />
        ) : (
          f.case.radii.map((r) => (
            <circle
              key={r}
              cx={C}
              cy={C}
              r={r}
              fill="none"
              strokeWidth={f.case?.width}
              stroke={TONE[f.case?.tone ?? 'ink']}
            />
          ))
        ))}
      {f.stale && (
        <path d={f.stale.d} fill="none" strokeWidth={f.stale.width} stroke={TONE.error} />
      )}
      {f.track && (
        <circle
          cx={C}
          cy={C}
          r={89}
          fill="none"
          strokeWidth={f.track.width}
          strokeDasharray={f.track.dash}
          stroke={f.track.dash ? RULE : RULE_FAINT}
        />
      )}
      {f.ring && (
        <path
          d={f.ring.d}
          fill="none"
          strokeWidth={f.ring.width}
          strokeLinecap={f.ring.dash ? 'butt' : 'round'}
          strokeDasharray={f.ring.dash}
          stroke={TONE[f.ring.tone]}
        />
      )}
      {f.ticks?.lines.map((l) => (
        <line
          key={`${l.a.x},${l.a.y}`}
          x1={l.a.x}
          y1={l.a.y}
          x2={l.b.x}
          y2={l.b.y}
          strokeWidth={l.width}
          stroke={MUTED}
          strokeOpacity={f.ticks?.recede ? 0.4 : 1}
        />
      ))}
      {f.wedge && (
        <path
          d={f.wedge.d}
          fill="none"
          strokeWidth={f.wedge.width}
          strokeLinejoin="round"
          stroke={INK}
        />
      )}
      {f.modelArc && (
        <path
          d={f.modelArc.d}
          fill="none"
          strokeWidth={f.modelArc.width}
          strokeDasharray={f.modelArc.dash}
          stroke={INK}
        />
      )}
      {f.closeIndex && (
        <g transform={rotateAt(f.closeIndex.angle)}>
          <line
            x1={C}
            y1={C - f.closeIndex.to}
            x2={C}
            y2={C - f.closeIndex.from}
            strokeWidth={f.closeIndex.width}
            stroke={BRASS}
          />
        </g>
      )}
      {f.model && <path d={f.model.d} fill={INK} />}
      {f.needles.map((n) =>
        n.d ? (
          <path
            key={n.meaning}
            d={n.d}
            strokeWidth={n.width}
            strokeLinejoin="round"
            fill={n.hollow ? RAISED : TONE[n.tone]}
            stroke={TONE[n.tone]}
          />
        ) : (
          <g key={n.meaning} transform={rotateAt(n.angle)}>
            <line
              x1={C}
              y1={C + 8}
              x2={C}
              y2={C - n.length}
              strokeWidth={n.width}
              strokeLinecap={n.dash ? 'butt' : 'round'}
              strokeDasharray={n.dash}
              stroke={TONE[n.tone]}
            />
          </g>
        ),
      )}
      {f.stopPin && (
        <circle
          cx={f.stopPin.at.x}
          cy={f.stopPin.at.y}
          r={f.stopPin.r}
          strokeWidth={f.stopPin.width}
          fill={RAISED}
          stroke={BRASS}
        />
      )}
      {f.entry && <path d={f.entry.d} fill={TONE[f.entry.tone]} />}
      {f.needles.length > 0 && <circle cx={C} cy={C} r={f.hub.r} fill={INK} />}
      {f.needles.length > 0 && <circle cx={C} cy={C} r={f.hub.pin} fill={RAISED} />}
    </svg>
  )
}

/** A line of text centred on a point of the 200-unit box. */
function At(p: {
  x: number
  y: number
  k: number
  size: number
  children: string
  spacing?: number
}) {
  const w = 120
  const h = p.size * 1.4
  return (
    <div
      style={{
        position: 'absolute',
        left: p.x * p.k - w / 2,
        top: p.y * p.k - h / 2,
        width: w,
        height: h,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: MONO,
        fontSize: p.size,
        letterSpacing: p.spacing ?? 0,
        color: MUTED,
      }}
    >
      {/* On paper, as the web face's halo: a mark under the text stops at its edge. */}
      <span style={{ background: RAISED, padding: '0 3px' }}>{p.children}</span>
    </div>
  )
}

/** The kept face at `px`: `faceModel`'s layers, its numerals and its big number with a caption. */
export function OgFace(p: { input: KeptCard['input']; caption: string | null; px?: number }) {
  const px = p.px ?? CARD_FACE_PX
  const f = faceModel(p.input, { surface: CARD_SURFACE, size: px })
  const k = px / 200
  return (
    <div
      style={{ position: 'relative', display: 'flex', width: px, height: px, flexShrink: 0 }}
      data-og-face={f.row}
    >
      <FaceLayers f={f} px={px} />
      {f.numerals.map((n) => (
        <At key={n.text} x={n.at.x} y={n.at.y} k={k} size={Math.round(n.size * k)}>
          {n.text}
        </At>
      ))}
      {f.engraving && (
        <At x={f.engraving.at.x} y={f.engraving.at.y} k={k} size={Math.round(9 * k)} spacing={2}>
          {f.engraving.text.toUpperCase()}
        </At>
      )}
      {f.number && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: Math.round(px * 0.53),
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              background: RAISED,
              fontFamily: MONO,
              fontWeight: 500,
              fontSize: Math.round(px * 0.135),
              lineHeight: 1,
              color: f.number.tone === 'ink' ? INK : MUTED,
            }}
          >
            <span>{f.number.text}</span>
            {f.number.percent && <span style={{ fontSize: Math.round(px * 0.135 * 0.45) }}>%</span>}
          </div>
          {p.caption && (
            <div
              style={{
                display: 'flex',
                background: RAISED,
                fontFamily: SANS,
                fontWeight: 500,
                fontSize: 15,
                letterSpacing: 2,
                textTransform: 'uppercase',
                color: MUTED,
              }}
            >
              {p.caption}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** A whole share image: the face on the left, the words on the right, the play-money line last. */
export function KeptCardImage({ card }: { card: KeptCard }) {
  const [head, ...rest] = card.lines
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 52,
        padding: '40px 56px 40px 48px',
        background: PAPER,
        color: INK,
        fontFamily: SANS,
        fontWeight: 500,
      }}
    >
      <OgFace input={card.input} caption={card.caption} />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          flex: 1,
          height: '100%',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              fontFamily: MONO,
              fontSize: 18,
              letterSpacing: 1,
              color: MUTED,
            }}
          >
            <DialMark size={28} {...MARK_COLORS} />
            <span style={{ color: INK, letterSpacing: 5 }}>HORAGON</span>
            <span>{card.eyebrow}</span>
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 60,
              fontWeight: 600,
              lineHeight: 1.05,
              letterSpacing: -1,
            }}
          >
            {card.title}
          </div>
          {head && (
            <div style={{ display: 'flex', fontSize: 26, lineHeight: 1.3, color: INK }}>{head}</div>
          )}
          {rest.map((line) => (
            <div
              key={line}
              style={{ display: 'flex', fontSize: 21, lineHeight: 1.35, color: MUTED }}
            >
              {line}
            </div>
          ))}
          {card.tally && (
            <div style={{ display: 'flex', fontFamily: MONO, fontSize: 17, color: MUTED }}>
              {card.tally}
            </div>
          )}
          {card.night.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                marginTop: 4,
                paddingTop: 12,
                borderTop: `1px solid ${RULE_FAINT}`,
                fontFamily: MONO,
                fontSize: 17,
                color: INK,
              }}
            >
              {card.night.map((line) => (
                <div key={line} style={{ display: 'flex' }}>
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
        <div style={{ ...CARD_NOTICE_STYLE, display: 'flex' }}>{PLAY_MONEY_NOTICE}</div>
      </div>
    </div>
  )
}
