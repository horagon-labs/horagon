'use client'
// The trade half of the game screen (spec 3.2, 3.7, 4.2). The Pusher, the crown and the
// PositionCard share one useTrade, so Sell on the card turns that same crown to selling. The
// game screen places MarketCrown right after who moved the price and MarketPositionCard after
// the Tape; MarketBlock holds the trade and hands it to both through a context, so a quote or a
// send re-renders those two, never the dial and the tape between them. Below 1024 px a Pusher button opens the crown as a sheet; from 1024 px the crown sits under the
// Pusher, whose two buttons pick its side. Both places are in the HTML and CSS shows one, so the
// first paint is the final layout (spec 3.7, R23): the inline slot has a fixed height from
// 1024 px. The panel's code is not part of the first load (spec 11.3): the Pusher's intent
// (pointerdown, focus or a key) loads it below 1024 px, and an idle callback from 1024 px. The
// sheet opens at once on the skeleton.
import type { GameDetail, MarketSummary, Side } from '@horagon/sdk'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { started } from '../../lib/chrono/copy'
import { errorEffect } from '../../lib/chrono/errors'
import { useMedia, WIDE } from '../../lib/chrono/feel'
import { canTrade, crownShown, type GameDial } from '../../lib/chrono/game'
import { pusherMode } from '../../lib/chrono/pusher'
import { recordedLine } from '../../lib/receipt'
import { useTrade } from '../../lib/use-trade'
import { useWallet } from '../wallet'
import type { CrownPanel } from './crown-panel'
import { CrownSheet } from './crown-sheet'
import { CrownSkeleton } from './crown-skeleton'
import { PositionCard } from './position-card'
import { Pusher } from './pusher'

/** The price at the close: the last price once trading stopped, before any result. */
const horn = (state: GameDial['state'], price: number | null): number | null =>
  state === 'closed' || state === 'proposed' || state === 'challenged' ? price : null

/** This game's positions with the wallet's own Claim all run. */
export function GamePositions(p: {
  game: GameDetail
  canSell: boolean
  onSell: (side: Side) => void
  /** The home side's price at the close, once trading stopped; null while it trades. */
  hornPrice?: number | null
}) {
  const { address, portfolio, startClaims, claiming, claimed, claimError, preparing } = useWallet()
  return (
    <PositionCard
      gameId={p.game.id}
      teams={{ home: p.game.home, away: p.game.away }}
      portfolio={portfolio?.wallet === address ? portfolio : undefined}
      canSell={p.canSell}
      onSell={p.onSell}
      claiming={claiming}
      preparing={preparing}
      claimed={claimed}
      claimError={claimError}
      onClaim={startClaims}
      hornPrice={p.hornPrice ?? null}
      final={p.game.status === 'final'}
    />
  )
}

/** The layout is wide now: the inline crown, not the sheet. Read at the event, never rendered. */
const wideNow = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(WIDE).matches
    : false

type Panel = typeof CrownPanel

/** The crown panel's code, loaded once on the first call of `load` (spec 11.3). */
export function useCrownPanel(): [Panel | null, () => void] {
  const [panel, setPanel] = useState<Panel | null>(null)
  const started = useRef(false)
  const load = useCallback(() => {
    if (started.current) return
    started.current = true
    void import('./crown-panel').then(
      (m) => setPanel(() => m.CrownPanel),
      // A failed chunk (offline, a stale deploy): the next intent tries again.
      () => {
        started.current = false
      },
    )
  }, [])
  return [panel, load]
}

/** From 1024 px the inline crown loads when the page is idle (R23), and when it becomes wide. */
function useIdleLoad(load: () => void) {
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(WIDE)
    let handle: number | undefined
    const schedule = () => {
      if (!query.matches || handle !== undefined) return
      handle =
        typeof window.requestIdleCallback === 'function'
          ? window.requestIdleCallback(load, { timeout: 2_000 })
          : window.setTimeout(load, 200)
    }
    schedule()
    query.addEventListener('change', schedule)
    return () => {
      query.removeEventListener('change', schedule)
      if (handle === undefined) return
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(handle)
      else window.clearTimeout(handle)
    }
  }, [load])
}

/**
 * The inline crown's slot from 1024 px: 49rem, taller than the panel in every state that comes
 * with no input (the 18+ box, no balance with its faucet button, a failing quote, the tallest a
 * 503 page's request line at 776 px; the placement e2e asserts the slot stays at exactly 784 px
 * in each), so the panel landing on idle moves nothing below it (CLS 0, spec 11.5). A minimum,
 * not a clip: when the reader opens Details themselves, the cards below make room rather than
 * sit under the quote list.
 */
export const INLINE_SLOT = 'hidden lg:block lg:min-h-[49rem]'

export interface MarketParts {
  /** The Pusher, the inline crown slot and the sheet: right after who moved the price. */
  crown: ReactNode
  /** The PositionCard: after the Tape. */
  positionCard: ReactNode
}

const Parts = createContext<MarketParts | null>(null)

/** One of MarketBlock's parts, where the game screen places it; nothing outside a MarketBlock. */
export function MarketPart({ part }: { part: keyof MarketParts }) {
  return useContext(Parts)?.[part] ?? null
}

