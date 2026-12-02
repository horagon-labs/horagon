import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  appendClutchAttempt,
  claimPush,
  clutchForMarkets,
  countPushSubscriptions,
  type DbHandle,
  deletePushById,
  deletePushSubscription,
  getClutch,
  getPushSubscription,
  type NewClutch,
  PUSHED_MARKETS_KEPT,
  prunePushRateLimits,
  pushTargetsPage,
  rateLimitTake,
  reserveClutch,
  rotatePushSubscription,
  sweepPushSubscriptions,
  unsettledClutches,
  updateClutch,
  updatePushTeams,
  upsertMarket,
  upsertPushSubscription,
  upsertScheduledGames,
} from '../src'
import { rowsOf } from '../src/client'
import { createTestDb } from '../src/testing'

let h: DbHandle
beforeAll(async () => {
  h = await createTestDb()
  await upsertScheduledGames(h.db, [
    {
      id: 'nba-1',
      league: 'NBA',
      externalId: '1',
      gameDate: '2026-12-01',
      home: 'PHI',
      away: 'MEM',
      scheduledTipoff: new Date('2026-12-02T00:00:00Z'),
      status: 'live',
      p0: 0.5,
    },
  ])
  for (const pubkey of ['M1', 'M2', 'M3']) {
    await upsertMarket(h.db, {
      pubkey,
      gameId: 'nba-1',
      kind: 0,
      marketId: `${pubkey.slice(1)}00`,
      gameMarketPda: `GM${pubkey}`,
      yesMint: `Y${pubkey}`,
      noMint: `N${pubkey}`,
      initialPriceBps: 5000,
      endTs: new Date('2026-12-02T03:00:00Z'),
      seedAmount: 1_000_000_000n,
      status: 'open',
    })
  }
})
beforeEach(async () => {
  await h.db.execute(sql`truncate table clutch_deposits, push_subscriptions, rate_limits`)
})
afterAll(async () => {
  await h.close()
})

const row = (over: Partial<NewClutch> = {}): NewClutch => ({
  market: 'M1',
  gameId: 'nba-1',
  state: 'pending',
  lpWallet: 'H6kzAttestor',
  period: 4,
  clockSecs: 192,
  homeScore: 99,
  awayScore: 101,
  amount: 1_000_000_000n,
  ...over,
})

describe('migration 0006', () => {
  it('creates both tables and the GIN index on teams', async () => {
    const res = rowsOf<{ indexdef: string }>(
      await h.db.execute(
        sql`select indexdef from pg_indexes where indexname = 'push_subscriptions_teams_idx'`,
      ),
    )
    expect(res[0]?.indexdef).toMatch(/USING gin \(teams\)/)
    const parts = rowsOf<{ indexdef: string }>(
      await h.db.execute(
        sql`select indexdef from pg_indexes where indexname = 'clutch_deposits_unsettled_idx'`,
      ),
    )
    expect(parts[0]?.indexdef).toMatch(/WHERE \(settled_at IS NULL\)/)
  })
})

