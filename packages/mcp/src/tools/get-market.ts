import { decodeMarketAccount, liveMarket } from '@horagon/sdk'
import { PublicKey } from '@solana/web3.js'
import type { Deps } from '../deps'
import { AGENT_DISCLOSURE, AGENT_NAME, gameClock, PLAY_MONEY, pct, utc } from '../format'
import { matchup, scoreLine, toolResult, winnerMarket } from './common'

export const GET_MARKET_DESCRIPTION =
  'Read one Horagon game and its winner market (play money on Solana devnet): the market status, the price as the chance the home team wins (from the API and read live from the pm-AMM account on chain), the model chance, who traded (the Reference agent (horagon:bot) vs fans vs other wallets), and the resolution status with its on-chain signatures. Read-only.'

export async function getMarket(deps: Deps, input: { gameId: string }) {
  const game = await deps.api.game(input.gameId)
  const m = winnerMarket(game)
  const resolution = game.resolutions.find((r) => r.market === m.pubkey) ?? null

  let onChain: Record<string, unknown>
  try {
    const info = await deps.rpc.getAccountInfo(new PublicKey(m.pubkey), 'confirmed')
    if (!info) {
      onChain = { read: false, reason: 'the pm-AMM market account was not found on chain' }
    } else {
      const acct = decodeMarketAccount(info)
      const live = liveMarket(acct, deps.now())
      onChain = {
        read: true,
        homeChance: live.price,
        closed: live.closed,
        resolved: acct.resolved,
        winningSide: acct.winningSide === 1 ? 'yes' : acct.winningSide === 2 ? 'no' : null,
        endTs: utc(acct.endTs),
        name: acct.name,
      }
    }
  } catch (err) {
    onChain = { read: false, reason: err instanceof Error ? err.message : String(err) }
  }

  const a = game.activity
  const activity = {
    agent: {
      label: AGENT_NAME,
      wallet: a.agent.wallet,
      swaps: a.agent.swaps,
      volumeUsdc: a.agent.volumeUsdc,
      lastTradeAt: utc(a.lastAgentTradeTs),
      cappedAt: utc(a.agent.cappedAt ?? null),
      capKind: a.agent.capKind ?? null,
    },
    fans: { ...a.fans, lastTradeAt: utc(a.lastFanTradeTs) },
    others: a.others,
  }
  const summary = [
    `${game.id} ${matchup(game)}: ${scoreLine(game)}${game.status === 'live' ? ` ${gameClock(game.period, game.clockSecs)}` : ''}.`,
    `Winner market ${m.pubkey}: ${m.status}. Opened at ${game.home} ${pct(m.initialPriceBps / 10_000)}; last indexed price ${game.home} ${pct(m.price)} at ${utc(m.priceTs) ?? 'n/a'}; model ${game.home} ${pct(game.modelProb)}.`,
    onChain.read
      ? `On chain now: ${onChain.resolved ? `resolved ${String(onChain.winningSide).toUpperCase()} (YES = ${game.home} wins)` : onChain.homeChance === null ? 'no live price (halted or past end)' : `${game.home} ${pct(onChain.homeChance as number)}`}.`
      : `On chain: not read (${String(onChain.reason)}).`,
    `Who traded: ${AGENT_NAME} ${a.agent.swaps} swaps, ${a.agent.volumeUsdc} mUSDC; fans ${a.fans.swaps} swaps from ${a.fans.wallets} wallets, ${a.fans.volumeUsdc} mUSDC; other wallets ${a.others.swaps} swaps.${a.fans.swaps === 0 && a.agent.swaps > 0 ? ' Every price move on this market came from the reference agent or other non-fan wallets, not fans.' : ''}`,
    resolution
      ? `Resolution: ${resolution.status}${resolution.outcome ? `, outcome ${resolution.outcome.toUpperCase()} (YES = ${game.home} wins)` : ''}${resolution.proposeSig ? `; propose ${resolution.proposeSig}` : ''}${resolution.finalizeSig ? `; finalize ${resolution.finalizeSig}` : ''}. Check it yourself with verify_resolution.`
      : 'Resolution: none yet.',
    AGENT_DISCLOSURE,
    PLAY_MONEY,
  ].join('\n')
  return toolResult(summary, {
    gameId: game.id,
    matchup: matchup(game),
    status: game.status,
    score: { home: game.homeScore, away: game.awayScore },
    period: game.period,
    clockSecs: game.clockSecs,
    modelHomeChance: game.modelProb,
    market: {
      pubkey: m.pubkey,
      status: m.status,
      homeChance: m.price,
      priceAt: utc(m.priceTs),
      openedHomeChance: m.initialPriceBps / 10_000,
      endTs: utc(m.endTs),
      seedUsdc: m.seedUsdc,
      outcome: m.outcome,
    },
    onChain,
    activity,
    resolution,
    rules: game.rules,
    disclosure: AGENT_DISCLOSURE,
    notice: PLAY_MONEY,
  })
}
