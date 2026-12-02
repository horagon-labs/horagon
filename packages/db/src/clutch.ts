// The Clutch Window (docs/clutch-window.md section 7): the reserve's one row per winner market,
// and the Web Push subscriptions of followed teams. The keeper writes `clutch_deposits`; the API
// writes `push_subscriptions`, and the keeper reads it page by page when a game gets close.
import { and, arrayOverlaps, asc, count, eq, gt, inArray, isNull, like, lt, sql } from 'drizzle-orm'
import type { Db } from './client'
import { clutchDeposits, pushSubscriptions, rateLimits } from './schema'

export type ClutchRow = typeof clutchDeposits.$inferSelect
export type NewClutch = typeof clutchDeposits.$inferInsert
export type ClutchPatch = Partial<Omit<NewClutch, 'market' | 'updatedAt'>>
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect

/** What a browser hands over to subscribe; `endpointHash` is sha256(endpoint) in hex. */
export interface PushSubscriptionInput {
  endpoint: string
  endpointHash: string
  p256dh: string
  auth: string
  teams: string[]
}

/** One subscription the keeper may push to for a market. */
export type PushTarget = Pick<PushSubscriptionRow, 'id' | 'endpoint' | 'p256dh' | 'auth' | 'teams'>

/** The 16 newest markets are kept in `pushed_markets`, so the list never grows without bound. */
export const PUSHED_MARKETS_KEPT = 16

/**
 * Inserts the row before anything is sent. True when this call created it; false when a row for
 * the market already exists (once per market, for ever).
 */
export async function reserveClutch(db: Db, row: NewClutch): Promise<boolean> {
  const out = await db
    .insert(clutchDeposits)
    .values(row)
    .onConflictDoNothing({ target: clutchDeposits.market })
    .returning({ market: clutchDeposits.market })
  return out.length > 0
}

export async function getClutch(db: Db, market: string): Promise<ClutchRow | null> {
  const rows = await db.select().from(clutchDeposits).where(eq(clutchDeposits.market, market))
  return rows[0] ?? null
}

export async function clutchForMarkets(db: Db, markets: readonly string[]): Promise<ClutchRow[]> {
  if (markets.length === 0) return []
  return db
    .select()
    .from(clutchDeposits)
    .where(inArray(clutchDeposits.market, [...markets]))
    .orderBy(asc(clutchDeposits.market))
}

/** Every row the watcher still follows, in any state (the partial index on `settled_at`). */
export async function unsettledClutches(db: Db): Promise<ClutchRow[]> {
  return db
    .select()
    .from(clutchDeposits)
    .where(isNull(clutchDeposits.settledAt))
    .orderBy(asc(clutchDeposits.detectedAt), asc(clutchDeposits.market))
}

/** Applies `patch` and stamps `updated_at`. False when no row exists for the market. */
export async function updateClutch(db: Db, market: string, patch: ClutchPatch): Promise<boolean> {
  const out = await db
    .update(clutchDeposits)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(eq(clutchDeposits.market, market))
    .returning({ market: clutchDeposits.market })
  return out.length > 0
}

/**
 * Records a signed deposit attempt before it is sent, while the row is still `pending`, and keeps
 * the highest `lastValidBlockHeight`. False when the row is not pending (nothing is written). A
 * ninth attempt breaks the row's CHECK and throws.
 */
export async function appendClutchAttempt(
  db: Db,
  market: string,
  sig: string,
  lastValidHeight: bigint,
): Promise<boolean> {
  const h = sql`${lastValidHeight.toString()}::bigint`
  const out = await db
    .update(clutchDeposits)
    .set({
      attemptSigs: sql`array_append(${clutchDeposits.attemptSigs}, ${sig}::text)`,
      lastValidHeight: sql`greatest(coalesce(${clutchDeposits.lastValidHeight}, ${h}), ${h})`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(clutchDeposits.market, market), eq(clutchDeposits.state, 'pending')))
    .returning({ market: clutchDeposits.market })
  return out.length > 0
}

export async function getPushSubscription(
  db: Db,
  endpointHash: string,
): Promise<PushSubscriptionRow | null> {
  const rows = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpointHash, endpointHash))
  return rows[0] ?? null
}

/** Inserts or replaces the keys and teams of the subscription with this endpoint hash. */
export async function upsertPushSubscription(
  db: Db,
  s: PushSubscriptionInput,
): Promise<PushSubscriptionRow> {
  const rows = await db
    .insert(pushSubscriptions)
    .values(s)
    .onConflictDoUpdate({
      target: pushSubscriptions.endpointHash,
      set: {
        endpoint: s.endpoint,
        p256dh: s.p256dh,
        auth: s.auth,
        teams: s.teams,
        updatedAt: sql`now()`,
      },
    })
    .returning()
  const row = rows[0]
  if (!row) throw new Error('upsertPushSubscription returned no row')
  return row
}

/**
 * A browser's subscription changed (`pushsubscriptionchange`): deletes the old row (matched by
 * hash and auth) and stores the new one with the old `teams` and `pushed_markets`, in one
 * transaction. Null when the old pair matches no row.
 */
