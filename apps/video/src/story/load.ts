// Reads the saved snapshots (scripts/fetch.ts) from apps/video/data. Node only: renders read the
// derived story.json instead.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Game } from '@horagon/sdk'
import { DATA_DIR_NAME } from '../data/sources'

export interface Saved<T> {
  url: string
  fetchedAt: string
  status: number
  body: T
}

export interface SavedEvidence {
  url: string
  fetchedAt: string
  status: number
  sha256: string
  raw: string
}

export interface SavedChain {
  rpc: string
  checkedAt: string
  input: { market: string; gameMarket: string; evidenceUrl: string }
  accounts: Record<string, { owner: string; data: string } | null>
  bytes: Record<string, { fetchedAt: string; status: number; data: string }>
  result: { verdict: { kind: string; text: string } }
  signatures: {
    rpc: string
    checkedAt: string
    sigs: string[]
    value: Array<{ confirmationStatus?: string | null } | null> | undefined
  }
  /** Each signature's transaction as getTransaction returned it (fetch --tx-only adds these). */
  transactions?: {
    rpc: string
    checkedAt: string
    value: Array<{
      sig: string
      slot: number | null
      blockTime: number | null
      err: unknown
      accountKeys: string[] | null
    }>
  }
}

export interface ApiMarket {
  pubkey: string
  kind: string
  status: string
  initialPriceBps: number
  endTs: number
  price: number | null
  priceTs: number | null
  outcome: string | null
}

export interface ApiGame {
  id: string
  league: string
  home: string
  away: string
  scheduledTipoff: string
  status: Game['status']
  homeScore: number
  awayScore: number
  period: number
  clockSecs: number | null
  markets: ApiMarket[]
  resolutions: Array<{
    kind: string
    market: string
    gameMarket: string
    status: string
    outcome: string | null
    evidenceHash: string | null
    evidenceUrl: string | null
    proposeSig: string | null
    finalizeSig: string | null
  }>
  activity: {
    agent: { swaps: number; wallet?: string | null }
    fans: { swaps: number }
    others: { swaps: number }
  }
}

export interface ApiHistory {
  gameId: string
  snapshots: Array<{
    ts: number
    homeScore: number
    awayScore: number
    period: number
    clockSecs: number | null
    modelProb: number | null
  }>
  prices: Array<{ market: string; ts: number; price: number }>
}

export interface ApiNight {
  date: string
  upsets: number
  games: Array<{
    id: string
    winner: string
    openedBps: number
    upset: boolean
    closed: number | null
    low: { ts: number; prob: number; period: number; clockSecs: number | null; from: string } | null
  }>
}

export interface SavedGame {
  game: Saved<ApiGame>
  history: Saved<ApiHistory>
  evidence: SavedEvidence | null
  chain: SavedChain | null
}

export interface SavedNight {
  date: string
  night: Saved<ApiNight>
  list: Saved<{ games: Array<{ id: string; league: string }> }>
  games: SavedGame[]
}

export interface Snapshot {
  nights: SavedNight[]
  record: Saved<{ markets: number; final: number }>
}

export const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', DATA_DIR_NAME)

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const maybe = <T>(path: string): T | null => (existsSync(path) ? read<T>(path) : null)

/** Every snapshotted night, oldest first, with its games in the order /games?date= gave them. */
export function loadSnapshot(dir = dataDir): Snapshot {
  const dates = readdirSync(dir)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
  const nights = dates.map((date): SavedNight => {
    const at = (...p: string[]) => join(dir, date, ...p)
    const list = read<SavedNight['list']>(at('games.json'))
    const games = list.body.games
      .filter((g) => g.league === 'NBA')
      .map(
        (g): SavedGame => ({
          game: read(at('game', `${g.id}.json`)),
          history: read(at('history', `${g.id}.json`)),
          evidence: maybe(at('evidence', `${g.id}.json`)),
          chain: maybe(at('chain', `${g.id}.json`)),
        }),
      )
    return { date, night: read(at('night.json')), list, games }
  })
  return { nights, record: read(join(dir, 'record.json')) }
}
