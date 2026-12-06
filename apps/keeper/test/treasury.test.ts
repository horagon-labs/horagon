import { type DbHandle, schema, setFeatured, upsertMarket, upsertScheduledGames } from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import type { HoragonProgram } from '@horagon/sdk'
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import { Keypair, type TransactionInstruction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Alerter } from '../src/alerts'
import type { SendSpec } from '../src/executor'
import { DEFAULT_SEEDS } from '../src/planner'
import {
  authorityReserve,
  isMissingAccount,
  KEEPER_FAUCET_UNDER,
  KEEPER_MIN_LAMPORTS,
  LAMPORTS_PER_MARKET,
  SPONSOR_MIN_LAMPORTS,
  type TreasuryDeps,
  topUpNeed,
  topUpTarget,
  transferAmount,
  treasuryTick,
  upcomingSeeds,
} from '../src/treasury'

const NOW = Date.parse('2026-11-24T15:00:00Z') / 1000
const MUSDC = 1_000_000n
const attestor = Keypair.generate()
const mint = Keypair.generate().publicKey
const authority = Keypair.generate().publicKey
const treasury = getAssociatedTokenAddressSync(mint, authority, true)
const keeperAta = getAssociatedTokenAddressSync(mint, attestor.publicKey)

type Balance = bigint | Error

class Fixture {
  tokens = new Map<string, Balance>([
    [treasury.toBase58(), 0n],
    [keeperAta.toBase58(), 0n],
  ])
  sol = new Map<string, number>([
    [authority.toBase58(), 1_000e9],
    [attestor.publicKey.toBase58(), 1e9],
  ])
  sends: SendSpec[] = []
  sendError: Error | undefined
  alerts: Array<[string, string]> = []
  logs: Array<[string, string, unknown]> = []
  faucetCalls: string[] = []
  faucetError: Error | undefined

  connection = {
    getTokenAccountBalance: async (ata: { toBase58(): string }) => {
      const b = this.tokens.get(ata.toBase58())
      if (b instanceof Error) throw b
      if (b === undefined) throw new Error('Invalid param: could not find account')
      return { value: { amount: b.toString() } }
    },
    getBalance: async (key: { toBase58(): string }) => {
      const s = this.sol.get(key.toBase58())
      if (s === undefined) throw new Error('rpc down')
      return s
    },
  }

  alerter: Alerter = {
    send: async (k, text) => {
      this.alerts.push([k, text])
    },
  }

  deps(db: TreasuryDeps['db']): TreasuryDeps {
    const log = (level: string) => (obj: unknown, msg: string) => {
      this.logs.push([level, msg, obj])
    }
    return {
      db,
      sender: {
        connection: this.connection,
        send: async (spec: SendSpec) => {
          this.sends.push(spec)
          if (this.sendError) throw this.sendError
          return { signature: 'sig-topup', attempts: 1, alreadyDone: false }
        },
      } as unknown as TreasuryDeps['sender'],
      program: { collateralMint: mint, treasury, authority } as unknown as HoragonProgram,
      attestor,
      alerts: this.alerter,
      log: { info: log('info'), warn: log('warn') } as unknown as TreasuryDeps['log'],
      seeds: DEFAULT_SEEDS,
      now: () => NOW,
      faucet: async (wallet) => {
        this.faucetCalls.push(wallet)
        if (this.faucetError) throw this.faucetError
      },
      priorityMicroLamports: 1000,
    }
  }
}

function game(id: string, tipoff: string, gameDate: string) {
  return {
    id: `nba-${id}`,
    league: 'NBA',
    externalId: id,
    gameDate,
    home: 'CLE',
    away: 'MEM',
    scheduledTipoff: new Date(tipoff),
    status: 'scheduled',
    p0: 0.6,
  }
}

