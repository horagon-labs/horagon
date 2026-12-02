'use client'
// The game screen (spec 4.2, 3.7). One column below 1024 px, in this DOM order: Scorebug, the
// big Dial (18rem below 640 px), its state line, who moved the price (2 lines, spec 5.3), the
// Pusher, then the rest of who trades, the Tape, PositionCard, ResolutionCard and the rules, so
// the Pusher sits in the first phone viewport. From 1024 px a CSS grid places the same blocks in
// two columns, with no change of DOM order: Scorebug, Dial and who moved, then who trades and
// the Tape, on the left; the Pusher with the inline crown, then PositionCard and ResolutionCard,
// on the right. The layout is CSS only, so the first paint is the final layout at every width.
// Culture A2 (R8): the buzzer index on a stopped face, the Buzzer
// stop (never on load), the ◆ at the average entry, the move chip, the story plate and clutch
// dim (`data-hour`), each with its reduced-motion twin.
import type { GameDetail, GameHistory, Position, PracticeResponse } from '@horagon/sdk'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { winnerOf } from '../../lib/chrono/board'
import { clutchLine, isClutch, runFlashes } from '../../lib/chrono/clutch'
import { clutchView } from '../../lib/chrono/clutch-reserve'
import { faceCaption, liveNumber } from '../../lib/chrono/copy'
import { useFeel, useMotionReduced } from '../../lib/chrono/feel'
import { canTrade, type GameDial } from '../../lib/chrono/game'
import { buzz } from '../../lib/chrono/haptics'
import { isPractice } from '../../lib/chrono/practice'
import { findRuns, freshRun, latestRun } from '../../lib/chrono/runs'
import {
  atBuzzer,
  entryMark,
  holderLine,
  isStoppedFace,
  STOP_BUZZ,
  STOP_SPOKEN,
  stopLine,
  stopPrice,
} from '../../lib/chrono/stop'
import { storyOf } from '../../lib/chrono/story'
import { AgentLine, WhoMoved } from './agent-line'
import { useBuzzerStop, useMoveChip } from './buzzer-index'
import { ClutchBrief, ClutchLine } from './clutch-line'
import { Dial } from './dial'
import { dialName, runKeyOf, stateLine } from './dial-look'
import { ResolutionCard } from './resolution-card'
import { Scorebug } from './scorebug'
import { StoryPlate } from './story-plate'
import { Tape } from './tape'

export interface GameScreenProps {
  game: GameDetail
  history: GameHistory | undefined
  dial: GameDial
  /** Unix seconds from useNow. */
  now: number
  /** The game poll is failing: the thin red line and "Reconnecting…" (spec 4.4). */
  stale: boolean
  /** The Pusher and the crown (MarketBlock's crown part), right after who moved the price. */
  crown: ReactNode
  /** The PositionCard (MarketBlock's or GamePositions), after the Tape. */
  positionCard: ReactNode
  /** The wallet's positions, for the ◆, string 15 and the holder's buzz (A2). */
  positions?: readonly Position[]
  /**
   * A Practice game's other trader (R8). The agent's disclosure under the dial shows on a replay
   * only when the agent trades it: beside "No one else trades this replay" it would mislead.
   */
  counterparty?: PracticeResponse['counterparty'] | null
  /** The browser's read of the counterparty failed too: stop holding the agent's place. */
  counterpartyMissed?: boolean
  /** The page title ("MEM @ CLE"), at the head of the left column. */
  heading?: ReactNode
  /** Beside the title on the right: the share button, or the Practice plate. */
  aside?: ReactNode
  /** Under the title: the Practice note. */
  note?: ReactNode
}

/** The big dial: 18rem (288 px) below 640 px, so the Pusher fits the phone's first viewport. */
export const GAME_DIAL = 'mx-auto max-w-72 sm:max-w-md'

/** The failing-poll line (spec 4.4), on the screen, the loading face and the crown. */
export function Reconnecting({ stale, className }: { stale: boolean; className?: string }) {
  return stale ? (
    <p role="status" className={`font-mono text-12 text-red-400 ${className ?? 'text-center'}`}>
      Reconnecting…
    </p>
  ) : null
}

