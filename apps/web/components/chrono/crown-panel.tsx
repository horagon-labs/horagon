'use client'
// The crown's content (spec 3.2, 3.7, 5.5): the bezel around a dial whose ghost needle follows
// the newest quote, then, in this order (the DOM order is the visual order, WCAG 2.4.3): the
// ledger line, the presets, the two commit lines (spec 5.4), the 18+ box, the HoldButton, its
// hint, the cost line with the quote list inside "Details", the amount field, and last what came
// of a send (the recording link, the receipt, unsure, landed and failed). Ruling: the outcome sits
// at the end — why: nothing below it moves when it arrives after the release (CLS 0, §11.5) — cost
// if wrong: the receipt is about two rows further from the button; its heading takes the focus
// and scrolls into view either way. It only draws a Trade from useTrade; the same panel is the
// mobile sheet and the desktop right column. It is not part of the game page's first load (spec
// 11.3): market-block.tsx loads it on the Pusher's intent below 1024 px and on idle from 1024 px.
// A device that never ticked the 18+ box is asked here, inline above the send button (R5): the
// button stays off until the box is ticked, and nothing is created or sent before that. Until the
// wallet's storage has opened (the server render, the first browser render) the wallet part is a
// neutral "Loading your balance…" line: a returning visitor never sees the set-up state flash.
// The first wallet action of a page waits for the wallet's key code (R5c): its buttons say so,
// and a press on Back or a tick of the box starts that load early (R5c refix).
import type { GameDetail, MarketSummary } from '@horagon/sdk'
import { parseAmount } from '@horagon/sdk/amount'
import { isHoragonError } from '@horagon/sdk/errors'
import { SWAP_FEE_BPS } from '@horagon/sdk/math'
import { useEffect, useState } from 'react'
import { buySteps, percentOf, sellSteps, stepIndex } from '../../lib/chrono/bezel'
import { nounOf, phaseSpoken, recordedHeading, unsureTitle } from '../../lib/chrono/call-words'
import { DISABLED, SELECTED } from '../../lib/chrono/controls'
import { dialCaption } from '../../lib/chrono/copy'
import { errorEffect, requoteShown, retryLeft } from '../../lib/chrono/errors'
import { crownLabel, type DialState } from '../../lib/chrono/state'
import { FAUCET_BUTTON } from '../../lib/faucet-copy'
import { explorerTx, percent, usdc } from '../../lib/format'
import { DEFAULT_SLIPPAGE_BPS, landedOf, unsureSignature } from '../../lib/trade-shared'
import { sendDisabled, sendText } from '../../lib/trade-view'
import type { Trade } from '../../lib/use-trade'
import { WALLET_LOADING, WALLET_PREPARING } from '../../lib/wallet-copy'
import { AgeCheckbox } from '../age-dialog'
import { ErrorText } from '../error-text'
import { Bezel } from './bezel'
import { type CallMark, CallMarks } from './call-marks'
import { ExplorerLink, LandedFailedBox, ReceiptCard, UnsureCard } from './call-result'
import { CROWN_DIAL } from './crown-skeleton'
import { Dial } from './dial'
import { Reconnecting } from './game-screen'
import { HoldButton } from './hold-button'
import { HoldFace } from './hold-face'

/** After a receipt the button rests this long, then reads "Hold to call ATL" again (§3.3). */
export const REST_MS = 900

/** Whole seconds since `since` (performance.now()), ticking once a second while `on`. */
function useSecondsSince(since: number | null, on: boolean): number {
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!on || since === null) return
    setNow(performance.now())
    const id = setInterval(() => setNow(performance.now()), 1_000)
    return () => clearInterval(id)
  }, [on, since])
  return on && since !== null ? Math.max(0, (now - since) / 1000) : 0
}

/**
 * True for REST_MS from `at` (performance.now() of the receipt), from its very first render, so
 * the button never reads "Hold to call" between the recording and the rest.
 */
function useRest(at: number | undefined): boolean {
  const [, setEnded] = useState(0)
  const left = at === undefined ? 0 : at + REST_MS - performance.now()
  useEffect(() => {
    if (at === undefined) return
    const ms = at + REST_MS - performance.now()
    if (ms <= 0) return
    const id = setTimeout(() => setEnded(at), ms)
    return () => clearTimeout(id)
  }, [at])
  return left > 0
}

const BUY_PRESETS = ['10', '25', '50', '100'] as const
const SELL_PRESETS = [25, 50, 100] as const

/** The cost line, its fee from the program's swap fee on the mUSDC leg. */
export const FEE_LINE = `Fee ${Number(SWAP_FEE_BPS) / 100}% · Details`