describe('treasury', () => {
  let h: DbHandle
  let f: Fixture
  beforeEach(async () => {
    h = await createTestDb()
    f = new Fixture()
  })
  afterEach(async () => {
    await h.close()
  })

  const night = [
    game('1', '2026-11-25T00:00:00Z', '2026-11-24'),
    game('2', '2026-11-25T00:30:00Z', '2026-11-24'),
    game('3', '2026-11-25T01:00:00Z', '2026-11-24'),
  ]

  it('counts only scheduled games in the next 36 h without a market, by seed class', async () => {
    await upsertScheduledGames(h.db, [
      ...night,
      { ...game('4', '2026-11-25T02:00:00Z', '2026-11-24'), status: 'live' },
      game('5', '2026-11-27T00:00:00Z', '2026-11-26'),
      game('6', '2026-11-24T14:00:00Z', '2026-11-24'),
    ])
    await setFeatured(h.db, '2026-11-24', ['nba-1'])
    await upsertMarket(h.db, {
      pubkey: 'm2',
      gameId: 'nba-2',
      kind: 0,
      marketId: '2',
      gameMarketPda: 'gm',
      yesMint: 'y',
      noMint: 'n',
      initialPriceBps: 5000,
      endTs: new Date('2026-11-25T03:00:00Z'),
      seedAmount: 300_000_000n,
      status: 'open',
    })
    expect(await upcomingSeeds(f.deps(h.db))).toEqual([
      DEFAULT_SEEDS.featured, // nba-1, featured
      DEFAULT_SEEDS.regular, // nba-3; nba-2 has a market, nba-4 is live, 5 and 6 are outside
    ])
  })

  it('leaves the shared faucet alone while the keeper holds KEEPER_FAUCET_UNDER or more', async () => {
    f.tokens.set(keeperAta.toBase58(), KEEPER_FAUCET_UNDER)
    await treasuryTick(f.deps(h.db))
    expect(f.faucetCalls).toEqual([])
    expect(f.logs.some(([l, m]) => l === 'info' && m === 'faucet not needed')).toBe(true)
    f.tokens.set(keeperAta.toBase58(), KEEPER_FAUCET_UNDER - 1n)
    await treasuryTick(f.deps(h.db))
    expect(f.faucetCalls).toEqual([attestor.publicKey.toBase58()])
  })

  it('tops up what is missing with an ATA create and a 6-decimal transferChecked', async () => {
    await upsertScheduledGames(h.db, night)
    await setFeatured(h.db, '2026-11-24', ['nba-1'])
    f.tokens.set(treasury.toBase58(), 500n * MUSDC)
    f.tokens.set(keeperAta.toBase58(), 10_000n * MUSDC)
    // 1000 + 300 + 300 = 1600, +20% = 1920 mUSDC; 500 already there.
    const r = await treasuryTick(f.deps(h.db))
    expect(r).toEqual({ moved: 1420n * MUSDC, target: 1920n * MUSDC })
    expect(f.faucetCalls).toEqual([attestor.publicKey.toBase58()])
    expect(f.sends).toHaveLength(1)
    const [create, transfer] = f.sends[0]?.instructions ?? []
    expect(create?.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true)
    expect(create?.keys.map((k) => k.pubkey.toBase58()).slice(0, 4)).toEqual([
      attestor.publicKey.toBase58(),
      treasury.toBase58(),
      authority.toBase58(),
      mint.toBase58(),
    ])
    const t = decodeTransferCheckedInstruction(transfer as TransactionInstruction, TOKEN_PROGRAM_ID)
    expect(t.keys.source.pubkey.equals(keeperAta)).toBe(true)
    expect(t.keys.mint.pubkey.equals(mint)).toBe(true)
    expect(t.keys.destination.pubkey.equals(treasury)).toBe(true)
    expect(t.keys.owner.pubkey.equals(attestor.publicKey)).toBe(true)
    expect(t.data.amount).toBe(1420n * MUSDC)
    expect(t.data.decimals).toBe(6)
    expect(f.alerts).toEqual([])
    const ops = await h.db.select().from(schema.opsEvents)
    expect(ops).toMatchObject([
      { actor: 'keeper', action: 'top-up', sig: 'sig-topup', detail: { amount: '1420000000' } },
    ])
  })

  it('caps the transfer at what the keeper holds and alerts treasury-low', async () => {
    await upsertScheduledGames(h.db, night)
    f.tokens.set(treasury.toBase58(), 0n)
    f.tokens.set(keeperAta.toBase58(), 700n * MUSDC)
    const r = await treasuryTick(f.deps(h.db))
    expect(r.moved).toBe(700n * MUSDC)
    expect(f.alerts.map(([k]) => k)).toEqual(['treasury-low'])
    expect(f.alerts[0]?.[1]).toContain('700 mUSDC')
  })

  it('treats a missing token account as empty and sends nothing when nothing is needed', async () => {
    f.tokens.delete(treasury.toBase58())
    const none = await treasuryTick(f.deps(h.db))
    expect(none).toEqual({ moved: 0n, target: 0n })
    expect(f.sends).toHaveLength(0)

    await upsertScheduledGames(h.db, night.slice(0, 1))
    f.tokens.set(keeperAta.toBase58(), 5_000n * MUSDC)
    const r = await treasuryTick(f.deps(h.db))
    expect(r.moved).toBe(r.target)
    expect(r.target).toBe(360n * MUSDC)
  })

  it("treats Surfpool's 'Account <key> not found' as a missing token account", async () => {
    await upsertScheduledGames(h.db, night.slice(0, 1))
    f.tokens.set(
      treasury.toBase58(),
      new Error(
        'failed to get token account balance: Account 2uj7R2JFiyupN6pXwq6n8Vgk5Tgt29D8vQcSmxSn4Sd5 not found',
      ),
    )
    f.tokens.set(keeperAta.toBase58(), 5_000n * MUSDC)
    const r = await treasuryTick(f.deps(h.db))
    expect(r.moved).toBe(r.target)
    expect(r.target).toBe(360n * MUSDC)
    expect(f.sends).toHaveLength(1)
  })

  it('skips the top-up and pages nobody when a balance cannot be read', async () => {
    await upsertScheduledGames(h.db, night)
    f.tokens.set(treasury.toBase58(), new Error('429 Too Many Requests'))
    f.tokens.set(keeperAta.toBase58(), 10_000n * MUSDC)
    const r = await treasuryTick(f.deps(h.db))
    expect(r).toEqual({ moved: 0n, target: 1080n * MUSDC })
    expect(f.sends).toHaveLength(0)
    expect(f.alerts).toEqual([])
    expect(
      f.logs.some(([l, m]) => l === 'warn' && m === 'treasury top-up skipped: balance unread'),
    ).toBe(true)

    f.tokens.set(treasury.toBase58(), 0n)
    f.tokens.set(keeperAta.toBase58(), new Error('timeout'))
    expect((await treasuryTick(f.deps(h.db))).moved).toBe(0n)
    expect(f.sends).toHaveLength(0)
    expect(f.alerts).toEqual([])
  })

  it('logs a failed send, still raises the SOL alert that explains it, and reports nothing moved', async () => {
    await upsertScheduledGames(h.db, night)
    f.tokens.set(keeperAta.toBase58(), 10_000n * MUSDC)
    f.sol.set(attestor.publicKey.toBase58(), 1_000)
    f.sendError = new Error('insufficient lamports for fee')
    const r = await treasuryTick(f.deps(h.db))
    expect(r.moved).toBe(0n)
    expect(f.alerts.map(([k]) => k)).toEqual(['sol-keeper', 'treasury-low'])
    expect(f.logs).toContainEqual([
      'warn',
      'treasury top-up failed',
      { error: 'insufficient lamports for fee' },
    ])
    expect(await h.db.select().from(schema.opsEvents)).toHaveLength(0)
  })

  it('reports the real amount moved when only the ops log write fails', async () => {
    await upsertScheduledGames(h.db, night)
    f.tokens.set(keeperAta.toBase58(), 10_000n * MUSDC)
    const failing = new Proxy(h.db, {
      get: (target, prop, receiver) =>
        prop === 'insert'
          ? () => {
              throw new Error('db down https://rpc.example.com/v2/SECRETKEY?k=SECRETKEY')
            }
          : Reflect.get(target, prop, receiver),
    })
    const r = await treasuryTick(f.deps(failing))
    expect(r.moved).toBe(r.target)
    expect(f.sends).toHaveLength(1)
    expect(f.alerts.map(([k]) => k)).not.toContain('treasury-low')
    expect(f.logs.some(([, m]) => m === 'treasury top-up failed')).toBe(false)
    const warn = f.logs.find(([l, m]) => l === 'warn' && m === 'treasury top-up not logged')
    expect(warn).toBeDefined()
    expect(JSON.stringify(warn)).not.toContain('SECRETKEY')
  })

  it('lets the sender ask whether the transfer already landed', async () => {
    await upsertScheduledGames(h.db, night)
    f.tokens.set(treasury.toBase58(), 100n * MUSDC)
    f.tokens.set(keeperAta.toBase58(), 10_000n * MUSDC)
    const r = await treasuryTick(f.deps(h.db))
    const isDone = f.sends[0]?.isDone
    expect(isDone).toBeDefined()
    expect(await isDone?.()).toBe(false)
    f.tokens.set(treasury.toBase58(), 100n * MUSDC + r.moved)
    expect(await isDone?.()).toBe(true)
    f.tokens.set(treasury.toBase58(), new Error('rpc 503'))
    expect(await isDone?.()).toBe(false)
  })

  it('alerts on low SOL, counting only the next Eastern game date as one night', async () => {
    // Five games on 24 Nov (ET) and one on 25 Nov (ET).
    const ids = ['1', '2', '3', '4', '5']
    await upsertScheduledGames(h.db, [
      ...ids.map((i) => game(i, '2026-11-25T00:00:00Z', '2026-11-24')),
      game('9', '2026-11-25T23:00:00Z', '2026-11-25'),
    ])
    // Two nights of five markets need 360M lamports; the whole 36 h window (six) would need 432M.
    f.sol.set(authority.toBase58(), 400_000_000)
    await treasuryTick(f.deps(h.db))
    expect(f.alerts.filter(([k]) => k === 'sol-authority')).toHaveLength(0)

    f.sol.set(authority.toBase58(), Number(2n * 5n * LAMPORTS_PER_MARKET) - 1)
    await treasuryTick(f.deps(h.db))
    expect(f.alerts.filter(([k]) => k === 'sol-authority')).toHaveLength(1)
  })

  it('still alerts a low keeper wallet when the Authority read fails, and the other way round', async () => {
    f.sol.set(attestor.publicKey.toBase58(), Number(KEEPER_MIN_LAMPORTS) - 1)
    f.sol.delete(authority.toBase58())
    await treasuryTick(f.deps(h.db))
    expect(f.alerts.map(([k]) => k)).toEqual(['sol-keeper'])
    expect(f.logs.some(([l, m]) => l === 'warn' && m.includes('SOL balance check'))).toBe(true)

    f.alerts.length = 0
    f.sol.set(authority.toBase58(), Number(2n * 4n * LAMPORTS_PER_MARKET) - 1)
    f.sol.delete(attestor.publicKey.toBase58())
    await treasuryTick(f.deps(h.db))
    expect(f.alerts.map(([k]) => k)).toEqual(['sol-authority'])
  })

  it('alerts a low sponsor (public key only), and reads nothing for it without one', async () => {
    const sponsor = Keypair.generate().publicKey
    f.sol.set(sponsor.toBase58(), Number(SPONSOR_MIN_LAMPORTS) - 1)
    await treasuryTick(f.deps(h.db))
    expect(f.alerts).toEqual([])

    await treasuryTick({ ...f.deps(h.db), sponsor })
    expect(f.alerts.map(([k]) => k)).toEqual(['sol-sponsor'])
    expect(f.alerts[0]?.[1]).toContain(sponsor.toBase58())

    f.alerts.length = 0
    f.sol.set(sponsor.toBase58(), Number(SPONSOR_MIN_LAMPORTS))
    await treasuryTick({ ...f.deps(h.db), sponsor })
    expect(f.alerts).toEqual([])

    // An unreadable sponsor balance skips only its own alert.
    f.sol.delete(sponsor.toBase58())
    f.sol.set(attestor.publicKey.toBase58(), Number(KEEPER_MIN_LAMPORTS) - 1)
    await treasuryTick({ ...f.deps(h.db), sponsor })
    expect(f.alerts.map(([k]) => k)).toEqual(['sol-keeper'])
    expect(f.logs).toContainEqual([
      'warn',
      'SOL balance check skipped: sponsor',
      { error: 'rpc down' },
    ])
  })

  it('assumes at least four markets a night, alerts a low keeper wallet and survives faucet and SOL read errors', async () => {
    f.faucetError = new Error('rate limited')
    f.sol.set(authority.toBase58(), Number(2n * 4n * LAMPORTS_PER_MARKET) - 1)
    f.sol.set(attestor.publicKey.toBase58(), Number(KEEPER_MIN_LAMPORTS) - 1)
    await treasuryTick(f.deps(h.db))
    expect(f.alerts.map(([k]) => k)).toEqual(['sol-authority', 'sol-keeper'])
    expect(f.logs.some(([l, m]) => l === 'info' && m === 'faucet skipped')).toBe(true)

    f.alerts.length = 0
    f.sol.set(attestor.publicKey.toBase58(), 1e9)
    f.sol.delete(authority.toBase58())
    await expect(treasuryTick(f.deps(h.db))).resolves.toEqual({ moved: 0n, target: 0n })
    expect(f.alerts).toEqual([])
    expect(f.logs.some(([l, m]) => l === 'warn' && m.includes('SOL balance check'))).toBe(true)
  })
})

