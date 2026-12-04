// The share images' one frame (the "poster", Dec 2026): a page's question in big type on the left,
// one picture of real data on the right (the gauge, a count read from chain, a final score), and
// one strip along the bottom with the play-money line and the site's address. Built to be read at
// a glance in a feed: at most three short headline lines, one sub line, one picture, nothing else.
// Drawn by next/og (Satori): inline styles only, and every element with more than one child is a
// flex box. Server only: a share image ships no JS.
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import type { ReactNode } from 'react'
import { polar, priceToAngle } from '../../lib/chrono/geometry'
import { ROLES } from '../../lib/chrono/roles'
import { MARK_COLORS } from '../../lib/icons'
import { DialMark } from '../chrono/dial-mark'
import { ShareGauge } from '../share-card'

export const INK = ROLES.ink
export const MUTED = ROLES['ink-muted']
export const PAPER = ROLES.surface
export const RAISED = ROLES['surface-raised']
export const BRASS = ROLES.brass
export const LIVE = ROLES.live

/** The card's two voices: the product in Space Grotesk, the machine in JetBrains Mono. */
export const SANS = 'Space Grotesk'
export const MONO = 'JetBrains Mono'

/** The bottom strip's height, in px of the 1200 × 630 card. */
export const STRIP_PX = 76
/** The page's inner margin, left and right. */
const SIDE = 64

/**
 * The address the strip names: the public site's host without "www.", or none when the build has
 * no public URL (a local build), so a card never names localhost.
 */
export function cardHost(raw: string | undefined = process.env.HORAGON_PUBLIC_URL): string | null {
  try {
    if (!raw) return null
    return new URL(raw).host.replace(/^www\./, '')
  } catch {
    return null
  }
}

/**
 * The play-money line, in the one look it has on every share image: ink 24/600 on the white strip
 * under a 2 px brass hairline; the site's address on the strip's right, in the machine voice.
 */
export function CardStrip({ host }: { host: string | null }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        height: STRIP_PX,
        padding: `0 ${SIDE}px`,
        background: RAISED,
        borderTop: `2px solid ${BRASS}`,
      }}
    >
      <div style={{ display: 'flex', fontFamily: SANS, fontSize: 24, fontWeight: 600, color: INK }}>
        {PLAY_MONEY_NOTICE}
      </div>
      {host && (
        <div
          style={{ display: 'flex', fontFamily: MONO, fontSize: 22, letterSpacing: 1, color: INK }}
        >
          {host}
        </div>
      )}
    </div>
  )
}

/** The brand row: the dial mark, HORAGON, and what this card is, in the machine voice. */
export function BrandRow({ tag }: { tag: string | null }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontFamily: MONO }}>
      <DialMark size={34} {...MARK_COLORS} />
      <div style={{ display: 'flex', fontSize: 22, letterSpacing: 6, color: INK, fontWeight: 500 }}>
        HORAGON
      </div>
      {tag && (
        <div
          style={{
            display: 'flex',
            marginLeft: 6,
            paddingLeft: 16,
            borderLeft: `2px solid ${ROLES['rule-faint']}`,
            fontSize: 18,
            letterSpacing: 3,
            color: MUTED,
          }}
        >
          {tag}
        </div>
      )}
    </div>
  )
}

export interface PosterProps {
  /** What this card is, over the headline: "AGENTS", "LIMITS". */
  tag: string | null
  /** The headline, one short line each (at most three): the page's question or claim. */
  headline: readonly string[]
  /** One sentence under the headline. */
  sub: string
  /** The one picture, drawn in the right half. */
  picture: ReactNode
  host: string | null
}

