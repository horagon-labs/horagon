'use client'
// The game screen's data (Chronometer spec 4.2, 5.2): the game every 3 s and its history every
// 15 s as before, plus the winner market's state every 60 s for its real start_ts. While a
// result is proposed, the published evidence JSON names the proposed side, so the needle can
// turn toward it. No new endpoint: both are routes the SDK client already has. The server's first
// frame (R5, lib/server/initial.ts) draws the game, its real price included, until the first
// poll answers; without it the page opens on a dial with no needle. A Practice replay's other
// trader comes from the server's GET /practice; when that read missed (slow or failed), the
// browser reads it once a minute, so the disclosure is never dropped for the whole visit.
// Every read goes through the lean client (lib/api-lean-game.ts, S5), so zod is not part of this
// page's first load; the evidence validator, which parses with zod, loads only with a proposed
// result's evidence.
import type { PracticeResponse } from '@horagon/sdk'
import { isHoragonError } from '@horagon/sdk/errors'
import type { ReactNode } from 'react'
import { leanApi } from '../lib/api-lean'
import { leanGameApi } from '../lib/api-lean-game'
import { winnerOf } from '../lib/chrono/board'
import { gameDial } from '../lib/chrono/game'
import { pollHealth } from '../lib/chrono/health'
import { useNow } from '../lib/chrono/now'
import { isPractice } from '../lib/chrono/practice'
import { fullTitle, gameMeta } from '../lib/meta'
import type { InitialGame } from '../lib/server/initial'
import { usePoll } from '../lib/use-poll'
import { BeforeOpen } from './chrono/before-open'
import { GameLoading, GameScreen, NoGame } from './chrono/game-screen'
import { GamePositions, MarketBlock, MarketPart } from './chrono/market-block'
import { PracticeNote, PracticePlate } from './chrono/practice-plate'
import { ErrorText } from './error-text'
import { Matchup } from './feed-text'
import { ShareButton } from './share-button'
import { useWallet } from './wallet'

const SLOW_POLL_MS = 60_000

export function GameView({
  id,
  initial,
  counterparty: fromServer = null,
}: {
  id: string
  initial?: InitialGame
  /** A Practice game's other trader, from GET /practice on the server; null when not known. */
  counterparty?: PracticeResponse['counterparty'] | null
}) {
  const detail = usePoll(`game:${id}`, () => leanGameApi.game(id))
  const { address, portfolio } = useWallet()
  const history = usePoll(`history:${id}`, () => leanGameApi.history(id), 15_000)
  const game = detail.data ?? initial?.game
  const winner = game ? winnerOf(game) : undefined
  const pubkey = winner?.pubkey ?? ''
  const marketState = usePoll(
    pubkey ? `market:${pubkey}` : null,
    () => leanGameApi.market(pubkey),
    SLOW_POLL_MS,
  )
  // The side the published evidence names: its validator (zod) loads with the first proposal.
  const evidence = usePoll(
    winner?.status === 'proposed' ? `evidence:${id}` : null,
    async () => {
      const [{ json }, { proposedOutcome }] = await Promise.all([
        leanGameApi.evidence(id, 'winner'),
        import('../lib/chrono/evidence'),
      ])
      return proposedOutcome(json)
    },
    SLOW_POLL_MS,
  )
  // 0 while hydrating (lib/chrono/now.ts): the server's clock, so both renders match.
  const now = useNow() || (initial?.now ?? 0)
  const health = pollHealth(detail)
  const practice = game ? isPractice(game) : false
  const practiceRead = usePoll(
    practice && fromServer === null ? 'practice' : null,
    () => leanApi.practice(),
    SLOW_POLL_MS,
  )
  const counterparty = fromServer ?? practiceRead.data?.counterparty ?? null
  // The browser's read failed too: the places held for the agent's lines go (no blank gap).
  const counterpartyMissed = counterparty === null && practiceRead.error !== undefined

  if (!game) {
    // A malformed id is refused as INVALID_INPUT before the lookup: it names no game either.
    const missing =
      (isHoragonError(detail.error) &&
        (detail.error.code === 'NOT_FOUND' || detail.error.code === 'INVALID_INPUT')) ||
      initial?.missing === true
    if (missing) return <NoGame />
    return (
      <div className="space-y-3">
        <GameLoading stale={health.stale} />
        <ErrorText error={health.error} />
      </div>
    )
  }

  const proposed = evidence.data ?? null
  const dial = gameDial(game, winner, marketState.data?.startTs ?? null, proposed, now)
  const meta = gameMeta(game, now)
  // A Practice replay (R8) wears its plate where the share button sits: it is never shared.
  // When the agent trades it, who moved the price under the dial says so (spec 5.3), so the note
  // under the title does not say it a second time: one fact, once, and the Pusher stays in the
  // first phone viewport. "No one else trades" has no other place, so the note keeps it.
  const noteCounterparty = counterparty === 'agent' && winner ? null : counterparty
  const screen = (crown: ReactNode, positionCard: ReactNode) => (
    <GameScreen
      game={game}
      history={history.data}
      dial={dial}
      now={now}
      stale={health.stale}
      positions={portfolio?.wallet === address ? portfolio?.positions : undefined}
      counterparty={counterparty}
      counterpartyMissed={counterpartyMissed}
      heading={
        <h1 className="pt-3 text-13 font-medium uppercase tracking-[0.2em] text-brass-500">
          <Matchup away={game.away} home={game.home} />
        </h1>
      }
      aside={
        practice ? (
          <PracticePlate />
        ) : (
          <ShareButton title={fullTitle(meta.title)} text={meta.title} />
        )
      }
      note={practice ? <PracticeNote game={game} counterparty={noteCounterparty} /> : null}
      crown={crown}
      positionCard={positionCard}
    />
  )
  return (
    <div className="space-y-3">
      {winner ? (
        <MarketBlock
          key={winner.pubkey}
          game={game}
          market={winner}
          dial={dial}
          now={now}
          stale={health.stale}
          onMarketStale={detail.refresh}
          botTrades={
            !practice ||
            (counterparty === null ? (counterpartyMissed ? false : null) : counterparty === 'agent')
          }
        >
          {screen(<MarketPart part="crown" />, <MarketPart part="positionCard" />)}
        </MarketBlock>
      ) : (
        screen(
          <BeforeOpen game={game} now={now} />,
          <GamePositions game={game} canSell={false} onSell={() => {}} />,
        )
      )}
      <ErrorText error={health.error} />
    </div>
  )
}
