'use client'
// Your position in this game (spec 3.2): paid, worth now and what it pays if that team wins,
// with Sell. Once trading stopped it says where the price stood at the close, and once there is a
// result who won, the same way for a win and a loss (culture review strings 15, 18; rule 6). A
// result for a game that never finished (postponed for good, which resolves NO) names no winner,
// only that the home side did not win, as the ResolutionCard's line does. Claim all is a
// HoldButton running the wallet's own startClaims, so a claim is still the whole wallet's (one run
// at a time, every copy shows it).
import type { PositionsResponse, Side } from '@horagon/sdk'
import { parseAmount } from '@horagon/sdk/amount'
import { signedUsdc } from '../../lib/chrono/controls'
import { explorerTx, percent, usdc } from '../../lib/format'
import { WALLET_PREPARING } from '../../lib/wallet-copy'
import { ErrorText } from '../error-text'
import { HoldButton } from './hold-button'

export interface PositionCardProps {
  gameId: string
  teams: { home: string; away: string }
  portfolio: PositionsResponse | undefined
  /** The market still trades: Sell opens the crown in sell mode for that side. */
  canSell: boolean
  onSell: (side: Side) => void
  claiming: boolean
  /** Claim all waits for the wallet's key code to load (WalletState.preparing). */
  preparing?: boolean
  claimed: string[]
  claimError: unknown
  onClaim: () => void
  /** The home side's price when trading stopped (the horn), or null while it still trades. */
  hornPrice?: number | null
  /** The game ended on the court (status final): only then does a result name a winner. */
  final: boolean
}

type Row = PositionsResponse['positions'][number]

/** The side's price you paid per share, cost over shares; null without shares. */
function entryOf(x: Row): string | null {
  const shares = Number(x.shares)
  return shares > 0 ? percent(Number(x.costUsdc) / shares) : null
}

/** The third line: what it pays, where the close left it, or who won. */
function standing(
  x: Row,
  teams: { home: string; away: string },
  horn: number | null,
  final: boolean,
): string {
  const team = teams[x.side]
  const entry = entryOf(x)
  if (x.outcome !== null) {
    const homeWon = x.outcome === 'yes'
    if (!final) {
      const said = `${teams.home} ${homeWon ? 'won' : 'did not win'}.`
      return entry === null ? said : `${said} Your call on ${team} at ${entry} stays marked.`
    }
    const winner = homeWon ? teams.home : teams.away
    const won = (x.side === 'home') === homeWon
    if (entry === null) return `${winner} won.`
    return won
      ? `${winner} won. Your call at ${entry} stays marked.`
      : `${winner} won. Your call on ${team} at ${entry} stays marked.`
  }
  if (horn !== null && entry !== null) {
    const at = percent(x.side === 'home' ? horn : 1 - horn)
    return `You backed ${team} at ${entry}. When trading closed, the price had ${team} at ${at}.`
  }
  return `pays ${usdc(x.shares)} mUSDC if ${team} wins`
}

export function PositionCard(p: PositionCardProps) {
  const rows = (p.portfolio?.positions ?? []).filter(
    (x) => x.gameId === p.gameId && x.kind === 'winner' && parseAmount(x.shares) > 0n,
  )
  const claimable = rows.some((x) => x.claimable)
  return (
    <section className="space-y-3 rounded-card border border-rule-faint p-4">
      <h2 className="text-12 uppercase tracking-[0.3em] text-brass-500">Your position</h2>
      {rows.length === 0 ? (
        <p className="text-13 text-ash-400">No positions yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((x) => {
            const team = p.teams[x.side]
            return (
              <li key={`${x.market}-${x.side}`} className="flex items-center gap-3 py-2">
                {/* Yours, one live ◆ for either side: teams have no colour (review §3.2). */}
                <span aria-hidden="true" className="text-live">
                  ◆
                </span>
                <div className="min-w-0 flex-1 font-mono text-13 tabular-nums">
                  <p className="font-sans text-15 text-ivory-100">
                    {team} · {usdc(x.shares)} shares
                  </p>
                  <p className="text-ash-400">
                    paid {usdc(x.costUsdc)} · worth {usdc(x.valueUsdc)}{' '}
                    {/* One ink for gain and loss, the sign printed (review §4.7, u3 D2). */}
                    <span className="text-ivory-100">({signedUsdc(x.pnlUsdc)})</span>
                  </p>
                  <p className="font-sans text-ink-muted">
                    {standing(x, p.teams, p.hornPrice ?? null, p.final)}
                  </p>
                </div>
                {p.canSell && (
                  <button
                    type="button"
                    onClick={() => p.onSell(x.side)}
                    className="min-h-11 rounded-card border border-line px-4 text-13 text-ivory-100"
                  >
                    Sell
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {(claimable || p.claiming) && (
        <HoldButton
          label={p.claiming ? 'Claiming…' : p.preparing ? WALLET_PREPARING : 'Claim all'}
          act="claim all"
          pending={p.claiming || p.preparing}
          onConfirm={p.onClaim}
        />
      )}
      {p.claimed.map((sig) => (
        <a
          key={sig}
          href={explorerTx(sig)}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-11 items-center text-12 text-brass-400 underline"
        >
          Claimed: view transaction
        </a>
      ))}
      <ErrorText error={p.claimError} />
    </section>
  )
}