/** A whole share image in the poster frame. */
export function Poster(p: PosterProps) {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: PAPER,
        color: INK,
        fontFamily: SANS,
        fontWeight: 500,
      }}
    >
      <div style={{ display: 'flex', flex: 1, position: 'relative', overflow: 'hidden' }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: 640,
            padding: `48px 0 44px ${SIDE}px`,
          }}
        >
          <BrandRow tag={p.tag} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {p.headline.map((line) => (
                <div
                  key={line}
                  style={{
                    display: 'flex',
                    fontSize: 76,
                    fontWeight: 600,
                    lineHeight: 1.04,
                    letterSpacing: -2.5,
                  }}
                >
                  {line}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', fontSize: 27, lineHeight: 1.35, color: MUTED }}>
              {p.sub}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flex: 1, position: 'relative' }}>{p.picture}</div>
      </div>
      <CardStrip host={p.host} />
    </div>
  )
}

/**
 * The gauge, large, standing on the strip in the right half; `center` is laid over its hub, and
 * `stop` draws a brass stop-pin on the scale at the needle's price: the needle has gone as far as
 * it can.
 */
export function PosterGauge(p: {
  price: number | null
  live?: boolean
  center?: string
  stop?: boolean
}) {
  const px = 520
  const pin = p.stop && p.price !== null ? polar(100, 100, 80, priceToAngle(p.price)) : null
  return (
    <div
      style={{
        display: 'flex',
        position: 'absolute',
        left: 4,
        bottom: -14,
        width: px,
        height: px,
      }}
    >
      <ShareGauge price={p.price} size={px} live={p.live} />
      {pin && (
        <svg
          width={px}
          height={px}
          viewBox="0 0 200 200"
          aria-hidden="true"
          style={{ position: 'absolute', left: 0, top: 0 }}
          data-stop-pin
        >
          <circle cx={pin.x} cy={pin.y} r={9} fill={RAISED} stroke={BRASS} strokeWidth={4} />
        </svg>
      )}
      {p.center && (
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            left: 0,
            width: px,
            top: px * 0.64,
            justifyContent: 'center',
            fontSize: 84,
            fontWeight: 600,
            letterSpacing: -2,
            color: INK,
          }}
        >
          {p.center}
        </div>
      )}
    </div>
  )
}

/** One count read from chain, large: the number, what it counts, and one line of context. */
export function PosterCount(p: { value: string; label: string; note: string | null }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        flex: 1,
        paddingRight: SIDE,
        paddingLeft: 24,
      }}
    >
      <div style={{ display: 'flex', width: 72, height: 4, background: LIVE, marginBottom: 26 }} />
      <div
        style={{
          display: 'flex',
          fontSize: 168,
          fontWeight: 600,
          lineHeight: 0.92,
          letterSpacing: -6,
          color: INK,
        }}
      >
        {p.value}
      </div>
      <div style={{ display: 'flex', marginTop: 22, fontSize: 32, lineHeight: 1.25, color: INK }}>
        {p.label}
      </div>
      {p.note && (
        <div
          style={{
            display: 'flex',
            marginTop: 14,
            fontFamily: MONO,
            fontSize: 20,
            lineHeight: 1.4,
            color: MUTED,
          }}
        >
          {p.note}
        </div>
      )}
    </div>
  )
}

/** A final score, large: the winner in ink over the other side in ink-muted. */
export function PosterScore(p: {
  rows: readonly { team: string; score: number; won: boolean }[]
  note: string
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        flex: 1,
        paddingRight: SIDE,
        paddingLeft: 40,
        gap: 6,
      }}
    >
      {p.rows.map((r) => (
        <div
          key={r.team}
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            color: r.won ? INK : MUTED,
          }}
        >
          <div style={{ display: 'flex', fontFamily: MONO, fontSize: 52, letterSpacing: 4 }}>
            {r.team}
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 150,
              fontWeight: 600,
              lineHeight: 1,
              letterSpacing: -5,
            }}
          >
            {String(r.score)}
          </div>
        </div>
      ))}
      <div
        style={{
          display: 'flex',
          marginTop: 18,
          paddingTop: 16,
          borderTop: `2px solid ${LIVE}`,
          fontFamily: MONO,
          fontSize: 20,
          color: MUTED,
        }}
      >
        {p.note}
      </div>
    </div>
  )
}
