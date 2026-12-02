// Reads behind the first-glance proof (docs/fleet-and-proof.md section 4.1): what Horagon has put
// on chain so far, the swaps grouped by wallet, the newest chain events for the home page's tape,
// and the price points around each agent swap for the /agent board's calibration measure. NBA
// only: a Practice replay never counts. Every read is grouped or limited in SQL, so it stays small
// as the swaps grow. Times come back as unix seconds and sums as decimal strings, the same on
// postgres-js and PGlite.
import { type SQL, sql } from 'drizzle-orm'
import { type Db, rowsOf } from './client'

const NBA = 'NBA'

const num = (v: unknown): number => Number(v ?? 0)
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))

/** `in (…)` over a list of text values; never called with an empty list. */
const textList = (values: readonly string[]): SQL =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )

export interface ProofCounts {
  /** NBA winner markets created on chain (a `create_sig`), as countMarkets. */
  created: number
  /** Of those, the ones whose result is final on chain (a `finalize_sig`). */
  final: number
  /** Horagon's own transactions over NBA markets of every kind: each stored signature. */
  creates: number
  halts: number
  proposals: number
  finals: number
  recycles: number
  /** Distinct ET game dates of NBA games with a market created on chain. */
  nights: number
  /** The first such date (YYYY-MM-DD), or null. */
  firstNight: string | null
  /** The newest ET game date with a result final on chain, or null. */
  lastFinalNight: string | null
}

/**
 * The on-chain counts of the proof strip. `games.game_date` is the league's own ET date, the
 * date /nights/{date} reads, so a night counts once whatever time its games tip off.
 */
export async function proofCounts(db: Db): Promise<ProofCounts> {
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select
        count(*) filter (where m.kind = 0 and m.create_sig is not null)::int as created,
        count(*) filter (where m.kind = 0 and m.create_sig is not null and m.finalize_sig is not null)::int as final,
        count(m.create_sig)::int as creates,
        count(m.halt_sig)::int as halts,
        count(m.propose_sig)::int as proposals,
        count(m.finalize_sig)::int as finals,
        count(m.recycle_sig)::int as recycles,
        count(distinct g.game_date) filter (where m.create_sig is not null)::int as nights,
        min(g.game_date) filter (where m.create_sig is not null) as first_night,
        max(g.game_date) filter (where m.finalize_sig is not null) as last_final_night
      from markets m
      join games g on g.id = m.game_id
      where g.league = ${NBA}
    `),
  )
  const r = rows[0] ?? {}
  return {
    created: num(r.created),
    final: num(r.final),
    creates: num(r.creates),
    halts: num(r.halts),
    proposals: num(r.proposals),
    finals: num(r.finals),
    recycles: num(r.recycles),
    nights: num(r.nights),
    firstNight: strOrNull(r.first_night),
    lastFinalNight: strOrNull(r.last_final_night),
  }
}

export interface WalletSwaps {
  wallet: string
  /** Distinct swap transactions on NBA markets. */
  swaps: number
  /** Raw mUSDC (6 decimals): the absolute USDC leg of every swap on NBA markets. */
  volume: bigint
  /** A `horagon:bot` swap on any market (docs/metrics.md bot rule (a)); null counts as false. */
  botMemo: boolean
  /** The newest `agent:<name>` memo of the wallet on any market, or null. */
  agentName: string | null
  /** First and newest swap on NBA markets, unix seconds. */
  first: number
  last: number
  /** Distinct NBA games it swapped on. */
  games: number
}

/**
 * One row per wallet with a swap on an NBA market. The memo and the agent name are read over
 * every market (as walletsWithBotMemo and walletAgentNames do); the counts over NBA markets only.
 */
export async function swapsByWallet(db: Db): Promise<WalletSwaps[]> {
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select
        t.wallet as wallet,
        count(distinct t.sig) filter (where g.league = ${NBA})::int as swaps,
        coalesce(sum(t.usdc_amount) filter (where g.league = ${NBA}), 0)::text as volume,
        coalesce(bool_or(t.bot_memo), false) as bot_memo,
        (array_agg(t.agent_name order by t.block_time desc, t.slot desc, t.sig desc)
          filter (where t.agent_name is not null))[1] as agent_name,
        extract(epoch from min(t.block_time) filter (where g.league = ${NBA}))::float8 as first,
        extract(epoch from max(t.block_time) filter (where g.league = ${NBA}))::float8 as last,
        count(distinct m.game_id) filter (where g.league = ${NBA})::int as games
      from trades t
      join markets m on m.pubkey = t.market
      join games g on g.id = m.game_id
      group by t.wallet
      having count(*) filter (where g.league = ${NBA}) > 0
      order by t.wallet
    `),
  )
  return rows.map((r) => ({
    wallet: String(r.wallet),
    swaps: num(r.swaps),
    volume: BigInt(String(r.volume ?? '0')),
    botMemo: r.bot_memo === true || r.bot_memo === 't',
    agentName: strOrNull(r.agent_name),
    first: Math.floor(num(r.first)),
    last: Math.floor(num(r.last)),
    games: num(r.games),
  }))
}