describe('clutch_deposits', () => {
  it('reserveClutch is true once per market, then false', async () => {
    expect(await reserveClutch(h.db, row())).toBe(true)
    expect(await reserveClutch(h.db, row({ clockSecs: 100 }))).toBe(false)
    expect((await getClutch(h.db, 'M1'))?.clockSecs).toBe(192)
    expect(await getClutch(h.db, 'M9')).toBeNull()
  })

  it.each<[string, Partial<NewClutch>]>([
    ['an unknown state', { state: 'gone' as never }],
    ['skipped without a reason', { state: 'skipped' }],
    ['a reason on a non-skipped row', { skipReason: 'balance' }],
    ['an unknown skip reason', { state: 'skipped', skipReason: 'late' as never }],
    ['a share count that is not digits', { shares: '12a' }],
    ['a share count over 39 digits', { shares: '1'.repeat(40) }],
    ['an unknown withdraw path', { withdrawPath: 'manual' as never }],
    ['withdrawn without withdrawn_at', { state: 'withdrawn' }],
    ['collected without withdrawn_at', { state: 'collected' }],
    ['settled_at on an active row', { state: 'active', settledAt: new Date() }],
    [
      'more than 8 attempt signatures',
      { attemptSigs: Array.from({ length: 9 }, (_, i) => `s${i}`) },
    ],
    ['a period before Q4', { period: 3 }],
    ['a negative clock', { clockSecs: -1 }],
  ])('refuses %s', async (_name, over) => {
    await expect(reserveClutch(h.db, row(over))).rejects.toThrow()
  })

  it('accepts a withdrawn row with withdrawn_at, or one the program refused', async () => {
    expect(await reserveClutch(h.db, row({ state: 'withdrawn', withdrawnAt: new Date() }))).toBe(
      true,
    )
    expect(
      await reserveClutch(h.db, row({ market: 'M2', state: 'withdrawn', withdrawRefused: true })),
    ).toBe(true)
    expect(
      await reserveClutch(
        h.db,
        row({ market: 'M3', state: 'skipped', skipReason: 'dry-run', settledAt: new Date() }),
      ),
    ).toBe(true)
  })

  it('unsettledClutches returns every state until settled_at is set', async () => {
    await reserveClutch(h.db, row({ market: 'M1', state: 'active' }))
    await reserveClutch(h.db, row({ market: 'M2', state: 'failed' }))
    await reserveClutch(h.db, row({ market: 'M3', state: 'skipped', skipReason: 'balance' }))
    expect((await unsettledClutches(h.db)).map((r) => r.market).sort()).toEqual(['M1', 'M2', 'M3'])
    expect(await updateClutch(h.db, 'M2', { settledAt: new Date() })).toBe(true)
    expect((await unsettledClutches(h.db)).map((r) => r.market).sort()).toEqual(['M1', 'M3'])
    expect(await updateClutch(h.db, 'M9', { error: 'x' })).toBe(false)
    expect((await clutchForMarkets(h.db, ['M2', 'M9'])).map((r) => r.state)).toEqual(['failed'])
    expect(await clutchForMarkets(h.db, [])).toEqual([])
  })

  it('updateClutch stamps updated_at and keeps u128 shares as text', async () => {
    await reserveClutch(h.db, row())
    await h.db.execute(sql`update clutch_deposits set updated_at = '2026-01-01T00:00:00Z'`)
    const shares = (2n ** 128n - 1n).toString()
    await updateClutch(h.db, 'M1', { state: 'active', shares, depositSlot: 77n })
    const r = await getClutch(h.db, 'M1')
    expect(r?.shares).toBe(shares)
    expect(r?.depositSlot).toBe(77n)
    expect(r?.updatedAt.getUTCFullYear()).toBeGreaterThan(2026 - 1)
    expect(r?.updatedAt.toISOString()).not.toBe('2026-01-01T00:00:00.000Z')
  })

  it('appendClutchAttempt appends only while pending and keeps the highest height', async () => {
    await reserveClutch(h.db, row())
    expect(await appendClutchAttempt(h.db, 'M1', 'sigA', 500n)).toBe(true)
    expect(await appendClutchAttempt(h.db, 'M1', 'sigB', 450n)).toBe(true)
    let r = await getClutch(h.db, 'M1')
    expect(r?.attemptSigs).toEqual(['sigA', 'sigB'])
    expect(r?.lastValidHeight).toBe(500n)
    expect(await appendClutchAttempt(h.db, 'M1', 'sigC', 900n)).toBe(true)
    expect((await getClutch(h.db, 'M1'))?.lastValidHeight).toBe(900n)
    await updateClutch(h.db, 'M1', { state: 'active' })
    expect(await appendClutchAttempt(h.db, 'M1', 'sigD', 999n)).toBe(false)
    r = await getClutch(h.db, 'M1')
    expect(r?.attemptSigs).toEqual(['sigA', 'sigB', 'sigC'])
    expect(r?.lastValidHeight).toBe(900n)
    expect(await appendClutchAttempt(h.db, 'M9', 'sig', 1n)).toBe(false)
  })
})

