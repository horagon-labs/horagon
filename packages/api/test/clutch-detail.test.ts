// The Clutch Window in the game detail (docs/clutch-window.md 8.1, 9.1) and the trading guards
// it adds (9.2): a pool whose Authority LpPosition is gone is neither quoted nor co-signed.
import { Buffer } from 'node:buffer'
import { type NewClutch, reserveClutch, updateMarket } from '@horagon/db'
import { type ClutchEvent, GameDetailSchema, lpPositionAddress } from '@horagon/sdk'
import { VersionedTransaction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { clutchRule, toClutch } from '../src/views'
import { GAME_ID, makeEnv, program, type TestEnv } from './helpers'

let env: TestEnv
let app: ReturnType<typeof createApp>

beforeEach(async () => {
  env = await makeEnv()
  app = createApp(env.deps)
})
afterEach(async () => {
  await env.h.close()
})

const SIG = (c: string) => c.repeat(88)
const LP = 'H6kzbQ1yT3BvUXkNuD9ue5NoqR3Mp7f8b2fh4XGW5jgx'
const at = (secs: number) => new Date(secs * 1000)
const T0 = 1_796_000_000

function row(over: Partial<NewClutch> = {}): NewClutch {
  return {
    market: env.market.pubkey.toBase58(),
    gameId: GAME_ID,
    state: 'active',
    lpWallet: LP,
    detectedAt: at(T0),
    period: 4,
    clockSecs: 192,
    homeScore: 99,
    awayScore: 101,
    amount: 1_000_000_000n,
    ...over,
  }
}

async function detail() {
  const res = await app.request(`/api/v1/games/${GAME_ID}`)
  expect(res.status).toBe(200)
  return GameDetailSchema.parse(await res.json())
}

const active: Partial<NewClutch> = {
  depositSig: SIG('2'),
  depositedAt: at(T0 + 5),
  depositSlot: 100n,
  spentUsdc: 1_001_000_000n,
  shares: '123456789',
  impactBeforeBps: 120,
  impactAfterBps: 40,
  depthClean: true,
  depthAt: at(T0 + 6),
}

describe('GET /games/{id}: clutch', () => {
  it('is null with no row, and null for a pending row', async () => {
    expect((await detail()).clutch).toBeNull()
    await reserveClutch(env.h.db, row({ state: 'pending' }))
    const d = await detail()
    expect(d.clutch).toBeNull()
    expect(d.rules.join(' ')).not.toContain('Team liquidity')
  })

  it('maps an active reserve, with the measured depth', async () => {
    await reserveClutch(env.h.db, row(active))
    expect((await detail()).clutch).toEqual({
      state: 'active',
      skipReason: null,
      detectedAt: T0,
      period: 4,
      clockSecs: 192,
      homeScore: 99,
      awayScore: 101,
      amountUsdc: '1000',
      spentUsdc: '1001',
      lpWallet: LP,
      depositSig: SIG('2'),
      depositedAt: T0 + 5,
      depth: {
        probeUsdc: '10',
        impactBeforeBps: 120,
        impactAfterBps: 40,
        clean: true,
        measuredAt: T0 + 6,
      },
      withdrawSig: null,
      withdrawnAt: null,
      withdrawPath: null,
      withdrawLagSecs: null,
      withdrawRefused: false,
      collectSig: null,
      collectedUsdc: null,
    } satisfies ClutchEvent)
  })

  it('uses the simulated after figure when the reads were not clean', async () => {
    await reserveClutch(
      env.h.db,
      row({ ...active, depthClean: false, impactAfterBps: 90, impactAfterSimBps: 41 }),
    )
    expect((await detail()).clutch?.depth).toMatchObject({ clean: false, impactAfterBps: 41 })
  })

  it('maps a withdrawn reserve with its path, and the lag from the halt', async () => {
    const haltSig = SIG('3')
    await updateMarket(env.h.db, env.market.pubkey.toBase58(), { status: 'halted', haltSig })
    env.chain.statuses.set(haltSig, {
      slot: 500,
      confirmations: null,
      err: null,
      confirmationStatus: 'finalized',
    })
    env.chain.blockTimes.set(500, T0 + 400)
    await reserveClutch(
      env.h.db,
      row({
        ...active,
        state: 'withdrawn',
        withdrawSig: SIG('4'),
        withdrawnAt: at(T0 + 403),
        withdrawPath: 'watcher',
      }),
    )
    expect((await detail()).clutch).toMatchObject({
      state: 'withdrawn',
      withdrawSig: SIG('4'),
      withdrawnAt: T0 + 403,
      withdrawPath: 'watcher',
      withdrawLagSecs: 3,
    })
  })

  it('maps collected, refused, skipped and failed rows', async () => {
    await reserveClutch(
      env.h.db,
      row({
        ...active,
        state: 'collected',
        withdrawRefused: true,
        collectSig: SIG('5'),
        collectedUsdc: 998_500_000n,
        settledAt: at(T0 + 9_000),
      }),
    )
    expect((await detail()).clutch).toMatchObject({
      state: 'collected',
      withdrawRefused: true,
      withdrawLagSecs: null,
      collectSig: SIG('5'),
      collectedUsdc: '998.5',
    })
  })

  it.each([
    ['skipped', { state: 'skipped', skipReason: 'balance' }],
    ['failed', { state: 'failed', error: 'guard 6004' }],
  ] as const)('maps a %s row, with no rule line', async (state, over) => {
    await reserveClutch(env.h.db, row(over))
    const d = await detail()
    expect(d.clutch).toMatchObject({ state, depositSig: null, depth: null })
    expect(d.rules).not.toContain(clutchRule())
  })

  it('shows the rule line for a live or past reserve, before the postponement rule', async () => {
    const before = await detail()
    await reserveClutch(env.h.db, row(active))
    const after = await detail()
    expect(after.rules).toHaveLength(before.rules.length + 1)
    const i = after.rules.indexOf(clutchRule())
    expect(i).toBeGreaterThan(0)
    expect(after.rules[i + 1]).toMatch(/^Postponed games/)
    expect(clutchRule()).toBe(
      'Team liquidity: when a game is within 6 points with 5 minutes or less left in Q4 or overtime, the team may add liquidity once, to keep the pool deep. It is withdrawn when the market halts, or at the final horn, and it is never counted as a fan.',
    )
  })

  it('leaves the activity tallies unchanged', async () => {
    const before = await detail()
    await reserveClutch(env.h.db, row(active))
    expect((await detail()).activity).toEqual(before.activity)
  })
})

describe('toClutch', () => {
  const base = {
    market: 'M',
    gameId: GAME_ID,
    state: 'active' as const,
    skipReason: null,
    lpWallet: LP,
    detectedAt: at(T0),
    period: 5,
    clockSecs: 100,
    homeScore: 1,
    awayScore: 2,
    amount: 1n,
    shares: null,
    sentAt: null,
    attemptSigs: [],
    lastValidHeight: null,
    depositSig: null,
    depositSlot: null,
    lpSeenSlot: null,
    depositedAt: null,
    spentUsdc: null,
    priceAtDeposit: null,
    lEffBefore: null,
    lEffAfter: null,
    impactBeforeBps: 10,
    impactAfterBps: null,
    impactAfterSimBps: null,
    depthClean: null,
    depthAt: at(T0),
    withdrawSig: null,
    withdrawPath: null,
    withdrawnAt: at(T0 + 10),
    withdrawRefused: false,
    redeemSig: null,
    collectSig: null,
    collectedUsdc: null,
    collectedAt: null,
    settledAt: null,
    pushTargets: null,
    pushSent: null,
    pushGone: null,
    error: null,
    updatedAt: at(T0),
  }

  it('has no depth without an after figure, and no lag when the withdraw came first', () => {
    const c = toClutch(base, T0 + 20)
    expect(c?.depth).toBeNull()
    expect(c?.withdrawLagSecs).toBeNull()
    expect(toClutch({ ...base, impactAfterBps: 5 }, null)?.depth?.clean).toBe(true)
    expect(toClutch({ ...base, impactAfterBps: 5, depthClean: false }, null)?.depth).toBeNull()
    expect(toClutch(null, null)).toBeNull()
  })
})

describe('trading guards (9.2)', () => {
  const lp = () => lpPositionAddress(env.market.pubkey, program.authority).toBase58()
  const post = (path: string, body: unknown) =>
    app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify(body),
    })
  const trade = () =>
    post('/tx/trade', {
      market: env.market.pubkey.toBase58(),
      side: 'home',
      action: 'buy',
      amount: '20',
      wallet: env.user.publicKey.toBase58(),
    })

  it('a pool whose Authority LpPosition is absent is not quoted', async () => {
    env.chain.accounts.delete(lp())
    const res = await app.request(
      `/api/v1/quote?market=${env.market.pubkey.toBase58()}&side=home&action=buy&amount=10`,
    )
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'MARKET_HALTED' })
    expect(((await (await trade()).json()) as { code: string }).code).toBe('MARKET_HALTED')
  })

  it('the sponsor does not co-sign a swap once the Authority LpPosition is gone', async () => {
    const built = (await (await trade()).json()) as { tx: string }
    env.chain.accounts.delete(lp())
    const tx = VersionedTransaction.deserialize(Buffer.from(built.tx, 'base64'))
    tx.sign([env.user])
    const res = await post('/tx/submit', { tx: Buffer.from(tx.serialize()).toString('base64') })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({
      code: 'MARKET_HALTED',
      reason: 'SPONSOR_MARKET_CLOSED',
    })
    expect(env.chain.sent).toHaveLength(0)
    expect(env.chain.simulated).toBe(0)
  })

  it('the sponsor still co-signs a swap while the Authority LpPosition is there', async () => {
    const built = (await (await trade()).json()) as { tx: string }
    const tx = VersionedTransaction.deserialize(Buffer.from(built.tx, 'base64'))
    tx.sign([env.user])
    const res = await post('/tx/submit', { tx: Buffer.from(tx.serialize()).toString('base64') })
    expect(res.status).toBe(200)
    expect(env.chain.sent).toHaveLength(1)
  })
})