export function MarketBlock(p: {
  game: GameDetail
  market: MarketSummary
  dial: GameDial
  /** Unix seconds from useNow. */
  now: number
  /** The game poll is failing (spec 4.4), for the crown's own dial and, in the sheet, its line. */
  stale: boolean
  /** MARKET_CLOSED or MARKET_HALTED: reload the game (spec 6.1). */
  onMarketStale: () => void
  /** The disclosed bot trades this market (every NBA game; a Practice replay it trades, R8). */
  botTrades?: boolean | null
  /** The game screen, with a MarketPart for the crown and one for the PositionCard. */
  children: ReactNode
}) {
  const t = useTrade(p.game, p.market, { onMarketStale: p.onMarketStale })
  const { requestFaucet, funding, fundNote, preparing, prepare } = useWallet()
  // Only the Pusher's pressed state reads the width; the layout itself is CSS (spec 3.7).
  const wide = useMedia(WIDE)
  const [open, setOpen] = useState(false)
  const [Panel, load] = useCrownPanel()
  useIdleLoad(load)
  const trading = canTrade(p.dial.state)
  // A send in flight, or its result, keeps the crown when the market closes or halts under it.
  const shown = crownShown(p.dial.state, t)
  const mode = pusherMode({
    state: p.dial.state,
    ready: t.ready,
    balance: t.balance,
    effect: errorEffect(t.error),
    failedAction: t.failedAction,
    secsLeft: p.dial.secsLeft,
    started: started(p.game),
    close: p.game,
  })
  // setDirection sets the amount too: a sell's share count never becomes a buy amount in mUSDC.
  const pick = (side: Side) => {
    t.setDirection('buy', side)
    load()
    if (!wideNow()) setOpen(true)
  }
  const sell = (side: Side) => {
    t.setDirection('sell', side)
    load()
    if (!wideNow()) setOpen(true)
  }
  const sheetOpen = open && shown
  // A receipt that came while the sheet was closed (§3.5): one line under the Pusher, said by the
  // page's polite region; the focus stays where the reader is. "View receipt" opens the sheet on
  // it, and its heading takes the focus then.
  const [missed, setMissed] = useState<string | null>(null)
  const sheetNow = useRef(sheetOpen)
  sheetNow.current = sheetOpen
  const takeFocus = useRef(t.takeReceiptFocus)
  takeFocus.current = t.takeReceiptFocus
  const doneSig = t.done?.signature
  useEffect(() => {
    if (!doneSig || sheetNow.current || wideNow()) return
    takeFocus.current(doneSig)
    setMissed(doneSig)
  }, [doneSig])
  const missedReceipt = t.done && missed === t.done.signature && !sheetOpen ? t.done : null
  const crown = (where: 'sheet' | 'inline') =>
    Panel ? (
      <Panel
        trade={t}
        game={p.game}
        market={p.market}
        state={p.dial.state}
        timeLeft={p.dial.timeLeft}
        now={p.now}
        funding={funding}
        preparing={preparing}
        onIntent={prepare}
        fundNote={fundNote}
        onFaucet={requestFaucet}
        stale={p.stale}
        staleLine={p.stale && where === 'sheet'}
        botTrades={p.botTrades === undefined ? true : p.botTrades}
        autoFocus={where === 'sheet'}
      />
    ) : (
      <CrownSkeleton />
    )
  const parts: MarketParts = {
    crown: (
      <section aria-label="Trade" className="space-y-4 lg:space-y-2" data-block="crown">
        {/* It only listens for intent: the buttons inside are the controls. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: intent listener, not a control */}
        <div onPointerDown={load} onFocus={load} onKeyDown={load} data-pusher>
          <Pusher
            mode={mode}
            home={p.game.home}
            away={p.game.away}
            price={p.market.price}
            onPick={pick}
            selected={wide ? (t.action === 'buy' ? t.side : null) : undefined}
            funding={funding}
            preparing={preparing}
            onFaucet={requestFaucet}
          />
        </div>
        <p aria-live="polite" className="sr-only">
          {missedReceipt ? recordedLine(missedReceipt) : ''}
        </p>
        {missedReceipt && (
          <p className="text-13 text-ink lg:hidden" data-receipt-line>
            {recordedLine(missedReceipt)} ·{' '}
            <button
              type="button"
              onClick={() => {
                t.rearmReceiptFocus()
                setMissed(null)
                load()
                setOpen(true)
              }}
              className="min-h-11 font-medium underline underline-offset-4"
            >
              View receipt
            </button>
          </p>
        )}
        {shown && (
          <div className={INLINE_SLOT} data-crown-slot="inline">
            {sheetOpen ? <CrownSkeleton /> : crown('inline')}
          </div>
        )}
        <CrownSheet
          open={sheetOpen}
          onClose={() => setOpen(false)}
          title={`${t.action === 'buy' ? 'Back' : 'Sell'} ${t.team}`}
        >
          {sheetOpen ? crown('sheet') : null}
        </CrownSheet>
      </section>
    ),
    positionCard: (
      <GamePositions
        game={p.game}
        canSell={trading}
        onSell={sell}
        hornPrice={horn(p.dial.state, p.market.price)}
      />
    ),
  }
  return <Parts.Provider value={parts}>{p.children}</Parts.Provider>
}
