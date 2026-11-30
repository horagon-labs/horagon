// One ET night: the final games with a winner market, told from the winner's side, the upsets,
// and the reference agent's cap facts. An API build without the cap fields (`agent`) gets them
// computed here from the game's activity with the SDK's own cap rules (AGENT_CAP_ERAS), and a
// cap that those numbers cannot settle is reported as unknown, never guessed.
import { agentCapEra, agentCaps, parseAmount } from '@horagon/sdk'
import type { NightGameLenient } from '../api'
import type { Deps } from '../deps'
import { AGENT_DISCLOSURE, AGENT_NAME, gameClock, PLAY_MONEY, pct, utc } from '../format'
import { toolResult } from './common'

export const GET_NIGHT_DESCRIPTION =
  "Summarize one NBA night on Horagon (play money on Solana devnet): each final game with a winner market, told from the winner's side (opening and closing price, the low, overtime), the upsets (a winner that opened at 33% or less), who traded (the Reference agent (horagon:bot), fans, others), and the reference agent's per-game cap facts when present. Read-only."

interface CapFacts {
  source: 'api' | 'computed' | 'unknown'
  swaps: number
  capSwaps: number | null
  capUsdc: string | null
  cappedAt: string | null
  capKind: 'swaps' | 'budget' | null
  note?: string
}

async function capFacts(deps: Deps, g: NightGameLenient): Promise<CapFacts> {
  const served = g.agent
  const tipoff = Math.floor(Date.parse(g.scheduledTipoff) / 1000)
  const era = agentCapEra(tipoff)
  const caps = era ? agentCaps(era, g.period) : null
  const capUsdc = caps ? String(Number(caps.usdcRaw) / 1e6) : null
  if (served) {
    return {
      source: 'api',
      swaps: served.swaps,
      capSwaps: caps?.swaps ?? null,
      capUsdc,
      cappedAt: utc(served.cappedAt),
      capKind: served.capKind,
    }
  }
  if (!era || !caps) {
    return {
      source: 'unknown',
      swaps: g.calls.agent,
      capSwaps: null,
      capUsdc: null,
      cappedAt: null,
      capKind: null,
      note: 'no agent cap era covers this tip-off',
    }
  }
  // This API build serves no cap: read the game's activity and apply the same rules.
  const detail = await deps.api.game(g.id)
  const a = detail.activity.agent
  const last = detail.activity.lastAgentTradeTs
  if (a.swaps >= caps.swaps) {
    return {
      source: 'computed',
      swaps: a.swaps,
      capSwaps: caps.swaps,
      capUsdc,
      cappedAt: utc(last),
      capKind: 'swaps',
    }
  }
  // The volume counts buys and sells, so it is at least what the agent spent on buys.
  const volumeRaw = parseAmount(a.volumeUsdc)
  if (caps.usdcRaw - volumeRaw >= era.minSwapRaw) {
    return {
      source: 'computed',
      swaps: a.swaps,
      capSwaps: caps.swaps,
      capUsdc,
      cappedAt: null,
      capKind: null,
    }
  }
  return {
    source: 'unknown',
    swaps: a.swaps,
    capSwaps: caps.swaps,
    capUsdc,
    cappedAt: null,
    capKind: null,
    note: `the agent traded ${a.volumeUsdc} mUSDC (buys and sells); whether its buys reached the ${capUsdc} mUSDC budget needs the buy amounts, which this API build does not serve`,
  }
}

export async function getNight(deps: Deps, input: { date: string }) {
  const night = await deps.api.night(input.date)
  const games = await Promise.all(
    night.games.map(async (g) => {
      const cap = await capFacts(deps, g)
      const moments = g.moments ?? null
      return {
        id: g.id,
        matchup: `${g.away} @ ${g.home}`,
        final: { home: g.homeScore, away: g.awayScore },
        winner: g.winner,
        loser: g.loser,
        overtime: g.overtime,
        period: g.period,
        market: g.market,
        winnerOpened: g.openedBps / 10_000,
        winnerClosed: g.closed,
        upset: g.upset,
        moved: g.moved,
        low: g.low
          ? {
              at: utc(g.low.ts),
              winnerChance: g.low.prob,
              clock: gameClock(g.low.period, g.low.clockSecs),
              winnerScore: g.low.winnerScore,
              loserScore: g.low.loserScore,
              from: g.low.from,
            }
          : null,
        calls: g.calls,
        agent: cap,
        moments,
        haltAt: utc(g.haltTs ?? null),
        resolution: g.resolution,
      }
    }),
  )
  const missing = night.games.some((g) => g.moments === undefined)
  const lines = [
    `Night ${night.date} (ET): ${games.length} final games with a winner market, ${night.upsets} upsets (winner opened at 33% or less). Chances below are the winner's.`,
    ...games.map((g) => {
      const capText =
        g.agent.capKind !== null
          ? `capped (${g.agent.capKind}) at ${g.agent.cappedAt}`
          : g.agent.source === 'unknown'
            ? `cap unknown${g.agent.note ? `: ${g.agent.note}` : ''}`
            : `within its cap (${g.agent.swaps} of ${g.agent.capSwaps} swaps)`
      return `- ${g.id} ${g.matchup}: ${g.winner} won ${Math.max(g.final.home, g.final.away)}-${Math.min(g.final.home, g.final.away)}${g.overtime ? ' in overtime' : ''}; ${g.winner} opened ${pct(g.winnerOpened)}${g.upset ? ' (upset)' : ''}, closed ${pct(g.winnerClosed)}${g.low ? `, low ${pct(g.low.winnerChance)} at ${g.low.clock}` : ''}. Calls: ${AGENT_NAME} ${g.calls.agent}, fans ${g.calls.fans} from ${g.calls.fanWallets} wallets, others ${g.calls.others}; agent ${capText}. Result ${g.resolution.status}.`
    }),
    games.every((g) => g.calls.fans === 0)
      ? 'No fan traded this night: every price move came from the reference agent or other non-fan wallets.'
      : `Fans traded in ${games.filter((g) => g.calls.fans > 0).length} of ${games.length} games.`,
    ...(missing
      ? [
          'This API build serves no hero moments or halt times for this night; those fields are null here, not guessed.',
        ]
      : []),
    AGENT_DISCLOSURE,
    PLAY_MONEY,
  ]
  return toolResult(lines.join('\n'), {
    date: night.date,
    upsets: night.upsets,
    games,
    disclosure: AGENT_DISCLOSURE,
    notice: PLAY_MONEY,
  })
}
