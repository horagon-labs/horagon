// The house faucet: when the pm-AMM devnet faucet refuses (its one daily cap is shared by every
// wallet on devnet, and by the afternoon it can be used up), Horagon's sponsor sends the same
// 1,000 play mUSDC from a float it holds, so a fan's first tap does not end on "try again in 2 h".
// Play money on devnet, no value. One global bucket caps how many claims a day the float pays;
// the per-wallet and per-IP buckets of claimFaucet still run first.
import { type Db, rateLimitRefund, rateLimitTake } from '@horagon/db'
import { errorSummary } from '@horagon/sdk'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import { type Connection, type Keypair, PublicKey, Transaction } from '@solana/web3.js'
import type { Logger } from 'pino'
import type { FaucetClient } from './deps'
import { ApiError } from './problem'

/** What one house claim pays: the same as the pm-AMM faucet, in whole mUSDC and base units. */
export const HOUSE_CLAIM_USDC = 1_000
const HOUSE_CLAIM_BASE = 1_000_000_000n
const BUCKET = 'faucet:house'

export interface HouseFaucetDeps {
  db: Db
  connection: Pick<
    Connection,
    'getTokenAccountBalance' | 'getLatestBlockhash' | 'sendRawTransaction' | 'confirmTransaction'
  >
  sponsor: Keypair
  mint: PublicKey
  /** Claims the float pays per day, all wallets together. */
  perDay: number
  log: Logger
}

/** Pays one claim from the sponsor's mUSDC float; throws ApiError when it cannot. */
export function houseFaucet(d: HouseFaucetDeps): FaucetClient {
  return async (wallet) => {
    const owner = new PublicKey(wallet)
    const from = getAssociatedTokenAddressSync(d.mint, d.sponsor.publicKey)
    const to = getAssociatedTokenAddressSync(d.mint, owner)
    const held = await d.connection.getTokenAccountBalance(from, 'confirmed').then(
      (r) => BigInt(r.value.amount),
      () => 0n,
    )
    if (held < HOUSE_CLAIM_BASE) {
      throw new ApiError('RATE_LIMITED', 'The house float is empty', { retryAfterSecs: 3600 })
    }
    const wait = await rateLimitTake(d.db, BUCKET, {
      capacity: d.perDay,
      refillPerSec: d.perDay / 86_400,
    })
    if (wait > 0) {
      throw new ApiError('RATE_LIMITED', 'The house faucet is used up for today', {
        retryAfterSecs: wait,
      })
    }
    try {
      const { blockhash, lastValidBlockHeight } = await d.connection.getLatestBlockhash('confirmed')
      const tx = new Transaction({
        feePayer: d.sponsor.publicKey,
        blockhash,
        lastValidBlockHeight,
      }).add(
        createAssociatedTokenAccountIdempotentInstruction(d.sponsor.publicKey, to, owner, d.mint),
        createTransferCheckedInstruction(
          from,
          d.mint,
          to,
          d.sponsor.publicKey,
          HOUSE_CLAIM_BASE,
          6,
        ),
      )
      tx.sign(d.sponsor)
      const signature = await d.connection.sendRawTransaction(tx.serialize())
      const res = await d.connection.confirmTransaction(
        { signature, blockhash, lastValidBlockHeight },
        'confirmed',
      )
      if (res.value.err)
        throw new Error(`house claim failed on chain: ${JSON.stringify(res.value.err)}`)
      d.log.info({ wallet, sig: signature }, 'faucet house claimed')
      return { signature, amount: HOUSE_CLAIM_USDC }
    } catch (e) {
      // Nothing was paid, or it is unknown: the day's slot goes back either way, the per-wallet
      // bucket still holds the wallet to one claim an hour.
      await rateLimitRefund(d.db, BUCKET, { capacity: d.perDay }).catch(() => undefined)
      d.log.warn({ error: errorSummary(e), wallet }, 'faucet house failed')
      throw new ApiError('NETWORK', 'The house faucet could not send', { status: 502, cause: e })
    }
  }
}

/**
 * The pm-AMM faucet first; when it refuses or does not answer, the house faucet. When both fail,
 * the client sees the pm-AMM faucet's own error, as before.
 */
export function withHouseFallback(primary: FaucetClient, house: FaucetClient): FaucetClient {
  return async (wallet) => {
    try {
      return await primary(wallet)
    } catch (first) {
      if (
        !(first instanceof ApiError) ||
        (first.code !== 'RATE_LIMITED' && first.code !== 'NETWORK')
      ) {
        throw first
      }
      try {
        return await house(wallet)
      } catch {
        throw first
      }
    }
  }
}
