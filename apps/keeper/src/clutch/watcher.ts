// The watcher (docs/clutch-window.md 6): every tick, whatever CLUTCH_MODE, KEEPER_CLUTCH and
// FLAG_CLUTCH say, it follows every row that is not settled and removes the reserve from any
// market that is no longer open, has lost its Authority liquidity, has reached end_ts, or whose
// game reached the horn. It awaits only DB writes and status reads; every send goes to the runner.
import { type ClutchRow, updateClutch } from '@horagon/db'
import { lpPositionAddress } from '@horagon/sdk'
import type { FeedGame } from '../feeds/types'
import { isHornFrame } from '../planner'
import { findLpSignature, type MarketView } from './chain'
import { absenceConfirmed } from './halt-bundle'
import type { ClutchDeps } from './reserve'

/** What the watcher knows of one row's market this tick. */
export interface WatchContext {
  view: MarketView
  gameId: string
  /** The GameMarket status; null when unread. */
  gmStatus: string | null
  endTs: number
  chainTime: number
  feed: Pick<FeedGame, 'status' | 'period' | 'clockSecs' | 'homeScore' | 'awayScore'> | null
  /** The keeper halted this market this tick. */
  haltedNow: boolean
  /** A runner job for the market is in flight. */
  inFlight: boolean
  /** Pending rows: what the attempt signatures say (W1, W1b). */
  attempts: 'confirmed' | 'dead' | 'unknown'
  /** W1b: a first clean "dead" read at least 2 s before this one. */
  deadBefore: boolean
}

export type WatchStep =
  | { kind: 'activate'; shares: bigint | null }
  | { kind: 'fail'; error: string }
  | { kind: 'withdraw'; path: 'watcher' | 'horn' | 'late'; halted: boolean }
  | { kind: 'withdrawn-seen' }
  | { kind: 'settle' }
  | { kind: 'collect' }
  | { kind: 'wait'; why: string }
  | { kind: 'none' }

const hasShares = (v: MarketView) => v.reserve.kind === 'present' && v.reserve.shares > 0n

/** One row's next step (6.1); pure. */
export function watchStep(row: ClutchRow, c: WatchContext): WatchStep {
  if (c.inFlight) return { kind: 'wait', why: 'job in flight' }
  const v = c.view
  if (row.state === 'pending') {
    if (hasShares(v) || c.attempts === 'confirmed')
      return { kind: 'activate', shares: v.reserve.kind === 'present' ? v.reserve.shares : null }
    if (row.attemptSigs.length === 0) return { kind: 'fail', error: 'never sent' }
    if (c.attempts === 'dead' && c.deadBefore)
      return { kind: 'fail', error: 'deposit never landed' }
    return { kind: 'wait', why: 'deposit unresolved' }
  }
  const stopped = c.gmStatus !== 'open' || c.haltedNow || v.authorityShares === null
  const ended = c.chainTime >= c.endTs
  if (hasShares(v) && !row.withdrawRefused && (stopped || ended)) {
    return {
      kind: 'withdraw',
      path: row.depositedAt === null ? 'late' : 'watcher',
      halted: stopped,
    }
  }
  if (row.state === 'active' && hasShares(v) && c.feed && isHornFrame(c.feed))
    return { kind: 'withdraw', path: 'horn', halted: false }
  const gone = absenceConfirmed(v.reserve, row)
  if (row.state === 'active' && v.reserve.kind === 'absent')
    return gone ? { kind: 'withdrawn-seen' } : { kind: 'wait', why: 'absence not confirmed' }
  if ((row.state === 'failed' || row.state === 'skipped') && gone && ended)
    return { kind: 'settle' }
  if (row.state === 'withdrawn' && (gone || row.withdrawRefused)) return { kind: 'collect' }
  return { kind: 'none' }
}

/** W1: the row becomes active from a read or a confirmed attempt. */
export async function activate(
  d: ClutchDeps,
  row: ClutchRow,
  c: WatchContext,
  shares: bigint | null,
): Promise<void> {
  const me = d.attestor.publicKey
  const found = await findLpSignature(d.sender.connection, {
    lpPosition: lpPositionAddress(c.view.market, me),
    lp: me,
    name: 'deposit_liquidity',
    tried: row.attemptSigs,
  }).catch(() => null)
  await updateClutch(d.db, row.market, {
    state: 'active',
    ...(shares !== null
      ? { shares: shares.toString(), lpSeenSlot: BigInt(c.view.reserve.slot) }
      : {}),
    depositSig: row.depositSig ?? found?.signature ?? null,
    depositSlot: row.depositSlot ?? (found ? BigInt(found.slot) : null),
    depositedAt: row.depositedAt ?? new Date(),
  })
}

/** W3: the reserve is gone and that is proven; the withdraw signature when the chain has it. */
export async function markWithdrawn(d: ClutchDeps, row: ClutchRow, c: WatchContext): Promise<void> {
  const me = d.attestor.publicKey
  const found = await findLpSignature(d.sender.connection, {
    lpPosition: lpPositionAddress(c.view.market, me),
    lp: me,
    name: 'withdraw_liquidity',
  }).catch(() => null)
  await updateClutch(d.db, row.market, {
    state: 'withdrawn',
    withdrawSig: row.withdrawSig ?? found?.signature ?? null,
    withdrawPath: row.withdrawPath ?? 'watcher',
    withdrawnAt: row.withdrawnAt ?? new Date(),
  })
}
