// A fake devnet for the Clutch Window: one NBA winner market (MEM@CLE, chain-fixtures' game),
// its GameMarket, the Authority's and the reserve's LpPositions, the pm-AMM Market, the Clock,
// the attestor's and the treasury's mUSDC, and a sender that runs a SendSpec's hooks the way
// TxSender does (precheck, onAttempt, isDone) and applies what the programs would do.
import type { Db } from '@horagon/db'
import {
  type HoragonProgram,
  LP_POSITION_DISCRIMINATOR,
  LP_POSITION_LEN,
  lpInstructionName,
  lpPositionAddress,
  PM_AMM_PROGRAM_ID,
  type PoolState,
} from '@horagon/sdk'
import { withDeposit } from '@horagon/sdk/math'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'
import {
  type AccountInfo,
  type Connection,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SystemProgram,
} from '@solana/web3.js'
import pino from 'pino'
import { ataOf } from '../src/clutch/chain'
import { DEFAULT_CLUTCH_SETTINGS } from '../src/clutch/config'
import type { PushJob } from '../src/clutch/push'
import type { ClutchDeps } from '../src/clutch/reserve'
import { PreconditionFailed, type SendResult, type SendSpec, type TxSender } from '../src/executor'
import { topUpTarget } from '../src/treasury'
import { marketBytes, poolAt } from './agent-fixtures'
import { END, gameMarketBytes, program as gmProgram, STATUS } from './chain-fixtures'

export const program: HoragonProgram = gmProgram
export const MUSDC = 1_000_000n
/** The reserve's shares once its deposit lands. */
export const RESERVE_SHARES = 7_000_000_000n

const TOTAL_LP_OFFSET = 296

function lpBytes(owner: PublicKey, market: PublicKey, shares: bigint): Buffer {
  const data = Buffer.alloc(LP_POSITION_LEN)
  data.set(LP_POSITION_DISCRIMINATOR, 0)
  data.set(owner.toBytes(), 8)
  data.set(market.toBytes(), 40)
  data.writeBigUInt64LE(shares & (2n ** 64n - 1n), 72)
  data.writeBigUInt64LE(shares >> 64n, 80)
  return data
}

function tokenBytes(mint: PublicKey, owner: PublicKey, amount: bigint): Buffer {
  const data = Buffer.alloc(165)
  data.set(mint.toBytes(), 0)
  data.set(owner.toBytes(), 32)
  data.writeBigUInt64LE(amount, 64)
  data[108] = 1
  return data
}

const info = (data: Buffer, owner: PublicKey, lamports = 1): AccountInfo<Buffer> => ({
  data,
  owner,
  lamports,
  executable: false,
  rentEpoch: 0,
})

export interface SentTx {
  spec: SendSpec
  signature: string
}

export class ClutchChain {
  readonly accounts = new Map<string, AccountInfo<Buffer>>()
  readonly sent: SentTx[] = []
  readonly statuses = new Map<string, { err: unknown; confirmationStatus: string; slot: number }>()
  readonly txMeta = new Map<string, { pre: bigint; post: bigint }>()
  readonly attestor = Keypair.generate()
  slot = 100
  height = 1_000
  clock: number
  pool: PoolState
  totalLp = 10n ** 21n
  /** Throws for every read when set. */
  readsDown = false
  /** The sender throws what this returns for a spec (before applying it). */
  fail: ((spec: SendSpec) => Error | undefined) | undefined
  /** Makes the sender answer `alreadyDone` with no signature, after applying. */
  alreadyDone = false

  constructor(
    readonly marketId: bigint,
    clock = END - 1_800,
    price = 0.45,
  ) {
    this.clock = clock
    this.pool = poolAt(price, { now: clock, remaining: END - clock, seed: 300 })
    this.setGm(STATUS.open)
    this.setPool(this.pool)
    this.setAuthority(10n ** 21n)
    this.setUsdc(this.attestor.publicKey, 5_000n * MUSDC)
    this.setUsdcAt(program.treasury, program.authority, 2_000n * MUSDC)
    this.accounts.set(
      this.attestor.publicKey.toBase58(),
      info(Buffer.alloc(0), SystemProgram.programId, 2_000_000_000),
    )
  }

