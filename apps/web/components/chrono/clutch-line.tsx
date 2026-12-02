// Team liquidity on the game page (docs/clutch-window.md 11.3): ClutchBrief is the one line near
// the state line, in ink, for liquidity that landed; ClutchLine the detail after who trades, mono
// and muted, for every state worth telling. The words come from lib/chrono/clutch-reserve.ts; the
// links go to the explorer, each only when its signature exists, with a 24 px hit area (WCAG
// 2.5.8). No hooks: the server can render both.
import type { ClutchView } from '../../lib/chrono/clutch-reserve'
import { explorerTx } from '../../lib/format'
import { Glyph } from '../glyph'

// Ink in muted words is under 3:1 against them, so links are underlined too (review §3.3).
const LINK = 'inline-flex min-h-6 items-center text-ink underline underline-offset-4'

function TxLink({ label, sig }: { label: string; sig: string }) {
  return (
    <a href={explorerTx(sig)} target="_blank" rel="noreferrer" className={LINK}>
      {label}
    </a>
  )
}

/** The brief: "◆ Team liquidity +1,000 mUSDC at Q4 4:51 · a 10 mUSDC buy now would move…". */
export function ClutchBrief({ view }: { view: ClutchView | null }) {
  if (!view?.brief) return null
  const deposit = view.links.find((l) => l.kind === 'deposit')
  return (
    <p className="mx-auto max-w-md text-center text-13 text-balance text-ink" data-clutch-brief>
      <Glyph name="clutch" /> {view.brief}
      {deposit && (
        <>
          {' · '}
          <TxLink label={deposit.label} sig={deposit.sig} />
        </>
      )}
    </p>
  )
}

/** The detail: what the team added, never counted as a fan, the measured depth and how it left. */
export function ClutchLine({ view }: { view: ClutchView | null }) {
  if (!view) return null
  return (
    <div
      className="mx-auto max-w-md space-y-1 text-center font-mono text-12 text-ink-muted"
      data-clutch-line
    >
      {view.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {view.links.length > 0 && (
        <p className="flex flex-wrap justify-center gap-x-3 font-sans">
          {view.links.map((l) => (
            <TxLink key={l.kind} label={l.label} sig={l.sig} />
          ))}
        </p>
      )}
    </div>
  )
}
