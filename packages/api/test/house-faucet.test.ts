// The house faucet pays a fan from the sponsor's float when the pm-AMM faucet refuses; a fake
// connection, a real PGlite database for the day's bucket.
import { createTestDb } from '@horagon/db/testing'
import { DEVNET_MUSDC_MINT } from '@horagon/sdk'
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import { Keypair, Transaction } from '@solana/web3.js'
import pino from 'pino'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FaucetClient } from '../src/deps'
import { HOUSE_CLAIM_USDC, houseFaucet, withHouseFallback } from '../src/house-faucet'
import { ApiError } from '../src/problem'

const sponsor = Keypair.generate()
const fan = Keypair.generate().publicKey
const SIG = '5'.repeat(88)
const float = getAssociatedTokenAddressSync(DEVNET_MUSDC_MINT, sponsor.publicKey)

let h: Awaited<ReturnType<typeof createTestDb>>
let held: bigint | null
let sent: Transaction[]
let chainErr: unknown
let sendError: Error | null

const connection = {
  getTokenAccountBalance: async () => {
    if (held === null) throw new Error('could not find account')
    return { context: { slot: 1 }, value: { amount: held.toString(), decimals: 6, uiAmount: 0 } }
  },
  getLatestBlockhash: async () => ({
    blockhash: '11111111111111111111111111111111',
    lastValidBlockHeight: 100,
  }),
  sendRawTransaction: async (raw: Buffer | Uint8Array) => {
    if (sendError) throw sendError
    sent.push(Transaction.from(raw))
    return SIG
  },
  confirmTransaction: async () => ({ context: { slot: 2 }, value: { err: chainErr } }),
} as never

const house = (perDay = 2) =>
  houseFaucet({
    db: h.db,
    connection,
    sponsor,
    mint: DEVNET_MUSDC_MINT,
    perDay,
    log: pino({ level: 'silent' }),
  })

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError)
    return e as ApiError
  }
  throw new Error('the claim did not fail')
}

beforeAll(async () => {
  h = await createTestDb()
})
afterAll(async () => {
  await h.close()
})
beforeEach(async () => {
  await h.db.execute('truncate table rate_limits')
  held = 50_000n * 1_000_000n
  sent = []
  chainErr = null
  sendError = null
})

describe('houseFaucet', () => {
  it('sends 1,000 mUSDC from the float, opening the fan’s token account, the sponsor paying', async () => {
    expect(await house()(fan.toBase58())).toEqual({ signature: SIG, amount: HOUSE_CLAIM_USDC })
    const [tx] = sent
    expect(tx?.feePayer?.equals(sponsor.publicKey)).toBe(true)
    const [create, transfer] = tx?.instructions ?? []
    expect(create?.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true)
    expect(transfer?.programId.equals(TOKEN_PROGRAM_ID)).toBe(true)
    const to = getAssociatedTokenAddressSync(DEVNET_MUSDC_MINT, fan)
    expect(transfer?.keys.map((k) => k.pubkey.toBase58()).slice(0, 4)).toEqual([
      float.toBase58(),
      DEVNET_MUSDC_MINT.toBase58(),
      to.toBase58(),
      sponsor.publicKey.toBase58(),
    ])
    // transferChecked: tag 12, amount 1e9 little-endian, 6 decimals.
    const data = transfer?.data ?? Buffer.alloc(0)
    expect(data[0]).toBe(12)
    expect(data.readBigUInt64LE(1)).toBe(1_000_000_000n)
    expect(data[9]).toBe(6)
  })

  it('refuses when the float holds less than one claim, or has no account', async () => {
    held = 999_999_999n
    expect((await failure(house()(fan.toBase58()))).code).toBe('RATE_LIMITED')
    held = null
    expect((await failure(house()(fan.toBase58()))).code).toBe('RATE_LIMITED')
    expect(sent).toEqual([])
  })

  it('pays at most perDay claims a day, all wallets together', async () => {
    const f = house(2)
    await f(fan.toBase58())
    await f(Keypair.generate().publicKey.toBase58())
    const err = await failure(f(Keypair.generate().publicKey.toBase58()))
    expect(err.code).toBe('RATE_LIMITED')
    expect(err.extra.retryAfterSecs).toBeGreaterThan(0)
    expect(sent).toHaveLength(2)
  })

  it('gives the day’s slot back when the send or the chain fails', async () => {
    const f = house(1)
    sendError = new Error('blockhash not found')
    expect((await failure(f(fan.toBase58()))).code).toBe('NETWORK')
    sendError = null
    chainErr = { InstructionError: [1, 'InsufficientFunds'] }
    expect((await failure(f(fan.toBase58()))).code).toBe('NETWORK')
    chainErr = null
    expect(await f(fan.toBase58())).toEqual({ signature: SIG, amount: HOUSE_CLAIM_USDC })
  })
})

describe('withHouseFallback', () => {
  const ok: FaucetClient = async () => ({ signature: 'up', amount: 1000 })
  const capped: FaucetClient = async () => {
    throw new ApiError('RATE_LIMITED', 'This wallet already claimed in the last hour', {
      retryAfterSecs: 6404,
    })
  }
  const down: FaucetClient = async () => {
    throw new ApiError('NETWORK', 'The pm-AMM faucet did not answer', { status: 502 })
  }
  const odd: FaucetClient = async () => {
    throw new ApiError('INVALID_INPUT', 'no')
  }
  const houseOk: FaucetClient = async () => ({ signature: 'house', amount: 1000 })
  const houseNo: FaucetClient = async () => {
    throw new ApiError('RATE_LIMITED', 'The house float is empty')
  }

  it('asks the pm-AMM faucet first and the house only when it refuses or does not answer', async () => {
    expect(await withHouseFallback(ok, houseOk)('w')).toEqual({ signature: 'up', amount: 1000 })
    expect(await withHouseFallback(capped, houseOk)('w')).toEqual({
      signature: 'house',
      amount: 1000,
    })
    expect(await withHouseFallback(down, houseOk)('w')).toEqual({
      signature: 'house',
      amount: 1000,
    })
    expect((await failure(withHouseFallback(odd, houseOk)('w'))).code).toBe('INVALID_INPUT')
  })

  it('shows the pm-AMM faucet’s own error when the house cannot pay either', async () => {
    const err = await failure(withHouseFallback(capped, houseNo)('w'))
    expect(err.code).toBe('RATE_LIMITED')
    expect(err.extra.retryAfterSecs).toBe(6404)
  })
})