export async function rotatePushSubscription(
  db: Db,
  oldHash: string,
  oldAuth: string,
  s: Omit<PushSubscriptionInput, 'teams'>,
): Promise<PushSubscriptionRow | null> {
  return db.transaction(async (tx) => {
    const old = await tx
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.endpointHash, oldHash), eq(pushSubscriptions.auth, oldAuth)))
      .returning()
    const prev = old[0]
    if (!prev) return null
    const rows = await tx
      .insert(pushSubscriptions)
      .values({ ...s, teams: prev.teams, pushedMarkets: prev.pushedMarkets })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpointHash,
        set: {
          endpoint: s.endpoint,
          p256dh: s.p256dh,
          auth: s.auth,
          teams: prev.teams,
          pushedMarkets: prev.pushedMarkets,
          updatedAt: sql`now()`,
        },
      })
      .returning()
    return rows[0] ?? null
  })
}

const byHashAndAuth = (endpointHash: string, auth: string) =>
  and(eq(pushSubscriptions.endpointHash, endpointHash), eq(pushSubscriptions.auth, auth))

/** Replaces the followed teams. False when no row matches the hash and auth. */
export async function updatePushTeams(
  db: Db,
  endpointHash: string,
  auth: string,
  teams: string[],
): Promise<boolean> {
  const out = await db
    .update(pushSubscriptions)
    .set({ teams, updatedAt: sql`now()` })
    .where(byHashAndAuth(endpointHash, auth))
    .returning({ id: pushSubscriptions.id })
  return out.length > 0
}

/** Deletes the subscription. False when no row matches the hash and auth. */
export async function deletePushSubscription(
  db: Db,
  endpointHash: string,
  auth: string,
): Promise<boolean> {
  const out = await db
    .delete(pushSubscriptions)
    .where(byHashAndAuth(endpointHash, auth))
    .returning({ id: pushSubscriptions.id })
  return out.length > 0
}

export async function countPushSubscriptions(db: Db): Promise<number> {
  const rows = await db.select({ n: count() }).from(pushSubscriptions)
  return Number(rows[0]?.n ?? 0)
}

/**
 * One keyset page of the subscriptions that follow any of `teams` and were not yet pushed for
 * `market`, by id after `afterId`. Pass the last id back for the next page; an empty page ends.
 */
export async function pushTargetsPage(
  db: Db,
  teams: readonly string[],
  market: string,
  afterId: number,
  limit = 500,
): Promise<PushTarget[]> {
  if (teams.length === 0) return []
  return db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
      teams: pushSubscriptions.teams,
    })
    .from(pushSubscriptions)
    .where(
      and(
        arrayOverlaps(pushSubscriptions.teams, [...teams]),
        sql`not (${market}::text = any(${pushSubscriptions.pushedMarkets}))`,
        gt(pushSubscriptions.id, afterId),
      ),
    )
    .orderBy(asc(pushSubscriptions.id))
    .limit(limit)
}

/**
 * Claims the one push of `market` for subscription `id`, before it is sent. True once per market
 * per subscription; keeps the 16 newest markets.
 */
export async function claimPush(db: Db, id: number, market: string): Promise<boolean> {
  const m = sql`${market}::text`
  const pushed = pushSubscriptions.pushedMarkets
  const out = await db
    .update(pushSubscriptions)
    .set({
      pushedMarkets: sql`(array_append(${pushed}, ${m}))[greatest(1, cardinality(${pushed}) - ${PUSHED_MARKETS_KEPT - 2}):]`,
      lastPushAt: sql`now()`,
    })
    .where(and(eq(pushSubscriptions.id, id), sql`not (${m} = any(${pushed}))`))
    .returning({ id: pushSubscriptions.id })
  return out.length > 0
}

/** After the push service answered 404 or 410: the subscription is gone. */
export async function deletePushById(db: Db, id: number): Promise<boolean> {
  const out = await db
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.id, id))
    .returning({ id: pushSubscriptions.id })
  return out.length > 0
}

/** Deletes subscriptions neither changed nor pushed to for `olderThanDays`. Returns the count. */
export async function sweepPushSubscriptions(
  db: Db,
  olderThanDays = 90,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - olderThanDays * 86_400_000)
  const out = await db
    .delete(pushSubscriptions)
    .where(
      sql`greatest(${pushSubscriptions.updatedAt}, coalesce(${pushSubscriptions.lastPushAt}, ${pushSubscriptions.updatedAt})) < ${cutoff.toISOString()}::timestamptz`,
    )
    .returning({ id: pushSubscriptions.id })
  return out.length
}

/** Deletes the push routes' rate-limit buckets (`push:*`) idle for `olderThanSecs`. */
export async function prunePushRateLimits(
  db: Db,
  olderThanSecs = 7_200,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - olderThanSecs * 1000)
  const out = await db
    .delete(rateLimits)
    .where(and(like(rateLimits.key, 'push:%'), lt(rateLimits.updatedAt, cutoff)))
    .returning({ key: rateLimits.key })
  return out.length
}
