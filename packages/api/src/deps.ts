import type { Db } from '@horagon/db'
import type { HoragonProgram } from '@horagon/sdk'
import type { Connection, Keypair, PublicKey } from '@solana/web3.js'
import type { Logger } from 'pino'

export interface FaucetResult {
  signature: string | null
  /** mUSDC, whole units (the pm-AMM faucet gives 1,000). */
  amount: number
}

/** Calls the pm-AMM faucet for one wallet. Throws ApiError(RATE_LIMITED) on its 429. */
export type FaucetClient = (wallet: string) => Promise<FaucetResult>

export interface SponsorConfig {
  keypair: Keypair
  /** Daily (UTC) cap on reserved lamports: fees plus ATA rent (spec 9). */
  dailyCapLamports: bigint
  /**
   * The last slice of the daily cap, spent only for wallets with a sponsored trade that landed
   * (`sponsoredTradeLanded`): a crowd of new wallets cannot use the whole budget up and switch
   * sponsored trades off for everyone. 0 turns it off.
   */
  reserveLamports: bigint
  /** Per wallet and per hashed IP (spec 9: 30 transactions an hour). */
  txPerHour: number
  /**
   * New token accounts the sponsor pays rent for, per day-sized bucket (default 26 a wallet: YES
   * and NO in 12 markets plus mUSDC; 78 an IP). Each costs 1,488,440 lamports on devnet (Tier 0,
   * S3a) that the user can keep by closing the account to themselves.
   */
  atasPerDay: { wallet: number; ip: number }
}

/** Everything a handler touches. Built once per process (Next.js instance, `horagon dev`). */
export interface ApiDeps {
  db: Db
  connection: Connection
  cluster: 'devnet' | 'localnet'
  program: HoragonProgram
  collateralMint: PublicKey
  /**
   * Absent: `/tx/submit` answers SPONSOR_REJECTED, and so do `/tx/trade` and `/tx/claim` unless
   * the request says `sponsored: false` (the user then pays the fee and rent).
   */
  sponsor?: SponsorConfig
  faucet: FaucetClient
  /** Public origin used in `evidence_uri` and links, e.g. https://horagon.com. */
  publicUrl: string
  /** Salt for hashing client IPs before they touch the DB or a log. */
  ipSalt: string
  /**
   * The VAPID public key (base64url) browsers subscribe with, from `VAPID_PUBLIC_KEY`. Absent:
   * the push routes but `/push/unsubscribe` answer 404. The private key never reaches the API.
   */
  vapidPublicKey?: string
  version: string
  log: Logger
  /** Unix seconds; injected so tests can freeze time. */
  now(): number
}
