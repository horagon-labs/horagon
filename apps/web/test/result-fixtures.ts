// The result read's test data (S11a): real captures only. The ATL @ BOS winner market of ET
// 11-27 (HU3TJDAV…), as GET /games/nba-401909330 served it read-only on 2026-11-30, the saved
// night of ET 11-27 (GET /nights/2026-11-27), the evidence its URI serves byte for byte, and the
// GameMarket and Config accounts a devnet RPC returned for it. States the chain no longer shows
// (proposed, challenged, halted, open) are this market with its status set back: test data only.
import { readFileSync } from 'node:fs'
import { type GameDetail, GameDetailSchema, NightSchema, type Resolution } from '@horagon/sdk'
import type { ResultData } from '../lib/result-read'

const json = (rel: string): unknown =>
  JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'))

export const MARKET = 'HU3TJDAVzBngceniuowhSfyPQbDytYbpuFeKMubuF3e5'
export const GAME: GameDetail = GameDetailSchema.parse(
  json('./fixtures/api/game-nba-401909330.json'),
)
export const NIGHT = NightSchema.parse(json('../../../tests/fixtures/nights/2026-11-27.night.json'))
export const NIGHT_GAME = (() => {
  const g = NIGHT.games.find((x) => x.market === MARKET)
  if (!g) throw new Error('the ET 11-27 night has no ATL @ BOS market')
  return g
})()
export const RESOLUTION = GAME.resolutions[0] as Resolution
/** The published evidence, the exact bytes hashed on chain. */
export const EVIDENCE_BODY = readFileSync(
  new URL('./fixtures/api/evidence-nba-401909330-winner.json', import.meta.url),
  'utf8',
)
export const ACCOUNTS = json('./fixtures/api/accounts-nba-401909330.json') as Record<
  'gameMarket' | 'config',
  { address: string; owner: string; data: string }
>

/** The recycled result as served. */
export const DATA: ResultData = {
  market: MARKET,
  game: GAME,
  resolution: RESOLUTION,
  night: NIGHT_GAME,
}

/** The same market with its record set back to an earlier status. */
export function atStatus(
  status: Resolution['status'],
  over: Partial<Resolution> = {},
  game: Partial<GameDetail> = {},
): ResultData {
  const early = status === 'open' || status === 'halted'
  const resolution: Resolution = {
    ...RESOLUTION,
    status,
    finalizeSig: status === 'finalized' || status === 'recycled' ? RESOLUTION.finalizeSig : null,
    recycleSig: status === 'recycled' ? RESOLUTION.recycleSig : null,
    proposeSig: early ? null : RESOLUTION.proposeSig,
    proposedAt: early ? null : RESOLUTION.proposedAt,
    outcome: early ? null : RESOLUTION.outcome,
    evidenceHash: early || status === 'challenged' ? null : RESOLUTION.evidenceHash,
    haltSig: status === 'open' ? null : RESOLUTION.haltSig,
    ...over,
  }
  const g: GameDetail = {
    ...GAME,
    markets: GAME.markets.map((m) => ({
      ...m,
      status,
      outcome: status === 'finalized' || status === 'recycled' ? m.outcome : null,
    })),
    resolutions: [resolution],
    ...game,
  }
  return { market: MARKET, game: g, resolution, night: status === 'open' ? null : NIGHT_GAME }
}