describe('topUpNeed', () => {
  it('is the transfer arithmetic before the cap of what the keeper holds', () => {
    const target = topUpTarget([1_000n * MUSDC, 300n * MUSDC])
    expect(topUpNeed(0n, target)).toBe(target)
    expect(topUpNeed(target, target)).toBe(0n)
    expect(topUpNeed(target + 5n, target)).toBe(0n)
    for (const treasury of [0n, 100n * MUSDC, target - 1n, target, target + 1n]) {
      for (const keeper of [0n, 1n, 10_000n * MUSDC]) {
        const need = topUpNeed(treasury, target)
        const moved = transferAmount(treasury, keeper, target)
        expect(moved <= need && moved <= keeper).toBe(true)
        expect(moved === need || moved === keeper).toBe(true)
      }
    }
  })
})

describe('authorityReserve', () => {
  const at = (iso: string) => ({ scheduledTipoff: new Date(iso) })
  it("keeps 2 nights of markets: the next game date's games, 4 at least", () => {
    expect(authorityReserve([])).toBe(2n * 4n * LAMPORTS_PER_MARKET)
    // Five games on 2026-12-06 ET (the 00:30 UTC tip-off is still that evening), one the next day.
    const night = ['2026-12-07T00:00Z', '2026-12-07T00:30Z', '2026-12-07T01:00Z']
    const games = [...night, '2026-12-07T02:00Z', '2026-12-07T03:00Z', '2026-12-08T00:00Z']
    expect(authorityReserve(games.map(at))).toBe(2n * 5n * LAMPORTS_PER_MARKET)
    expect(authorityReserve(night.map(at))).toBe(2n * 4n * LAMPORTS_PER_MARKET)
  })
})

describe('isMissingAccount', () => {
  it.each([
    'failed to get token account balance: Account 2uj7R2JFiyupN6pXwq6n8Vgk5Tgt29D8vQcSmxSn4Sd5 not found',
    'failed to get token account balance: Invalid param: could not find account',
    'account does not exist',
  ])('matches %s', (m) => {
    expect(isMissingAccount(new Error(m))).toBe(true)
  })

  it.each([
    'Blockhash not found',
    'Method not found',
    'fetch failed',
    'Request failed with status code 404 Not Found',
  ])('does not match %s', (m) => {
    expect(isMissingAccount(new Error(m))).toBe(false)
  })
})