  get a() {
    return program.addresses(this.marketId)
  }

  get reserveLp(): PublicKey {
    return lpPositionAddress(this.a.market, this.attestor.publicKey)
  }

  setGm(status: number): void {
    this.accounts.set(
      this.a.gameMarket.toBase58(),
      info(gameMarketBytes(this.marketId, status), program.programId),
    )
  }

  setPool(pool: PoolState, opts: { resolved?: boolean } = {}): void {
    this.pool = pool
    const data = marketBytes({
      marketId: this.marketId,
      authority: program.authority,
      pool,
      ...(opts.resolved ? { resolved: true, winningSide: 1 } : {}),
    })
    data.writeBigUInt64LE(this.totalLp & (2n ** 64n - 1n), TOTAL_LP_OFFSET)
    data.writeBigUInt64LE(this.totalLp >> 64n, TOTAL_LP_OFFSET + 8)
    this.accounts.set(this.a.market.toBase58(), info(data, PM_AMM_PROGRAM_ID))
  }

  setAuthority(shares: bigint | null): void {
    const key = this.a.lpPosition.toBase58()
    if (shares === null) this.accounts.delete(key)
    else
      this.accounts.set(
        key,
        info(lpBytes(program.authority, this.a.market, shares), PM_AMM_PROGRAM_ID),
      )
  }

  setReserve(shares: bigint | null): void {
    const key = this.reserveLp.toBase58()
    if (shares === null) this.accounts.delete(key)
    else
      this.accounts.set(
        key,
        info(lpBytes(this.attestor.publicKey, this.a.market, shares), PM_AMM_PROGRAM_ID),
      )
  }

  setUsdc(owner: PublicKey, amount: bigint): void {
    this.setUsdcAt(ataOf(program.collateralMint, owner), owner, amount)
  }

  /** Any token account of `owner` for `mint`, at its ATA. */
  setToken(mint: PublicKey, owner: PublicKey, amount: bigint): void {
    this.accounts.set(
      ataOf(mint, owner).toBase58(),
      info(tokenBytes(mint, owner, amount), TOKEN_PROGRAM_ID),
    )
  }

  setUsdcAt(ata: PublicKey, owner: PublicKey, amount: bigint): void {
    this.accounts.set(
      ata.toBase58(),
      info(tokenBytes(program.collateralMint, owner, amount), TOKEN_PROGRAM_ID),
    )
  }

  get labels(): string[] {
    return this.sent.map((s) => s.spec.label)
  }

  private read(k: PublicKey): AccountInfo<Buffer> | null {
    if (k.equals(SYSVAR_CLOCK_PUBKEY)) {
      const data = Buffer.alloc(40)
      data.writeBigUInt64LE(BigInt(this.slot), 0)
      data.writeBigInt64LE(BigInt(this.clock), 32)
      return info(data, SystemProgram.programId)
    }
    return this.accounts.get(k.toBase58()) ?? null
  }

  private guard(): void {
    if (this.readsDown) throw new Error('fetch failed')
  }