/** The ledger line under the dial: what the quote on screen pays, or what one share pays. */
export function ledgerLine(action: 'buy' | 'sell', team: string, amountOut: string | null): string {
  if (amountOut === null) return `Each share pays 1 play mUSDC if ${team} wins.`
  return action === 'buy'
    ? `Pays ${amountOut} play mUSDC if ${team} wins.`
    : `Returns ${amountOut} play mUSDC.`
}

/** Risk at the point of commitment (spec 5.4): two muted lines right above the HoldButton. */
export const COMMIT_BOT = 'Our disclosed bot also trades this market.'
export const COMMIT_LIMITS = 'Unaudited · devnet · play money · limits'

export interface CrownPanelProps {
  trade: Trade
  game: GameDetail
  market: MarketSummary
  state: DialState
  timeLeft: number
  /** Unix seconds from useNow, for the RATE_LIMITED countdown. */
  now: number
  funding: boolean
  /** A wallet action waits for the wallet's key code to load (WalletState.preparing). */
  preparing?: boolean
  /** A sign that a wallet action follows (a press on Buy, the 18+ box ticked): load early. */
  onIntent?: () => void
  fundNote: string | undefined
  /** The faucet; `affirmedHere` when this crown's own 18+ box is ticked. */
  onFaucet: (affirmedHere?: boolean) => void
  /**
   * The game poll is failing (spec 4.4): the crown's own dial shows it too, since the sheet
   * covers the big one on a phone.
   */
  stale?: boolean
  /**
   * Say "Reconnecting…" here as well: only in the sheet, which covers the game screen's own
   * line. Inline on desktop that line is on screen, and one status region says it once (N5).
   */
  staleLine?: boolean
  /**
   * The disclosed bot trades this market: every NBA game, and a Practice replay it trades (R8).
   * Beside "No one else trades this replay" the commit line would mislead, so it is left out.
   * null: not known yet (a Practice replay whose read missed), so the line's place is held,
   * hidden, and the usual answer moves nothing under it.
   */
  botTrades?: boolean | null
  /** In the sheet: the bezel slider takes the focus, so arrow keys set the amount at once. */
  autoFocus?: boolean
}

