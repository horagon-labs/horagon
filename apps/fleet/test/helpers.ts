// Fakes for the fleet's tests: a strategy input builder, an API that answers live games, and a
// Connection that knows one market account (the S1 devnet market the SDK's spike recorded) and
// records every send. No network, and only freshly generated keys.
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import type { RunnerConnection, StrategyInput } from '@horagon/agent-kit'
import {
  decodeMarket,
  deriveMarketPda,
  type Game,
  type GameDetail,
  type GameHistory,
  type GameSwaps,
  PM_AMM_PROGRAM_ID,
  type PositionsResponse,
} from '@horagon/sdk'
import { type AccountInfo, Keypair, type PublicKey } from '@solana/web3.js'
import type { FleetApi } from '../src/api-cache'

const S1 = JSON.parse(
  readFileSync(
    new URL('../../../packages/sdk/test/fixtures/s1-swaps.json', import.meta.url),
    'utf8',
  ),
) as { swaps: Array<{ now: number; marketDataBase64: string }> }

const s1 = S1.swaps[0] as { now: number; marketDataBase64: string }
export const MARKET_DATA = Buffer.from(s1.marketDataBase64, 'base64')
export const MARKET_ACCOUNT = decodeMarket(MARKET_DATA)
export const MARKET = deriveMarketPda(MARKET_ACCOUNT.marketId)
/** The S1 market's own time: 598 s before its end_ts, its price 0.5. */
export const NOW = s1.now

/** The S1 market account with another end_ts (a long fake run outlives the real one). */
export function marketDataEnding(endTs: number): Buffer {
  const old = Buffer.alloc(8)
  old.writeBigInt64LE(BigInt(MARKET_ACCOUNT.endTs))
  const at = MARKET_DATA.indexOf(old)
  if (at < 0 || MARKET_DATA.indexOf(old, at + 1) >= 0) throw new Error('end_ts not found once')
  const data = Buffer.from(MARKET_DATA)
  data.writeBigInt64LE(BigInt(endTs), at)
  return data
}

/** One market at one moment, as the kit runner hands it to a strategy. */
export function input(
  over: {
    now?: number
    homePrice?: number
    model?: number | null
    period?: number
    clockSecs?: number | null
    gameSecs?: number | null
    homeScore?: number
    awayScore?: number
    lastSwapAt?: number | null
    liquidityUsdc?: number | null
    market?: string
    gameId?: string
  } = {},
): StrategyInput {
  const now = over.now ?? 1_000_000
  const period = over.period ?? 2
  const clockSecs = over.clockSecs === undefined ? 300 : over.clockSecs
  return {
    now,
    game: {
      id: over.gameId ?? 'nba-1',
      league: 'NBA',
      home: 'NYK',
      away: 'MIA',
      status: 'live',
      period,
      clockSecs,
      homeScore: over.homeScore ?? 40,
      awayScore: over.awayScore ?? 38,
      tipoff: now - 1_800,
    },
    market: {
      pubkey: over.market ?? 'market-1',
      endTs: now + 7_200,
      homePrice: over.homePrice ?? 0.5,
      liquidityUsdc: over.liquidityUsdc === undefined ? 1_000 : over.liquidityUsdc,
    },
    model: { home: over.model === undefined ? 0.5 : over.model, ageSecs: 10 },
    timeLeft: {
      marketSecs: 7_200,
      gameSecs:
        over.gameSecs !== undefined
          ? over.gameSecs
          : period >= 1 && period <= 4 && clockSecs !== null
            ? (4 - period) * 720 + clockSecs
            : null,
    },
    position: {
      homeShares: 0,
      awayShares: 0,
      spentUsdc: 0,
      swaps: 0,
      lastSwapAt: over.lastSwapAt ?? null,
    },
    caps: { usdcLeft: 400, swapsLeft: 15, perSwapMax: 40 },
  }
}

