// Mocks for the kit's tests: a Connection that knows one market account (the S1 devnet market,
// recorded by the SDK's spike) and records every send, and an API that answers one live game.
// No network, and only freshly generated keys.
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import {
  decodeMarket,
  deriveMarketPda,
  type Game,
  type GameHistory,
  PM_AMM_PROGRAM_ID,
  type PositionsResponse,
} from '@horagon/sdk'
import { type AccountInfo, Keypair, type PublicKey } from '@solana/web3.js'
import { runConfig } from '../src/config'
import { type Ledger, memoryLedger } from '../src/ledger'
import { Runner, type RunnerApi, type RunnerConnection, type RunnerDeps } from '../src/runner'
import type { Call, Strategy, StrategyInput } from '../src/strategy'

const S1 = JSON.parse(
  readFileSync(new URL('../../sdk/test/fixtures/s1-swaps.json', import.meta.url), 'utf8'),
) as { swaps: Array<{ now: number; marketDataBase64: string }> }

const s1 = S1.swaps[0] as { now: number; marketDataBase64: string }
export const MARKET_DATA = Buffer.from(s1.marketDataBase64, 'base64')
export const MARKET_ACCOUNT = decodeMarket(MARKET_DATA)
export const MARKET = deriveMarketPda(MARKET_ACCOUNT.marketId)
/** The S1 market's own time: 598 s before its end_ts, its price 0.5. */
export const NOW = s1.now
export const BLOCKHASH = Keypair.generate().publicKey.toBase58()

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
    period: 2,
    clockSecs: 300,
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

export class MockApi implements RunnerApi {
  game: Game = liveGame()
  /** Newest model snapshot, seconds before now; null: no snapshot. */
  modelAge: number | null = 10
  balance = '1000'
  positions: PositionsResponse['positions'] = []
  historyCalls = 0
  claimBuilds: Array<{ wallet: string; sponsored?: boolean }> = []
  claimTxs: string[] = []

  games = {
    list: async () => [this.game],
    get: async () => {
      throw new Error('not used')
    },
    history: async (): Promise<GameHistory> => {
      this.historyCalls++
      return {
        gameId: this.game.id,
        snapshots:
          this.modelAge === null
            ? []
            : [
                {
                  ts: NOW - this.modelAge,
                  homeScore: 40,
                  awayScore: 38,
                  period: 2,
                  clockSecs: 300,
                  modelProb: this.game.modelProb,
                },
              ],
        prices: [],
      } as GameHistory
    },
  }
  claims = {
    build: async (req: { wallet: string; sponsored?: boolean }) => {
      this.claimBuilds.push(req)
      return {
        txs: this.claimTxs.map((tx) => ({ tx, feePayer: req.wallet, expiresAt: 0 })),
        markets: this.claimTxs.map(() => MARKET.toBase58()),
      }
    },
  }
  portfolio = async (wallet: string): Promise<PositionsResponse> => ({
    wallet,
    usdcBalance: this.balance,
    positions: this.positions,
  })
  /** The Practice run's current game; null: none live. */
  practiceGame: Game | null = null
  practice = async () => ({
    current: this.practiceGame,
    nextAt: null,
    counterparty: 'none' as const,
  })
}

export class MockConnection implements RunnerConnection {
  sent: Uint8Array[] = []
  /** What the ledger held when each send was made. */
  ledgerAtSend: string[][] = []
  ledger: Ledger | null = null
  sendFails: Error | null = null
  confirmFails = false
  genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
  marketOwner: PublicKey = PM_AMM_PROGRAM_ID

  getGenesisHash = async () => this.genesis
  getBalance = async () => 2_000_000_000
  requestAirdrop = async () => 'airdrop'
  getMultipleAccountsInfo = async (keys: PublicKey[]) =>
    keys.map((k) =>
      k.equals(MARKET)
        ? ({
            owner: this.marketOwner,
            data: Buffer.from(MARKET_DATA),
            lamports: 1,
            executable: false,
            rentEpoch: 0,
          } as AccountInfo<Buffer>)
        : null,
    )
  getLatestBlockhash = async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 1_000 })
  sendRawTransaction = async (bytes: Buffer | Uint8Array | number[]) => {
    this.ledgerAtSend.push(
      (this.ledger?.lines() ?? []).map(
        (l) => `${l.type}:${l.sig}:${'status' in l ? l.status : ''}`,
      ),
    )
    if (this.sendFails) throw this.sendFails
    this.sent.push(Uint8Array.from(bytes as Uint8Array))
    return 'sig'
  }
  confirmTransaction = (async () => {
    if (this.confirmFails) throw new Error('confirmation timed out')
    return { context: { slot: 1 }, value: { err: null } }
  }) as unknown as RunnerConnection['confirmTransaction']
}

/** A strategy that always calls; its inputs are kept. */
export function alwaysCall(call: Partial<Call> = {}): Strategy & { inputs: StrategyInput[] } {
  const inputs: StrategyInput[] = []
  return {
    name: 'always',
    inputs,
    decide(input) {
      inputs.push(input)
      return { side: 'home', usdc: 25, reason: 'always', ...call }
    },
  }
}

export function makeRunner(over: Partial<RunnerDeps> = {}) {
  const api = new MockApi()
  const connection = new MockConnection()
  const ledger = over.ledger ?? memoryLedger()
  connection.ledger = ledger
  const lines: string[] = []
  let now = NOW
  const deps: RunnerDeps = {
    api,
    connection,
    strategy: alwaysCall(),
    name: 'test-agent',
    agent: Keypair.generate(),
    mode: { live: false, practice: false },
    config: runConfig(),
    ledger,
    now: () => now,
    log: (l) => lines.push(l),
    ...over,
  }
  return {
    runner: new Runner(deps),
    deps,
    api: (over.api as MockApi | undefined) ?? api,
    connection: (over.connection as MockConnection | undefined) ?? connection,
    ledger,
    lines,
    setNow: (t: number) => {
      now = t
    },
  }
}