const P256 = 'B'.repeat(87)
const AUTH = 'a'.repeat(22)
const hashOf = (n: number) => n.toString(16).padStart(64, '0')
const sub = (n: number, teams: string[], auth = AUTH) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/endpoint-${n}`,
  endpointHash: hashOf(n),
  p256dh: P256,
  auth,
  teams,
})

describe('push_subscriptions', () => {
  it('upsert replaces keys and teams by endpoint hash', async () => {
    const a = await upsertPushSubscription(h.db, sub(1, ['MEM']))
    const b = await upsertPushSubscription(h.db, {
      ...sub(1, ['PHI', 'BOS']),
      auth: 'b'.repeat(22),
    })
    expect(b.id).toBe(a.id)
    expect(b.teams).toEqual(['PHI', 'BOS'])
    expect(b.auth).toBe('b'.repeat(22))
    expect(await countPushSubscriptions(h.db)).toBe(1)
    expect((await getPushSubscription(h.db, hashOf(1)))?.id).toBe(a.id)
    expect(await getPushSubscription(h.db, hashOf(2))).toBeNull()
  })

  it.each<[string, ReturnType<typeof sub>]>([
    ['an http endpoint', { ...sub(1, ['MEM']), endpoint: 'http://fcm.googleapis.com/fcm/send/x' }],
    ['a short endpoint', { ...sub(1, ['MEM']), endpoint: 'https://a.b/' }],
    ['a hash that is not hex', { ...sub(1, ['MEM']), endpointHash: 'z'.repeat(64) }],
    ['a short p256dh', { ...sub(1, ['MEM']), p256dh: 'B'.repeat(40) }],
    ['a long auth', { ...sub(1, ['MEM']), auth: 'a'.repeat(30) }],
    ['no teams', sub(1, [])],
    [
      '31 teams',
      sub(
        1,
        Array.from({ length: 31 }, (_, i) => `T${String.fromCharCode(65 + (i % 26))}${i}`),
      ),
    ],
  ])('refuses %s', async (_name, s) => {
    await expect(upsertPushSubscription(h.db, s)).rejects.toThrow()
  })

  it('teams update and delete need the matching auth', async () => {
    await upsertPushSubscription(h.db, sub(1, ['MEM']))
    expect(await updatePushTeams(h.db, hashOf(1), 'x'.repeat(22), ['PHI'])).toBe(false)
    expect(await updatePushTeams(h.db, hashOf(1), AUTH, ['PHI'])).toBe(true)
    expect((await getPushSubscription(h.db, hashOf(1)))?.teams).toEqual(['PHI'])
    expect(await deletePushSubscription(h.db, hashOf(1), 'x'.repeat(22))).toBe(false)
    expect(await deletePushSubscription(h.db, hashOf(1), AUTH)).toBe(true)
    expect(await deletePushSubscription(h.db, hashOf(1), AUTH)).toBe(false)
  })

  it('rotate needs the old auth and keeps teams and pushed markets', async () => {
    const old = await upsertPushSubscription(h.db, sub(1, ['MEM', 'PHI']))
    expect(await claimPush(h.db, old.id, 'M1')).toBe(true)
    const next = { ...sub(2, ['IGNORED']), auth: 'c'.repeat(22) }
    const { teams: _t, ...nextKeys } = next
    expect(await rotatePushSubscription(h.db, hashOf(1), 'x'.repeat(22), nextKeys)).toBeNull()
    const rotated = await rotatePushSubscription(h.db, hashOf(1), AUTH, nextKeys)
    expect(rotated?.teams).toEqual(['MEM', 'PHI'])
    expect(rotated?.pushedMarkets).toEqual(['M1'])
    expect(rotated?.endpointHash).toBe(hashOf(2))
    expect(await getPushSubscription(h.db, hashOf(1))).toBeNull()
    expect(await countPushSubscriptions(h.db)).toBe(1)
  })

  it('pushTargetsPage matches either team, skips claimed markets and pages by id', async () => {
    const ids: number[] = []
    for (let n = 1; n <= 7; n++) {
      const teams = n % 3 === 0 ? ['BOS'] : n % 2 === 0 ? ['PHI'] : ['MEM', 'LAL']
      ids.push((await upsertPushSubscription(h.db, sub(n, teams))).id)
    }
    // n = 3 and 6 follow BOS only; n = 5 already got M1.
    const five = ids[4] as number
    expect(await claimPush(h.db, five, 'M1')).toBe(true)
    const seen: number[] = []
    let after = 0
    for (;;) {
      const page = await pushTargetsPage(h.db, ['MEM', 'PHI'], 'M1', after, 2)
      if (page.length === 0) break
      expect(page.length).toBeLessThanOrEqual(2)
      for (const t of page) seen.push(t.id)
      after = page[page.length - 1]?.id ?? after
    }
    expect(seen).toEqual([ids[0], ids[1], ids[3], ids[6]])
    expect(new Set(seen).size).toBe(seen.length)
    expect(await pushTargetsPage(h.db, [], 'M1', 0)).toEqual([])
    const full = await pushTargetsPage(h.db, ['MEM'], 'M2', 0)
    expect(full.map((t) => t.id)).toEqual([ids[0], ids[4], ids[6]])
    expect(Object.keys(full[0] ?? {}).sort()).toEqual(['auth', 'endpoint', 'id', 'p256dh', 'teams'])
  })

  it('claimPush is true once per market and keeps the 16 newest', async () => {
    const { id } = await upsertPushSubscription(h.db, sub(1, ['MEM']))
    expect(await claimPush(h.db, id, 'M1')).toBe(true)
    expect(await claimPush(h.db, id, 'M1')).toBe(false)
    for (let i = 0; i < 20; i++) expect(await claimPush(h.db, id, `X${i}`)).toBe(true)
    const r = await getPushSubscription(h.db, hashOf(1))
    expect(r?.pushedMarkets).toHaveLength(PUSHED_MARKETS_KEPT)
    expect(r?.pushedMarkets[0]).toBe('X4')
    expect(r?.pushedMarkets.at(-1)).toBe('X19')
    expect(r?.lastPushAt).not.toBeNull()
    expect(await claimPush(h.db, 999_999, 'M1')).toBe(false)
  })

  it('deletePushById removes one row', async () => {
    const { id } = await upsertPushSubscription(h.db, sub(1, ['MEM']))
    expect(await deletePushById(h.db, id)).toBe(true)
    expect(await deletePushById(h.db, id)).toBe(false)
  })

  it('the 90-day sweep deletes only rows neither changed nor pushed since', async () => {
    const now = new Date('2026-12-02T00:00:00Z')
    for (let n = 1; n <= 3; n++) await upsertPushSubscription(h.db, sub(n, ['MEM']))
    const old = '2026-08-01T00:00:00Z'
    await h.db.execute(sql`update push_subscriptions set updated_at = ${old}::timestamptz`)
    // n = 2 was pushed to recently; n = 3 was changed recently.
    await h.db.execute(
      sql`update push_subscriptions set last_push_at = '2026-11-30T00:00:00Z' where endpoint_hash = ${hashOf(2)}`,
    )
    await h.db.execute(
      sql`update push_subscriptions set updated_at = '2026-11-01T00:00:00Z' where endpoint_hash = ${hashOf(3)}`,
    )
    expect(await sweepPushSubscriptions(h.db, 90, now)).toBe(1)
    expect(await getPushSubscription(h.db, hashOf(1))).toBeNull()
    expect(await countPushSubscriptions(h.db)).toBe(2)
  })

  it('the 2 h prune deletes only idle push:* rate-limit buckets', async () => {
    for (const key of ['push:ip:a', 'push:new', 'faucet:ip:a']) {
      await rateLimitTake(h.db, key, { capacity: 5, refillPerSec: 1 })
    }
    await h.db.execute(sql`update rate_limits set updated_at = '2026-12-01T20:00:00Z'`)
    await rateLimitTake(h.db, 'push:e:fresh', { capacity: 5, refillPerSec: 1 })
    await h.db.execute(
      sql`update rate_limits set updated_at = '2026-12-01T23:30:00Z' where key = 'push:e:fresh'`,
    )
    expect(await prunePushRateLimits(h.db, 7_200, new Date('2026-12-02T00:00:00Z'))).toBe(2)
    const left = rowsOf<{ key: string }>(
      await h.db.execute(sql`select key from rate_limits order by key`),
    )
    expect(left.map((r) => r.key)).toEqual(['faucet:ip:a', 'push:e:fresh'])
  })
})
