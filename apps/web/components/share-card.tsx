// The share images' size and their gauge (R5), drawn by next/og (Satori): a white face in a brass
// case with the price (light branding review §4.11). The cards themselves are components/og/
// (the poster frame and the kept face). Satori takes inline styles only.
import { arcPath, MAX_ANGLE, MIN_ANGLE, polar, priceToAngle } from '../lib/chrono/geometry'
import { COLORS } from '../lib/chrono/tokens'

export const CARD_SIZE = { width: 1200, height: 630 }

const C = 100
const TICKS = [0, 0.25, 0.5, 0.75, 1]

/**
 * The gauge: a white face in a brass case, the 270-degree scale on a rule-faint track, an arc up to
 * the price and the needle, live while the market trades and muted once trading stopped, and an ink
 * hub with a white pin (light branding review §4.11); no arc and no needle without a price.
 */
export function ShareGauge(p: { price: number | null; size: number; live?: boolean }) {
  const { price, size } = p
  const tone = p.live === false ? COLORS['ash-400'] : COLORS.live
  const angle = price === null ? null : priceToAngle(price)
  const tip = angle === null ? null : polar(C, C, 68, angle)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 200 200"
      role="img"
      aria-label="Price gauge"
      data-gauge
    >
      <circle
        cx={C}
        cy={C}
        r={94}
        fill={COLORS['enamel-900']}
        stroke={COLORS['brass-700']}
        strokeWidth={3}
      />
      <path
        d={arcPath(C, C, 80, MIN_ANGLE, MAX_ANGLE)}
        fill="none"
        stroke={COLORS['rule-faint']}
        strokeWidth={10}
        strokeLinecap="round"
      />
      {angle !== null && (
        <path
          d={arcPath(C, C, 80, MIN_ANGLE, angle)}
          fill="none"
          stroke={tone}
          strokeWidth={10}
          strokeLinecap="round"
          data-arc
        />
      )}
      {TICKS.map((t) => {
        const a = polar(C, C, 62, priceToAngle(t))
        const b = polar(C, C, 70, priceToAngle(t))
        return (
          <line
            key={t}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={COLORS['ash-400']}
            strokeWidth={2}
          />
        )
      })}
      {tip && (
        <line
          x1={C}
          y1={C}
          x2={tip.x}
          y2={tip.y}
          stroke={tone}
          strokeWidth={5}
          strokeLinecap="round"
          data-needle
        />
      )}
      <circle cx={C} cy={C} r={8} fill={COLORS['ivory-100']} />
      <circle cx={C} cy={C} r={3} fill={COLORS['enamel-900']} />
    </svg>
  )
}
