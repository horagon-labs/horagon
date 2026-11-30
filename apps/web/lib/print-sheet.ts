// The result read on paper (first screen v2 §6 "Print", S11b): the words only the printed copy
// carries. Pure, so the island and the tests share them. The copy says what this browser did, and
// only that: a sheet printed before a run, during one or with JS off says it was not checked and
// hands the reader the code; "Checked" appears only after a run that matched.
import { etClock, etDay, etDayLabel } from './chrono/time'
import type { RunRead } from './result-read'

export const NOT_CHECKED = 'Not checked in this copy. Scan the code to check it.'

/** The host of an RPC endpoint, or the text itself when it is no URL. */
export function rpcHost(endpoint: string): string {
  try {
    return new URL(endpoint).host
  } catch {
    return endpoint
  }
}

/**
 * The sheet's status line, in three parts so the RPC's host (the viewer typed it) renders as feed
 * text between them: "Checked in this browser against {api.devnet.solana.com}: 7 of 7." after a
 * run that matched; the mismatch, with the check that failed, after one that did not; else the
 * invitation to scan the code.
 */
export interface PrintStatus {
  lead: string
  /** The RPC's host, or null when the line names none. */
  host: string | null
  tail: string
}

export function printStatus(
  r: RunRead,
  total: number,
  host: string,
  failedAt: number | null,
): PrintStatus {
  if (r.run !== 'done') return { lead: NOT_CHECKED, host: null, tail: '' }
  if (r.verdict === 'match') {
    return { lead: 'Checked in this browser against ', host, tail: `: ${r.passed} of ${total}.` }
  }
  if (r.verdict === 'mismatch') {
    const which = failedAt !== null ? `check ${failedAt} of ${total} failed` : 'a check failed'
    return {
      lead: 'This browser found a mismatch against ',
      host,
      tail: `: ${which}. Scan the code to check it again.`,
    }
  }
  // A run with no result on chain to compare: the account checks only.
  return {
    lead: 'No result is on chain to check yet. Scan the code to check it later.',
    host: null,
    tail: '',
  }
}

/** The status line as one string (the host as given). */
export const printStatusText = (s: PrintStatus): string => `${s.lead}${s.host ?? ''}${s.tail}`

/** "Printed Mon, Nov 30, 2026, 9:41 AM ET · 2026-11-30 14:41 UTC". */
export function printedLine(ts: number): string {
  const iso = new Date(ts * 1000).toISOString()
  return `Printed ${etDayLabel(ts)}, ${etDay(ts).slice(0, 4)}, ${etClock(ts)} · ${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

/** The page's address the code carries: the site's origin and /verify/<market>. */
export function verifyHref(origin: string, market: string): string {
  return `${origin.replace(/\/+$/, '')}/verify/${market}`
}