export function CrownPanel(p: CrownPanelProps) {
  const t = p.trade
  // The inline 18+ box (R5): asked only while the device never ticked it.
  const [ticked, setTicked] = useState(false)
  const blocked = t.ageNeeded && !ticked
  const preparing = p.preparing ?? false
  const buying = t.action === 'buy'
  const steps = buying ? buySteps(t.balance) : sellSteps(t.held?.shares)
  const q = t.quote.data ?? t.lastQuote
  const effect = errorEffect(t.error)
  // SLIPPAGE_EXCEEDED: until a quote newer than the error's has come, while quotes can load.
  const requote = requoteShown(effect, t.check.quote, q, t.errorQuoteNow)
  const wait = effect === 'countdown' ? retryLeft(t.error, t.errorAt, p.now) : 0
  const noun = nounOf(t.action)
  const secs = useSecondsSince(t.releasedAt, t.stage === 'confirming')
  const resting = useRest(t.done?.at) && t.stage === null
  const unsure = unsureSignature(t.error)
  const landed = landedOf(t.error)
  const landedFailure = landed && isHoragonError(t.error) ? { landed, error: t.error } : null
  const recording = t.stage === 'confirming' ? t.sentSignature : null
  const outcome = Boolean(recording || t.done || unsure || landedFailure)
  const label =
    wait > 0
      ? `Try again in ${wait} s`
      : resting && t.done
        ? recordedHeading(nounOf(t.done.action))
        : sendText(t.ready, t.stage, t.action, t.team, secs)
  // The crown's one polite region (§3.3): the phase, or that the call may still land.
  const status = t.stage ? phaseSpoken(t.stage, noun) : unsure ? unsureTitle(noun) : ''
  const ghost = q && t.check.quote ? q.priceAfter : null
  // The call on the dial (§2.3 rows 8-10): asked from the needle to the ghost while the send is
  // out, a dotted outline while it may still land, the receipt's ticks once it is recorded.
  const call: { kind: CallMark; before: number; after: number } | null =
    t.stage !== null && t.stage !== 'requoting' && p.market.price !== null && ghost !== null
      ? { kind: 'asked', before: p.market.price, after: ghost }
      : unsure && p.market.price !== null && (ghost ?? q?.priceAfter) != null
        ? { kind: 'unsure', before: p.market.price, after: (ghost ?? q?.priceAfter) as number }
        : t.done?.quote
          ? { kind: 'recorded', before: t.done.quote.priceBefore, after: t.done.quote.priceAfter }
          : null
  const spendable = t.balance ? parseAmount(t.balance) > 0n : false
  const tone = t.side === 'home' ? 'lume' : 'brass'
  const chip = `min-h-11 flex-1 rounded-card border border-line font-mono text-13 ${SELECTED} disabled:opacity-40`
  const quoted = q && t.check.quote ? q : null
  return (
    <div className="space-y-2.5 lg:space-y-2" data-crown-panel>
      <Reconnecting stale={p.staleLine ?? false} />
      <fieldset className="flex gap-2" data-crown-part="chips">
        <legend className="sr-only">Back or sell</legend>
        <button
          type="button"
          aria-pressed={buying}
          onClick={() => t.setDirection('buy')}
          className={chip}
        >
          Back {t.team}
        </button>
        <button
          type="button"
          // After a full sell nothing is held: off, and no longer pressed.
          aria-pressed={!buying && t.held !== undefined}
          disabled={!t.held}
          onClick={() => t.setDirection('sell')}
          className={chip}
        >
          Sell {t.team}
        </button>
      </fieldset>
      <Bezel
        steps={steps}
        index={stepIndex(steps, t.amount)}
        onChange={(i) => {
          const s = steps[i]
          if (s) t.setAmount(s.amount)
        }}
        label={buying ? 'mUSDC to spend' : 'Shares to sell'}
        autoFocus={p.autoFocus}
        className={CROWN_DIAL}
      >
        <Dial
          price={p.market.price}
          modelProb={p.game.modelProb}
          timeLeft={p.timeLeft}
          state={p.state}
          caption={dialCaption(p.state, p.game, p.market.outcome)}
          ghostPrice={ghost}
          ghostPending={t.quotePending}
          ghostShake={requote}
          stale={p.stale}
          detail={buying ? `${t.amount} mUSDC` : `${t.amount} shares`}
          marks={
            call && (
              <CallMarks
                state={p.state}
                kind={call.kind}
                before={call.before}
                after={call.after}
                surface={p.autoFocus ? 'sheet' : 'inline'}
              />
            )
          }
          label={crownLabel({
            state: p.state,
            game: p.game,
            outcome: p.market.outcome,
            price: p.market.price,
            ghost,
          })}
        />
      </Bezel>
      <p
        className="min-h-5 text-center font-mono text-13 tabular-nums text-ink"
        data-crown-part="ledger"
      >
        {ledgerLine(t.action, t.team, quoted ? usdc(quoted.amountOut) : null)}
      </p>
      <div className="flex gap-2" data-crown-part="presets">
        {buying ? (
          <>
            {BUY_PRESETS.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={t.amount === a}
                onClick={() => t.setAmount(a)}
                className={chip}
              >
                {a}
              </button>
            ))}
            <button
              type="button"
              disabled={!spendable}
              onClick={() => t.balance && t.setAmount(t.balance)}
              className={chip}
            >
              Max
            </button>
          </>
        ) : (
          SELL_PRESETS.map((pct) => {
            const a = percentOf(t.held?.shares, pct)
            return (
              <button
                key={pct}
                type="button"
                disabled={a === null}
                aria-pressed={a !== null && t.amount === a}
                onClick={() => a && t.setAmount(a)}
                className={chip}
              >
                {pct}%
              </button>
            )
          })
        )}
      </div>
      <div className="space-y-0.5 text-center text-ink-muted" data-crown-part="commit">
        {p.botTrades !== false && (
          <p className={p.botTrades === null ? 'invisible text-13' : 'text-13'}>{COMMIT_BOT}</p>
        )}
        <p className="font-mono text-12">{COMMIT_LIMITS}</p>
      </div>
      {t.loaded && t.ageNeeded && (
        <div data-crown-part="age">
          <AgeCheckbox
            checked={ticked}
            onChange={(on) => {
              setTicked(on)
              if (on) p.onIntent?.()
            }}
          />
        </div>
      )}
      {!t.loaded ? (
        <p
          className="flex min-h-14 items-center justify-center text-13 text-ash-400"
          data-wallet-wait
          data-crown-part="send"
        >
          {WALLET_LOADING}
        </p>
      ) : t.ready === 'no-wallet' ? (
        // Setting up a wallet trades nothing, so it takes one tap, not a hold.
        <button
          type="button"
          disabled={blocked || p.funding || preparing}
          onClick={() => t.send(ticked)}
          data-crown-part="send"
          className={`min-h-14 w-full rounded-card px-4 text-15 font-semibold text-enamel-950 ${DISABLED} ${
            tone === 'brass' ? 'bg-brass-500' : 'bg-lume-300'
          }`}
        >
          {p.funding ? 'Getting play mUSDC…' : preparing ? WALLET_PREPARING : label}
        </button>
      ) : (
        <div data-crown-part="send">
          <HoldButton
            label={label}
            act={`${buying ? 'call' : 'sell'} ${t.team}`}
            tone={tone}
            disabled={blocked || wait > 0 || sendDisabled(t.ready, t.check.ok, t.stage)}
            pending={t.stage !== null || resting}
            status={status}
            labelKey={t.stage ?? (resting ? 'rest' : undefined)}
            tick={t.stage === 'confirming'}
            onPressStart={p.onIntent}
            onConfirm={() => t.send(ticked)}
            face={
              <HoldFace
                state={p.state}
                price={p.market.price}
                ghost={ghost}
                ghostPending={t.quotePending}
              />
            }
          />
        </div>
      )}
      <div className="space-y-2 empty:hidden" data-crown-part="hint">
        {t.loaded && t.ready === 'no-wallet' && (
          <p className="text-12 text-ash-400">
            Sets up a play wallet in this browser, then you hold to call.
          </p>
        )}
        {!t.check.ok && t.check.reason && (
          <p className="text-13 text-amber-400">
            {t.check.reason}
            {t.check.fund && t.ready === 'ready' && (
              <>
                {' '}
                <button
                  type="button"
                  disabled={p.funding || preparing || blocked}
                  onClick={() => p.onFaucet(ticked)}
                  className="min-h-11 font-semibold underline disabled:opacity-50"
                >
                  {p.funding ? 'Requesting…' : preparing ? WALLET_PREPARING : FAUCET_BUTTON}
                </button>
              </>
            )}
          </p>
        )}
        {p.fundNote && !t.fundNoteHidden && <p className="text-13 text-lume-300">{p.fundNote}</p>}
        {requote && (
          <button
            type="button"
            onClick={t.quote.refresh}
            className="min-h-11 w-full rounded-card border border-amber-400/50 text-13 text-amber-400"
          >
            Get a new quote
          </button>
        )}
        {!unsure && !landedFailure && (
          // A RATE_LIMITED wait counts down on the HoldButton: the line leaves the seconds to it.
          <ErrorText
            error={t.shownError}
            countdown={effect === 'countdown'}
            gameFinal={p.game.status === 'final'}
          />
        )}
      </div>
      <details className="text-13" data-crown-part="cost">
        <summary className="min-h-11 cursor-pointer content-center text-center text-ash-400">
          {FEE_LINE}
        </summary>
        {quoted ? (
          <dl className="grid grid-cols-2 gap-y-1 font-mono text-13 tabular-nums">
            <dt className="font-sans text-ash-400">
              {buying ? 'Shares received' : 'mUSDC received'}
            </dt>
            <dd className="text-right">{usdc(quoted.amountOut)}</dd>
            <dt className="font-sans text-ash-400">Average price</dt>
            <dd className="text-right">{percent(quoted.avgPrice)}</dd>
            {buying && (
              <>
                <dt className="font-sans text-ash-400">If {t.team} wins</dt>
                <dd className="text-right">{usdc(quoted.amountOut)} mUSDC</dd>
              </>
            )}
            <dt className="font-sans text-ash-400">Price impact</dt>
            <dd className="text-right text-amber-400">
              {(quoted.priceImpactBps / 100).toFixed(2)}%
            </dd>
            <dt className="font-sans text-ash-400">Fee</dt>
            <dd className="text-right">{usdc(quoted.feeUsdc)} mUSDC</dd>
            <dt className="font-sans text-ash-400">
              Worst case (price moves {DEFAULT_SLIPPAGE_BPS / 100}%)
            </dt>
            <dd className="text-right">at least {usdc(quoted.minOut)}</dd>
          </dl>
        ) : (
          <p className="text-ash-400">The numbers show once the amount has a quote.</p>
        )}
      </details>
      <label
        className="flex min-h-11 items-center gap-2 rounded-card border border-line px-3 focus-within:border-ivory-100"
        data-crown-part="amount"
      >
        <input
          inputMode="decimal"
          value={t.amount}
          onChange={(e) => t.setAmount(e.target.value)}
          aria-label={buying ? 'mUSDC to spend' : 'Shares to sell'}
          className="w-full bg-transparent py-2 font-mono text-19 tabular-nums outline-none"
        />
        <span className="text-13 text-ash-400">{buying ? 'mUSDC' : 'shares'}</span>
      </label>
      {outcome && (
        <div className="space-y-2" data-crown-part="outcome">
          {/* Recording: the signature exists, so the explorer can show it while the chain decides. */}
          {recording && (
            <p className="text-center" data-recording-link>
              <ExplorerLink signature={recording} />
            </p>
          )}
          {t.done && <ReceiptCard receipt={t.done} takeFocus={t.takeReceiptFocus} />}
          {unsure ? (
            <UnsureCard signature={unsure} action={t.failedAction} />
          ) : (
            landedFailure && (
              <LandedFailedBox
                landed={landedFailure.landed}
                action={t.failedAction}
                code={landedFailure.error.code}
                reason={landedFailure.error.message}
                hint={landedFailure.error.hint}
              />
            )
          )}
        </div>
      )}
    </div>
  )
}