/**
 * The dial's state line, under the face rather than in it, so the caption keeps one line clear of
 * 0 and 100 (light branding review §4.2).
 */
export function StateLine({ children }: { children: string }) {
  return (
    <p className="mt-2 text-center text-13 text-balance text-ash-400" data-state-line>
      {children}
    </p>
  )
}

export function GameScreen(p: GameScreenProps) {
  const { game, dial } = p
  const winner = winnerOf(game)
  const latest = p.history && winner ? latestRun(findRuns(p.history, winner.pubkey)) : null
  // The Scorebug says "on an 8–0 run" in the present tense, so only while the game is live, the
  // number still moves and the run is recent. The flash key keeps the unfiltered run.
  const live = game.status === 'live' && liveNumber(dial.state)
  const run = live && p.history ? freshRun(latest, p.history) : null
  const [feel] = useFeel()
  const reduced = useMotionReduced()
  const trading = canTrade(dial.state)
  const entry = entryMark(p.positions, game.id)
  // The Buzzer stop plays once, on a page that saw the market trade (lib/chrono/stop.ts).
  const stop = useBuzzerStop(trading, atBuzzer(game), () => {
    if (entry !== null) buzz(feel, STOP_BUZZ)
  })
  const stopped = isStoppedFace(dial.state)
  const atStop =
    winner && stopped ? stopPrice(p.history, winner.pubkey, winner.endTs, winner.price) : null
  const chip = useMoveChip(dial.price, trading)
  const clutch = isClutch({ state: dial.state, price: dial.price, game, enabled: feel.clutchDim })
  const story = stopped ? storyOf(game, winner, p.history) : null
  // The run flash only for a run that moved the price 2 points or more; else the words only.
  const flashKey =
    latest && !runFlashes(latest.priceFrom, latest.priceTo) ? null : runKeyOf(p.history, latest)
  // Strings 14 and 15 after a Buzzer stop, while the market waits for its result; a proposed,
  // challenged or final result says its own words.
  const justStopped = stop > 0 && dial.state === 'closed'
  const line = justStopped
    ? stopLine(game)
    : clutch
      ? clutchLine(game)
      : stateLine(dial.state, game, dial.secsLeft, p.now)
  const mine = justStopped ? holderLine(game, p.positions, atStop) : null
  // Who trades a Practice replay is known from its counterparty (R8): the disclosure shows on a
  // replay only when the agent trades it, never beside "No one else trades this replay".
  const disclosed = winner && (!isPractice(game) || p.counterparty === 'agent')
  // Not known yet (the server's read missed; the browser asks): hold the agent's place, hidden,
  // so the usual answer, the agent trades it, moves nothing when it lands (CLS 0, spec 11.5).
  // When the browser's read fails as well (an error, or its 10 s timeout twice), the place goes,
  // so a read that never answers leaves no blank gap under the dial.
  const held = winner && isPractice(game) && p.counterparty == null && !p.counterpartyMissed
  const who = (part: ReactNode) =>
    disclosed ? part : held ? <div className="invisible">{part}</div> : null
  // Team liquidity (docs/clutch-window.md 11.3): the brief near the state line, the detail after
  // who trades, the diamond on the Tape and the transactions on the resolution card.
  const reserve = clutchView(game.clutch)
  return (
    <div
      className="space-y-6"
      data-hour={clutch ? 'clutch' : 'day'}
      data-motion={reduced ? 'reduced' : 'full'}
    >
      {/* Below 640 px the gaps step down to 8 px: the proof line above the header (first screen
          v2 §5.1) takes 25 px of the phone's first viewport, and the Pusher stays in it. */}
      <div className="grid gap-2 sm:gap-3 lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[auto_auto_1fr] lg:gap-x-6 lg:gap-y-4">
        <div className="space-y-2 sm:space-y-3 lg:col-start-1 lg:row-start-1" data-column="left">
          <div className="space-y-2 sm:space-y-3" data-game-head>
            {/* The failing poll says so in the title row, in a place always held for it (13ch, so
                it grows with the font, and a no-break space keeps its line box while all is well):
                it moves nothing when it comes (CLS 0). On a narrow screen
                or a large default font the row wraps rather than draw over the title. */}
            <div className="flex flex-wrap items-start gap-x-3">
              {p.heading}
              <div className="ml-auto flex flex-wrap items-start justify-end gap-x-3">
                <p
                  role="status"
                  className="min-w-[13ch] whitespace-nowrap pt-3 text-right font-mono text-12 text-error"
                  data-reconnecting
                >
                  {p.stale ? 'Reconnecting…' : ' '}
                </p>
                {p.aside}
              </div>
            </div>
            {p.note}
          </div>
          <Scorebug game={game} run={run} />
          <div>
            <Dial
              price={dial.price}
              modelProb={game.modelProb}
              timeLeft={dial.timeLeft}
              state={dial.state}
              caption={faceCaption(dial.state, game, winner?.outcome ?? null)}
              label={dial.label}
              liveDot={game.status === 'live'}
              stale={p.stale}
              runKey={flashKey}
              stopPrice={atStop}
              stop={stop}
              entry={entry}
              chip={chip}
              name={dialName(game.id)}
              secsLeft={dial.secsLeft}
              className={GAME_DIAL}
            />
            {story && (
              <div className="mt-2 flex justify-center">
                <StoryPlate story={story} />
              </div>
            )}
            <StateLine>{line}</StateLine>
            {mine && <p className="mt-1 text-center text-13 text-ink">{mine}</p>}
            <p className="sr-only" aria-live="polite">
              {stop > 0 ? STOP_SPOKEN : ''}
            </p>
          </div>
          {who(<WhoMoved activity={game.activity} trading={trading} />)}
          <ClutchBrief view={reserve} />
        </div>
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1" data-column="right">
          {p.crown}
        </div>
        <div className="space-y-6 lg:col-start-1 lg:row-span-2 lg:row-start-2 lg:pt-2">
          {who(<AgentLine activity={game.activity} />)}
          <ClutchLine view={reserve} />
          {winner && (
            <Tape
              history={p.history}
              market={winner.pubkey}
              home={game.home}
              away={game.away}
              // Who moved the price, one tick per swap (M4), only where the words say who trades.
              moves={disclosed ? game.activity.moves : undefined}
              movesOmitted={disclosed ? game.activity.movesOmitted : undefined}
              clutchAt={reserve?.mark ?? null}
            />
          )}
        </div>
        <div className="space-y-6 lg:col-start-2 lg:row-start-3 lg:pt-2" data-column="cards">
          {p.positionCard}
          <ResolutionCard game={game} state={dial.state} now={p.now} clutch={reserve} />
        </div>
      </div>
      <details className="rounded-card border border-line p-4 text-13" data-rule>
        <summary className="min-h-11 cursor-pointer content-center font-semibold text-ivory-100">
          Market rules
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ash-400">
          {game.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </details>
    </div>
  )
}

/** First load: the dial frame at full size, with no needle and no number yet (R5). */
export function GameLoading({ stale }: { stale: boolean }) {
  return (
    <div className="space-y-3">
      <Reconnecting stale={stale} />
      <Dial
        loading
        stale={stale}
        price={null}
        modelProb={null}
        timeLeft={1}
        state="pre"
        label="Setting the dial…"
        className={GAME_DIAL}
      />
    </div>
  )
}

/** NOT_FOUND or INVALID_INPUT: a still face that says so, and the way back (spec 4.4). */
export function NoGame() {
  return (
    <div className="space-y-4 text-center">
      <div>
        <Dial
          price={null}
          modelProb={null}
          timeLeft={0}
          state="void"
          label="No game here"
          className={GAME_DIAL}
        />
        <StateLine>No game here</StateLine>
      </div>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-15 text-lume-300 underline-offset-4 hover:underline"
      >
        Back to tonight's games
      </Link>
    </div>
  )
}
