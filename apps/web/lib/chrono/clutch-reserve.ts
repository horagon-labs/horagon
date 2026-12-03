// Team liquidity on the game page (docs/clutch-window.md 11.3): the words for the Clutch Window's
// reserve, from the `clutch` event of GET /games/{id}. Users read "Team liquidity", never
// "Clutch": that word stays with the display rule of lib/chrono/clutch.ts. The depth figures are
// the keeper's measure (the price impact of a fixed buy, before and after, at the same moment), so
// the words quote them and never compute their own. Clocks and units are bound with U+00A0. Pure.
import type { ClutchEvent } from '@horagon/sdk'
import { usdc } from '../format'
import { NBSP } from '../glue'
import { periodLabel } from './tape'

/** One explorer link of the event: its words and its signature. */
export interface ClutchLink {
  kind: 'deposit' | 'withdraw' | 'collect'
  label: string
  sig: string
}

export interface ClutchView {
  /** The one line near the state line, for a deposit that landed; null otherwise. */
  brief: string | null
  /** The detail under who trades: one or two lines, mono. */
  lines: string[]
  /** Deposit and withdraw, each only when its signature exists. */
  links: ClutchLink[]
  /** The resolution card's row: deposit, withdraw and collect, each when it exists. */
  card: ClutchLink[]
  /** Unix seconds of the deposit, for the Tape's ◆ mark; null when none landed. */
  mark: number | null
}

export const CLUTCH_LINK = {
  deposit: 'Team liquidity deposit transaction',
  withdraw: 'Team liquidity withdraw transaction',
} as const

/** "Q4 4:51", "OT 2:01", "2OT 0:59", bound with U+00A0. */
export function clutchClock(period: number, secs: number): string {
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
  return `${periodLabel(period)}${NBSP}${mmss}`
}

/** "1,000" for a whole amount, "1,000.50" otherwise. */
function amountText(a: string): string {
  const cents = usdc(a)
  return cents.endsWith('.00') ? cents.slice(0, -3) : cents
}

const mUsdc = (a: string): string => `${amountText(a)}${NBSP}mUSDC`

/**
 * Percentage points from basis points, rounded half up in integer steps (never toFixed on a binary
 * fraction, which printed 85 bps as "0.8"): two decimals under one point, 85 -> "0.85", 5 -> "0.05";
 * one decimal from one point up, 240 -> "2.4", 245 -> "2.5".
 */
export const points = (bps: number): string =>
  bps < 100 ? (Math.round(bps) / 100).toFixed(2) : (Math.round(bps / 10) / 10).toFixed(1)

/** Liquidity that landed: the states with a deposit behind them. */
const LANDED = new Set<ClutchEvent['state']>(['active', 'withdrawn', 'collected'])

/** How the reserve left, after the depth sentence (11.3 table). */
function ending(e: ClutchEvent): string {
  if (e.state === 'collected') {
    const spent = e.spentUsdc ?? e.amountUsdc
    const back = e.collectedUsdc === null ? '' : `, ${usdc(e.collectedUsdc)} back`
    return `${usdc(spent)} in${back} to the team wallet. The reference agent trades this pool too, so part of the difference is team money moving between team wallets.`
  }
  if (e.withdrawRefused) return 'Kept until settlement; trading had closed.'
  if (e.state === 'active') return 'It is withdrawn when the market halts.'
  switch (e.withdrawPath) {
    case 'halt':
    case 'cli':
      return 'Withdrawn with the halt.'
    case 'horn':
      return 'Withdrawn at the final horn, before the halt.'
    case 'watcher':
    case 'split':
    case 'ops':
    case 'late':
      return e.withdrawLagSecs === null
        ? 'Withdrawn after the halt.'
        : `Withdrawn ${e.withdrawLagSecs}${NBSP}s after the halt.`
    default:
      return 'Withdrawn.'
  }
}

/** "A 10 mUSDC buy would move the price 2.4 percentage points before it, 0.9 after." */
function depthSentence(e: ClutchEvent): string {
  const d = e.depth
  if (d === null) return 'Depth not measured.'
  const sim = d.clean ? '' : ' (simulated at the same price; other trades landed between the reads)'
  return `A ${mUsdc(d.probeUsdc)} buy would move the price ${points(d.impactBeforeBps)} percentage points before it, ${points(d.impactAfterBps)} after${sim}.`
}

/** The brief: "Team liquidity +1,000 mUSDC at Q4 4:51 · a 10 mUSDC buy now would move…". */
function brief(e: ClutchEvent, clock: string): string {
  const head = `Team liquidity +${mUsdc(e.amountUsdc)} at ${clock}`
  const d = e.depth
  if (d === null) return head
  const when = e.state === 'active' ? 'now' : 'after it'
  return `${head} · a ${mUsdc(d.probeUsdc)} buy ${when} would move the price ${points(d.impactAfterBps)} percentage points, ${points(d.impactBeforeBps)} before`
}

/**
 * The view of a game's Clutch Window event; null when there is none to tell (no event, or a dry
 * run that sent nothing).
 */
export function clutchView(e: ClutchEvent | null | undefined): ClutchView | null {
  if (!e || e.skipReason === 'dry-run') return null
  const clock = clutchClock(e.period, e.clockSecs)
  const lead = `Team liquidity · ${clock}`
  if (!LANDED.has(e.state)) {
    const why =
      e.state === 'failed'
        ? 'the deposit did not land.'
        : 'none this time: the team wallet was short.'
    return { brief: null, lines: [`${lead} · ${why}`], links: [], card: [], mark: null }
  }
  const links: ClutchLink[] = []
  if (e.depositSig) links.push({ kind: 'deposit', label: CLUTCH_LINK.deposit, sig: e.depositSig })
  if (e.withdrawSig) {
    links.push({ kind: 'withdraw', label: CLUTCH_LINK.withdraw, sig: e.withdrawSig })
  }
  const card = links.map((l) => ({ ...l, label: l.kind === 'deposit' ? 'Deposit' : 'Withdraw' }))
  if (e.collectSig) card.push({ kind: 'collect', label: 'Collect', sig: e.collectSig })
  return {
    brief: brief(e, clock),
    lines: [
      `${lead} · ${mUsdc(e.amountUsdc)} from the team wallet, never counted as a fan`,
      `${depthSentence(e)} ${ending(e)}`,
    ],
    links,
    card,
    mark: e.depositSig ? e.depositedAt : null,
  }
}
