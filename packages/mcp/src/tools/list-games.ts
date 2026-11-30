import { etNight } from '@horagon/sdk'
import type { Deps } from '../deps'
import { gameClock, PLAY_MONEY, pct, utc } from '../format'
import { matchup, scoreLine, toolResult } from './common'

export const LIST_GAMES_DESCRIPTION =
  'List the NBA games of one ET game date on Horagon (play money on Solana devnet), with each game status and score, its winner market status, the market price as the chance the home team wins, and the model chance. Read-only. Without a date the API answers the current night and the next day.'

export async function listGames(deps: Deps, input: { date?: string | undefined }) {
  const games = await deps.api.games(input.date)
  const rows = games.map((g) => {
    const m = g.markets.find((x) => x.kind === 'winner') ?? null
    return {
      id: g.id,
      matchup: matchup(g),
      home: g.home,
      away: g.away,
      tipoff: g.scheduledTipoff,
      status: g.status,
      score: { home: g.homeScore, away: g.awayScore },
      clock: g.status === 'live' ? gameClock(g.period, g.clockSecs) : null,
      market: m
        ? {
            pubkey: m.pubkey,
            status: m.status,
            homeChance: m.price,
            priceAt: utc(m.priceTs),
            openedHomeChance: m.initialPriceBps / 10_000,
            outcome: m.outcome,
          }
        : null,
      modelHomeChance: g.modelProb,
    }
  })
  const date = input.date ?? `the current night (${etNight(deps.now())} ET) and the next day`
  const lines = rows.map((r) => {
    const market = r.market
      ? `market ${r.market.status}, price ${r.home} ${pct(r.market.homeChance)}`
      : 'no market'
    const clock = r.clock ? ` ${r.clock}` : ''
    return `- ${r.id} ${r.matchup}: ${scoreLine({ ...r, homeScore: r.score.home, awayScore: r.score.away })}${clock}; ${market}; model ${r.home} ${pct(r.modelHomeChance)}`
  })
  const summary = [
    `${rows.length} games for ${date}. Prices and the model are the chance the home team wins.`,
    ...lines,
    PLAY_MONEY,
  ].join('\n')
  return toolResult(summary, {
    date: input.date ?? null,
    games: rows,
    notice: PLAY_MONEY,
  })
}