  readonly connection = {
    getAccountInfo: async (k: PublicKey) => {
      this.guard()
      return this.read(k)
    },
    getAccountInfoAndContext: async (k: PublicKey) => {
      this.guard()
      return { context: { slot: this.slot }, value: this.read(k) }
    },
    getMultipleAccountsInfo: async (ks: PublicKey[]) => {
      this.guard()
      return ks.map((k) => this.read(k))
    },
    getMultipleAccountsInfoAndContext: async (ks: PublicKey[]) => {
      this.guard()
      return { context: { slot: this.slot }, value: ks.map((k) => this.read(k)) }
    },
    getBlockHeight: async () => this.height,
    getProgramAccounts: async (
      programId: PublicKey,
      cfg: { filters: Array<{ dataSize?: number; memcmp?: { offset: number; bytes: string } }> },
    ) => {
      this.guard()
      const out: Array<{ pubkey: PublicKey; account: AccountInfo<Buffer> }> = []
      for (const [key, account] of this.accounts) {
        if (!account.owner.equals(programId)) continue
        const ok = cfg.filters.every((f) => {
          if (f.dataSize !== undefined) return account.data.length === f.dataSize
          if (!f.memcmp) return true
          const want = new PublicKey(f.memcmp.bytes).toBuffer()
          return account.data.subarray(f.memcmp.offset, f.memcmp.offset + want.length).equals(want)
        })
        if (ok) out.push({ pubkey: new PublicKey(key), account })
      }
      return out
    },
    getSignatureStatuses: async (sigs: string[]) => ({
      context: { slot: this.slot },
      value: sigs.map((s) => this.statuses.get(s) ?? null),
    }),
    getSignaturesForAddress: async () => [],
    getTransaction: async (sig: string) => {
      const m = this.txMeta.get(sig)
      if (!m) return null
      const owner = this.attestor.publicKey.toBase58()
      const mint = program.collateralMint.toBase58()
      const bal = (amount: bigint) => [
        { owner, mint, uiTokenAmount: { amount: amount.toString() } },
      ]
      return { meta: { err: null, preTokenBalances: bal(m.pre), postTokenBalances: bal(m.post) } }
    },
  } as unknown as Connection

  readonly sender = {
    connection: this.connection,
    send: async (spec: SendSpec): Promise<SendResult> => {
      if (spec.precheck) {
        const ok = await spec.precheck()
        if (ok !== true) throw new PreconditionFailed(spec.label, ok, 0)
      }
      const signature = `sig${this.sent.length + 1}`
      await spec.onAttempt?.(signature, this.height + 150)
      this.sent.push({ spec, signature })
      const failure = this.fail?.(spec)
      if (failure) throw failure
      this.apply(spec, signature)
      this.slot += 1
      this.statuses.set(signature, { err: null, confirmationStatus: 'confirmed', slot: this.slot })
      if (this.alreadyDone) return { signature: null, attempts: 2, alreadyDone: true }
      return { signature, attempts: 1, alreadyDone: false, slot: this.slot }
    },
  } as unknown as TxSender

  private apply(spec: SendSpec, sig: string): void {
    const label = spec.label
    const withdraws = spec.instructions.some((ix) => lpInstructionName(ix) === 'withdraw_liquidity')
    if (label.startsWith('clutch-deposit')) {
      const amount = 1_000n * MUSDC
      const after = withDeposit(this.pool, amount, this.clock)
      this.totalLp += RESERVE_SHARES
      if (after) this.setPool(after)
      this.setReserve(RESERVE_SHARES)
      this.txMeta.set(sig, { pre: 5_000n * MUSDC, post: 3_999n * MUSDC })
    }
    if (withdraws) this.setReserve(null)
    if (label.startsWith('halt')) {
      this.setGm(STATUS.halted)
      this.setAuthority(null)
    }
  }
}

export interface Pushed {
  jobs: PushJob[]
}

export function clutchDeps(
  chain: ClutchChain,
  db: Db,
  over: Partial<ClutchDeps> = {},
): ClutchDeps & {
  pushed: PushJob[]
  paged: Array<[string, string]>
} {
  const pushed: PushJob[] = []
  const paged: Array<[string, string]> = []
  return {
    db,
    sender: chain.sender,
    program,
    attestor: chain.attestor,
    alerts: { send: async (k: string, t: string) => void paged.push([k, t]) },
    log: pino({ level: 'silent' }),
    now: () => chain.clock,
    priority: { normal: 10_000, halt: 200_000 },
    settings: { ...DEFAULT_CLUTCH_SETTINGS },
    push: { enqueue: (j: PushJob) => void pushed.push(j) },
    upcomingSeeds: async () => [],
    topUpTarget,
    minLamports: 200_000_000n,
    pushed,
    paged,
    ...over,
  }
}
