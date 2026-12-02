// `horagon-ops watchdog`, run by a systemd timer every 2 min: pages when the keeper heartbeat is
// stale during a game window (spec 12). Each run is a new process, so the alerter's dedupe
// cannot hold a page back: the last page time is kept in the `watchdog` heartbeat row, and a
// stale heartbeat pages again only every 15 min. A DB that cannot be read pages on every run,
// since there is nowhere to keep that page time. `clutchInvariant` (docs/clutch-window.md 6.5)
// reads only the chain: team liquidity left in a market that has stopped trading.
import { type Db, getHeartbeat, heartbeat, listGames } from '@horagon/db'
import {
  decodeLpPosition,
  decodeMarketAccount,
  errorSummary,
  type HoragonProgram,
  LP_POSITION_LEN,
  PM_AMM_PROGRAM_ID,
} from '@horagon/sdk'
import type { Connection, PublicKey } from '@solana/web3.js'
import type { Logger } from 'pino'
import type { Alerter } from '../alerts'
import { type MarketView, readSnapshot } from '../clutch/chain'
import { heartbeatStale } from './args'

/** While the heartbeat stays stale, seconds between two pages. */
export const WATCHDOG_REPAGE_SECS = 900

/** Whether to page now, and the page time to keep: null once the heartbeat is fresh again. */
export function watchdogPage(
  stale: boolean,
  lastPagedAt: number | null,
  nowSecs: number,
  everySecs = WATCHDOG_REPAGE_SECS,
): { page: boolean; pagedAt: number | null } {
  if (!stale) return { page: false, pagedAt: null }
  if (lastPagedAt !== null && nowSecs - lastPagedAt < everySecs) {
    return { page: false, pagedAt: lastPagedAt }
  }
  return { page: true, pagedAt: nowSecs }
}

/**
 * One watchdog run: exit code 2 when the heartbeat is stale during a game window, else 0. A DB
 * read failure pages (`watchdog`) and is rethrown: an unreadable heartbeat is not a fresh one.
 */
export async function watchdogRun(
  db: Db,
  alerts: Alerter,
  nowSecs: number,
  log: Logger,
): Promise<number> {
  let age: number | null
  let tipoffs: number[]
  let lastPagedAt: number | null
  try {
    const hb = await getHeartbeat(db, 'keeper')
    age = hb ? nowSecs - Math.floor(hb.ts.getTime() / 1000) : null
    const games = await listGames(db, {
      from: new Date((nowSecs - 5 * 3600) * 1000),
      to: new Date((nowSecs + 2 * 3600) * 1000),
      // A game night is an NBA night: the Practice process has its own `practice-failing`.
      leagues: ['NBA'],
    })
    tipoffs = games.map((g) => Math.floor(g.scheduledTipoff.getTime() / 1000))
    const paged = (await getHeartbeat(db, 'watchdog'))?.info.pagedAt
    lastPagedAt = typeof paged === 'number' ? paged : null
  } catch (err) {
    await alerts.send(
      'watchdog',
      `Watchdog cannot read the keeper heartbeat: ${errorSummary(err).message}`,
    )
    throw err
  }
  const stale = heartbeatStale(age, tipoffs, nowSecs)
  const next = watchdogPage(stale, lastPagedAt, nowSecs)
  if (next.page) {
    await alerts.send(
      'heartbeat',
      `Keeper heartbeat is ${age ?? 'missing'} s old during a game night`,
    )
  }
  if (next.pagedAt !== lastPagedAt) {
    try {
      await heartbeat(db, 'watchdog', { pagedAt: next.pagedAt })
    } catch (err) {
      // The page went out; the next run pages again rather than staying quiet.
      log.warn({ error: errorSummary(err).message }, 'watchdog could not keep its page time')
    }
  }
  return stale ? 2 : 0
}

/** The attestor's reserve is in a market that has stopped trading before its end_ts. */
export function reserveStranded(v: MarketView, chainTime: number): boolean {
  if (v.reserve.kind !== 'present' || v.reserve.shares <= 0n || !v.pool) return false
  if (chainTime >= v.pool.endTs) return false
  return v.authorityShares === null || (v.gm != null && v.gm.status !== 'open')
}

/**
 * Every LpPosition the attestor holds (one getProgramAccounts), then their markets: pages
 * `clutch-invariant:<market>` for each where the reserve is stranded. Returns those markets.
 * Needs neither the keeper nor the DB; throws on an RPC failure.
 */
export async function clutchInvariant(
  conn: Pick<
    Connection,
    'getProgramAccounts' | 'getMultipleAccountsInfo' | 'getMultipleAccountsInfoAndContext'
  >,
  program: HoragonProgram,
  attestor: PublicKey,
  alerts: Alerter,
): Promise<string[]> {
  const held = await conn.getProgramAccounts(PM_AMM_PROGRAM_ID, {
    commitment: 'confirmed',
    filters: [{ dataSize: LP_POSITION_LEN }, { memcmp: { offset: 8, bytes: attestor.toBase58() } }],
  })
  const markets = held
    .map((p) => decodeLpPosition(p.account.data))
    .filter((lp) => lp.shares > 0n)
    .map((lp) => lp.market)
  if (markets.length === 0) return []
  const infos = await conn.getMultipleAccountsInfo(markets, 'confirmed')
  const ids: bigint[] = []
  for (const info of infos) {
    if (!info?.owner.equals(PM_AMM_PROGRAM_ID)) continue
    const m = decodeMarketAccount(info)
    if (m.authority.equals(program.authority)) ids.push(m.marketId)
  }
  if (ids.length === 0) return []
  const snap = await readSnapshot(conn, program, attestor, ids, { withGameMarket: true })
  const paged: string[] = []
  for (const [market, v] of snap.markets) {
    if (!reserveStranded(v, snap.chainTime)) continue
    paged.push(market)
    await alerts.send(
      `clutch-invariant:${market}`,
      `Team liquidity is still in market ${market}, which has stopped trading. Run horagon-ops clutch-withdraw <gameId> --market ${market}`,
    )
  }
  return paged
}