/**
 * The swap block times (unix seconds) of each wallet asked, on NBA markets: bot rule (b), asked
 * only for the few wallets that are neither team nor carry the bot memo.
 */
export async function walletBlockTimes(
  db: Db,
  wallets: readonly string[],
): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>()
  if (wallets.length === 0) return out
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select t.wallet as wallet, extract(epoch from t.block_time)::float8 as ts
      from trades t
      join markets m on m.pubkey = t.market
      join games g on g.id = m.game_id
      where g.league = ${NBA} and t.wallet in (${textList(wallets)})
      order by t.wallet, t.block_time
    `),
  )
  for (const r of rows) {
    const w = String(r.wallet)
    const list = out.get(w) ?? []
    list.push(Math.floor(num(r.ts)))
    out.set(w, list)
  }
  return out
}

interface EventBase {
  sig: string
  /** Unix seconds. */
  ts: number
  gameId: string
  home: string
  away: string
}

export interface SwapEvent extends EventBase {
  kind: 'swap'
  wallet: string
  direction: string
  /** Raw mUSDC. */
  usdc: bigint
  agentName: string | null
}

export interface ResultEvent extends EventBase {
  kind: 'propose' | 'finalize'
  /**
   * `yes` (home won) or `no` (away won), for a game that was played (`games.status` final); null
   * when not stored, or when the game was not played: a postponed game's market resolves `no`
   * with no winner.
   */
  outcome: string | null
}

export type ChainEvent = SwapEvent | ResultEvent

/**
 * The newest `limit` chain events on NBA winner markets, newest first: swaps (one per
 * transaction), result proposals and finals. Creates and halts have no stored time, so they are
 * counted (proofCounts) and never listed here. `keepResults`: the newest that many result events
 * are always in the list, in place of its oldest swaps, so a busy game night never pushes every
 * result off the tape.
 */
export async function latestChainEvents(
  db: Db,
  limit: number,
  keepResults = 0,
): Promise<ChainEvent[]> {
  if (limit <= 0) return []
  const [swapRows, resultRows] = await Promise.all([
    db.execute(sql`
      select distinct on (t.block_time, t.sig)
        t.sig as sig, extract(epoch from t.block_time)::float8 as ts, t.wallet as wallet,
        t.direction as direction, t.usdc_amount::text as usdc, t.agent_name as agent_name,
        g.id as game_id, g.home as home, g.away as away
      from trades t
      join markets m on m.pubkey = t.market
      join games g on g.id = m.game_id
      where g.league = ${NBA} and m.kind = 0
      order by t.block_time desc, t.sig desc, t.ix_index asc
      limit ${limit}
    `),
    db.execute(sql`
      select * from (
        select 'propose' as kind, m.propose_sig as sig,
          extract(epoch from m.proposed_at)::float8 as ts,
          case when g.status = 'final' then m.outcome end as outcome,
          g.id as game_id, g.home as home, g.away as away
        from markets m join games g on g.id = m.game_id
        where g.league = ${NBA} and m.kind = 0 and m.propose_sig is not null
          and m.proposed_at is not null
        union all
        select 'finalize' as kind, m.finalize_sig as sig,
          extract(epoch from m.finalized_at)::float8 as ts,
          case when g.status = 'final' then m.outcome end as outcome,
          g.id as game_id, g.home as home, g.away as away
        from markets m join games g on g.id = m.game_id
        where g.league = ${NBA} and m.kind = 0 and m.finalize_sig is not null
          and m.finalized_at is not null
      ) e
      order by ts desc, sig desc
      limit ${limit}
    `),
  ])
  const swaps: ChainEvent[] = rowsOf<Record<string, unknown>>(swapRows).map((r) => ({
    kind: 'swap',
    sig: String(r.sig),
    ts: Math.floor(num(r.ts)),
    gameId: String(r.game_id),
    home: String(r.home),
    away: String(r.away),
    wallet: String(r.wallet),
    direction: String(r.direction),
    usdc: BigInt(String(r.usdc ?? '0')),
    agentName: strOrNull(r.agent_name),
  }))
  const results: ChainEvent[] = rowsOf<Record<string, unknown>>(resultRows).map((r) => ({
    kind: r.kind === 'finalize' ? 'finalize' : 'propose',
    sig: String(r.sig),
    ts: Math.floor(num(r.ts)),
    gameId: String(r.game_id),
    home: String(r.home),
    away: String(r.away),
    outcome: strOrNull(r.outcome),
  }))
  const newestFirst = (a: ChainEvent, b: ChainEvent) =>
    b.ts - a.ts || (a.sig < b.sig ? 1 : a.sig > b.sig ? -1 : 0)
  const top = [...swaps, ...results].sort(newestFirst).slice(0, limit)
  const kept = new Set(top)
  const missing = results
    .sort(newestFirst)
    .slice(0, Math.min(keepResults, limit))
    .filter((r) => !kept.has(r))
  if (missing.length === 0) return top
  // Drop the oldest swaps to make room: a result already listed is never dropped.
  const out = [...top]
  for (let i = out.length - 1, need = missing.length; i >= 0 && need > 0; i--) {
    if ((out[i] as ChainEvent).kind === 'swap') {
      out.splice(i, 1)
      need--
    }
  }
  return [...out, ...missing].sort(newestFirst).slice(0, limit)
}

/** How far a price point may sit from the swap and still be read as its before or after. */
export const CALIBRATION_WINDOW_SECS = 30

/**
 * The indexer stamps a price point with the time its pass started, before its account read
 * returns, so a point may already hold a swap that landed up to a few seconds after its stamp. A
 * point counts as a swap's `before` only when it is at least this much older than the swap, and a
 * trade up to this much after the `after` point counts as overlapping.
 */
export const CALIBRATION_MARGIN_SECS = 3

export interface CalibrationRow {
  wallet: string
  sig: string
  market: string
  /** Unix seconds. */
  ts: number
  /** 1 when the home team won (YES), 0 when it lost (NO). */
  y: 0 | 1
  /**
   * The newest YES price at least CALIBRATION_MARGIN_SECS before the swap, within the window; null
   * when none.
   */
  before: number | null
  /** The oldest YES price after the swap, within the window; null when none. */
  after: number | null
  /**
   * Another trade on the market falls between the two points (or up to the margin after the
   * second): the move is not this swap's alone.
   */
  overlapped: boolean
}

/**
 * Every swap of `wallets` on an NBA winner market whose result is final on chain (yes or no) for a
 * game that was played (`games.status` final: a postponed game resolves `no` with no winner),
 * one row per transaction and market, with the sampled price just before and just after it. Two
 * lateral reads on `price_points` (its primary key is market, ts) and one EXISTS on `trades`
 * (`trades_market_time_idx`).
 */
export async function calibrationRows(
  db: Db,
  wallets: readonly string[],
): Promise<CalibrationRow[]> {
  if (wallets.length === 0) return []
  const win = sql.raw(`interval '${CALIBRATION_WINDOW_SECS} seconds'`)
  const margin = sql.raw(`interval '${CALIBRATION_MARGIN_SECS} seconds'`)
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select s.wallet as wallet, s.sig as sig, s.market as market,
        extract(epoch from s.block_time)::float8 as ts, s.outcome as outcome,
        b.price as before, a.price as after,
        (b.ts is not null and a.ts is not null and exists (
          select 1 from trades o
          where o.market = s.market and o.sig <> s.sig
            and o.block_time >= b.ts and o.block_time <= a.ts + ${margin}
        )) as overlapped
      from (
        select distinct on (t.sig, t.market) t.wallet, t.sig, t.market, t.block_time, m.outcome
        from trades t
        join markets m on m.pubkey = t.market
        join games g on g.id = m.game_id
        where t.wallet in (${textList(wallets)})
          and g.league = ${NBA} and m.kind = 0
          and m.finalize_sig is not null and m.outcome in ('yes', 'no')
          and g.status = 'final'
        order by t.sig, t.market, t.ix_index
      ) s
      left join lateral (
        select p.price, p.ts from price_points p
        where p.market = s.market and p.ts < s.block_time - ${margin}
          and p.ts >= s.block_time - ${win}
        order by p.ts desc limit 1
      ) b on true
      left join lateral (
        select p.price, p.ts from price_points p
        where p.market = s.market and p.ts > s.block_time and p.ts <= s.block_time + ${win}
        order by p.ts asc limit 1
      ) a on true
      order by s.block_time, s.sig
    `),
  )
  return rows.map((r) => ({
    wallet: String(r.wallet),
    sig: String(r.sig),
    market: String(r.market),
    ts: Math.floor(num(r.ts)),
    y: r.outcome === 'yes' ? 1 : 0,
    before: numOrNull(r.before),
    after: numOrNull(r.after),
    overlapped: r.overlapped === true || r.overlapped === 't',
  }))
}
