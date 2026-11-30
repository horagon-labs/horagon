'use client'
// The game-day chip on the header (spec 3.2): open positions and what they are worth now,
// "◆ 3 · 142.50", the ◆ in live like every mark of yours (light branding review §3.2). The wallet
// button shows it only once a wallet exists, and it hides at 0 open positions (first-screen C25):
// "◆ 0 · 0.00" read as a broken chip.
import type { PositionsResponse } from '@horagon/sdk'
import { yourHour } from '../../lib/chrono/board'
import { Glyph } from '../glyph'

export function YourHour(p: {
  portfolio: PositionsResponse | undefined
  onOpen: () => void
  className?: string
}) {
  const hour = yourHour(p.portfolio)
  if (!hour || hour.count === 0) return null
  const noun = hour.count === 1 ? 'position' : 'positions'
  return (
    <button
      type="button"
      onClick={p.onOpen}
      aria-label={`${hour.count} open ${noun}, worth ${hour.value} mUSDC`}
      className={`min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-line px-3 ledger text-13 text-ink ${p.className ?? ''}`.trim()}
    >
      {/* One flex item: the header shows the chip as inline-flex, which would drop the space. */}
      <span>
        <Glyph name="entry" className="text-live" /> {hour.count} · {hour.value}
      </span>
    </button>
  )
}