export function liveGame(over: Partial<Game> = {}, market: Partial<Game['markets'][number]> = {}) {
  const game: Game = {
    id: 'nba-1',
    league: 'NBA',
    home: 'NYK',
    away: 'MIA',
    scheduledTipoff: new Date((NOW - 1_800) * 1000).toISOString(),
    status: 'live',
    homeScore: 40,
    awayScore: 38,
    period: 4,
    clockSecs: 200,
    featured: false,
    modelProb: 0.7,
    markets: [
      {
        pubkey: MARKET.toBase58(),
        kind: 'winner',
        status: 'open',
        endTs: MARKET_ACCOUNT.endTs,
        initialPriceBps: 5000,
        seedUsdc: '1000',
        price: 0.5,
        priceTs: NOW,
        outcome: null,
        ...market,
      },
    ],
    updatedAt: new Date(NOW * 1000).toISOString(),
    ...over,
  }
  return game
}

export class FakeApi implements FleetApi {
  games_: Game[] = [liveGame()]
  swaps_: GameSwaps['swaps'] = []
  swapsFail = false
  /** The Clutch Window's state on every game, as GET /games/{id} sends it. */
  clutch_: 'active' | 'withdrawn' | null = null
  reads = { list: 0, history: 0, swaps: 0, portfolio: 0, faucet: 0, claims: 0, get: 0 }
  balance: string | null = '1000'
  faucetFails = false
  /** Model snapshot age, seconds before the fake clock. */
  now = NOW

  games = {
    list: async () => {
      this.reads.list++
      return this.games_
    },
    get: async (id: string): Promise<GameDetail> => {
      this.reads.get++
      const g = this.games_.find((x) => x.id === id)
      return {
        ...g,
        clutch: this.clutch_ === null ? null : { state: this.clutch_ },
      } as unknown as GameDetail
    },
    history: async (id: string): Promise<GameHistory> => {
      this.reads.history++
      const g = this.games_.find((x) => x.id === id)
      return {
        gameId: id,
        snapshots: [
          {
            ts: this.now - 10,
            homeScore: g?.homeScore ?? 0,
            awayScore: g?.awayScore ?? 0,
            period: g?.period ?? 1,
            clockSecs: g?.clockSecs ?? null,
            modelProb: g?.modelProb ?? null,
          },
        ],
        prices: [],
      } as unknown as GameHistory
    },
    swaps: async (id: string): Promise<GameSwaps> => {
      this.reads.swaps++
      if (this.swapsFail) throw new Error('swaps read failed')
      return { gameId: id, swaps: this.swaps_ }
    },
  }
  claims = {
    build: async () => {
      this.reads.claims++
      return { txs: [], markets: [] }
    },
  }
  portfolio = async (wallet: string): Promise<PositionsResponse> => {
    this.reads.portfolio++
    return { wallet, usdcBalance: this.balance, positions: [] }
  }
  practice = async () => ({ current: null, nextAt: null, counterparty: 'none' as const })
  faucet = async (_wallet: string) => {
    this.reads.faucet++
    if (this.faucetFails) throw new Error('429 too many requests')
    return { signature: null, amountUsdc: '1000' }
  }
}

export class FakeConnection implements RunnerConnection {
  /** The market account's bytes. */
  data: Buffer = MARKET_DATA
  sent: Uint8Array[] = []
  airdrops: string[] = []
  airdropFails = false
  lamports = 2_000_000_000
  genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'

  getGenesisHash = async () => this.genesis
  getBalance = async () => this.lamports
  requestAirdrop = async (to: PublicKey) => {
    if (this.airdropFails) throw new Error('429 Too Many Requests')
    this.airdrops.push(to.toBase58())
    return 'airdrop-sig'
  }
  getMultipleAccountsInfo = async (keys: PublicKey[]) =>
    keys.map((k) =>
      k.equals(MARKET)
        ? ({
            owner: PM_AMM_PROGRAM_ID,
            data: Buffer.from(this.data),
            lamports: 1,
            executable: false,
            rentEpoch: 0,
          } as AccountInfo<Buffer>)
        : null,
    )
  getLatestBlockhash = async () => ({
    blockhash: Keypair.generate().publicKey.toBase58(),
    lastValidBlockHeight: 1_000,
  })
  sendRawTransaction = async (bytes: Buffer | Uint8Array | number[]) => {
    this.sent.push(Uint8Array.from(bytes as Uint8Array))
    return 'sig'
  }
  confirmTransaction = (async () => ({
    context: { slot: 1 },
    value: { err: null },
  })) as unknown as RunnerConnection['confirmTransaction']
}
