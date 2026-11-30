// The agent's own record of every send, one JSON line each, written BEFORE the send: a crash
// between the two never forgets a swap that may land. A send whose outcome is unknown counts
// against the caps as if it landed; only a send seen failing on chain stops counting. A ledger
// that cannot be read refuses live mode (fail closed).

import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'

export type SendStatus = 'sending' | 'confirmed' | 'failed' | 'unknown'

const Line = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('send'),
    /** Unix seconds. */
    ts: z.number().int(),
    kind: z.enum(['swap', 'claim']),
    gameId: z.string(),
    market: z.string(),
    side: z.enum(['home', 'away']).nullable(),
    /** Raw mUSDC (6 decimals), as text; "0" for a claim. */
    amountIn: z.string().regex(/^\d+$/),
    sig: z.string(),
    status: z.literal('sending'),
  }),
  z.strictObject({
    type: z.literal('status'),
    ts: z.number().int(),
    sig: z.string(),
    status: z.enum(['confirmed', 'failed', 'unknown']),
  }),
])
export type LedgerLine = z.infer<typeof Line>
export type SendLine = Extract<LedgerLine, { type: 'send' }>

export class LedgerError extends Error {
  override name = 'LedgerError'
}

/** ~/.horagon-agent, or $HORAGON_AGENT_HOME. */
export function agentHome(): string {
  return process.env.HORAGON_AGENT_HOME ?? join(homedir(), '.horagon-agent')
}

export const ledgerPath = (name: string, home = agentHome()) => join(home, `${name}.ledger.jsonl`)

export const lockPath = (name: string, home = agentHome()) => join(home, `${name}.lock`)

/** Whether a process with this PID is alive (a lock held by a dead one is stale). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: it exists, it is someone else's.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The PID a lock file names, or NaN when it is gone, empty or unreadable. */
function holderOf(path: string): number {
  try {
    return Number.parseInt(readFileSync(path, 'utf8').trim(), 10)
  } catch {
    return Number.NaN
  }
}

/** Test seams: each runs at one step of a stale-lock takeover, to interleave two of them. */
export interface LockSteps {
  /** After a dead holder is read, before its takeover starts. */
  beforeTakeover?: () => void
  /** With the takeover token held, before the lock is read again and moved. */
  duringTakeover?: () => void
}

const BUSY = new Set(['EEXIST', 'EPERM', 'EBUSY', 'EACCES'])

/**
 * Moves aside the lock the dead process `stale` left, so that two processes taking it over at
 * once never both win. Only the process that creates <lock>.takeover-<stale> exclusively may move
 * it; under that token it reads the lock again and moves it only while it still names `stale`, so
 * a lock another process has just taken is never removed. The move is a rename to a name of its
 * own, then that file is deleted. 'moved' and 'gone' mean the lock path is free to create;
 * 'busy' means another process is taking it over or already holds it.
 */
function takeOver(path: string, stale: number, steps: LockSteps): 'moved' | 'gone' | 'busy' {
  const token = `${path}.takeover-${stale}`
  let fd: number
  try {
    fd = openSync(token, 'wx', 0o600)
  } catch (err) {
    if (BUSY.has((err as NodeJS.ErrnoException).code ?? '')) return 'busy'
    throw err
  }
  closeSync(fd)
  try {
    steps.duringTakeover?.()
    const now = holderOf(path)
    if (Number.isNaN(now) && !existsSync(path)) return 'gone'
    if (now !== stale) return 'busy'
    const aside = `${path}.stale-${stale}-${randomBytes(6).toString('hex')}`
    try {
      renameSync(path, aside)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'gone'
      throw err
    }
    try {
      unlinkSync(aside)
    } catch {
      // A leftover under a name no lock uses: harmless.
    }
    return 'moved'
  } finally {
    try {
      unlinkSync(token)
    } catch {
      // Already gone.
    }
  }
}

/**
 * One live process per agent name: the ledger is read once at start, so two live runs of one
 * name would each count only their own sends and could pass the caps together. Takes
 * <name>.lock (created exclusively, holding the PID) or refuses; a lock whose process is gone is
 * taken over (takeOver: atomic, so of two processes taking one stale lock over, exactly one
 * wins). Returns the release, which also runs on exit.
 */
export function lockAgent(path: string, pid = process.pid, steps: LockSteps = {}): () => void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  let fd: number | null = null
  for (let attempt = 0; attempt < 3 && fd === null; attempt++) {
    try {
      fd = openSync(path, 'wx', 0o600)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      const holder = holderOf(path)
      if (Number.isInteger(holder) && holder > 0 && holder !== pid && !alive(holder)) {
        steps.beforeTakeover?.()
        if (takeOver(path, holder, steps) !== 'busy') continue
      } else if (Number.isNaN(holder) && !existsSync(path)) {
        // Released between the create and the read: try again.
        continue
      }
      const now = holderOf(path)
      throw new LedgerError(
        `Another live process holds ${path}${Number.isInteger(now) ? ` (PID ${now})` : ''}. Run one live process per agent name; stop the other one, or delete the file (and any ${basename(path)}.takeover-* beside it) if no process holds it.`,
      )
    }
  }
  if (fd === null) throw new LedgerError(`The lock ${path} could not be taken`)
  writeSync(fd, `${pid}\n`)
  closeSync(fd)
  let held = true
  const release = () => {
    if (!held) return
    held = false
    process.off('exit', release)
    try {
      unlinkSync(path)
    } catch {
      // Already gone.
    }
  }
  process.on('exit', release)
  return release
}

/** One market's swaps as the caps count them. */
export interface MarketTotals {
  /** Raw mUSDC. */
  spentRaw: bigint
  swaps: number
  lastSwapAt: number | null
}

export interface Ledger {
  /** Appends a line; throws when it cannot be written (the send then never happens). */
  append(line: LedgerLine): void
  lines(): readonly LedgerLine[]
}

/** Each send with its newest status. */
export function sendsOf(lines: readonly LedgerLine[]): Array<SendLine & { final: SendStatus }> {
  const bySig = new Map<string, SendLine & { final: SendStatus }>()
  for (const l of lines) {
    if (l.type === 'send') bySig.set(l.sig, { ...l, final: 'sending' })
    else {
      const s = bySig.get(l.sig)
      if (s) s.final = l.status
    }
  }
  return [...bySig.values()]
}

/** A market's swaps that count: all but those seen failing. */
export function marketTotals(lines: readonly LedgerLine[], market: string): MarketTotals {
  let spentRaw = 0n
  let swaps = 0
  let lastSwapAt: number | null = null
  for (const s of sendsOf(lines)) {
    if (s.kind !== 'swap' || s.market !== market || s.final === 'failed') continue
    spentRaw += BigInt(s.amountIn)
    swaps++
    if (lastSwapAt === null || s.ts > lastSwapAt) lastSwapAt = s.ts
  }
  return { spentRaw, swaps, lastSwapAt }
}

/** Parses JSONL text; any bad line throws (a ledger is never half read). */
export function parseLedger(text: string): LedgerLine[] {
  const out: LedgerLine[] = []
  const rows = text.split('\n')
  rows.forEach((row, i) => {
    if (row.trim() === '') return
    let json: unknown
    try {
      json = JSON.parse(row)
    } catch {
      throw new LedgerError(`Ledger line ${i + 1} is not JSON`)
    }
    const parsed = Line.safeParse(json)
    if (!parsed.success) throw new LedgerError(`Ledger line ${i + 1} is not a ledger line`)
    out.push(parsed.data)
  })
  return out
}

/** The ledger file at `path`, loaded once and appended to with every line. */
export function fileLedger(path: string): Ledger {
  let lines: LedgerLine[] = []
  if (existsSync(path)) {
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (err) {
      throw new LedgerError(`The ledger ${path} cannot be read: ${(err as Error).message}`)
    }
    lines = parseLedger(text)
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  return {
    append(line) {
      appendFileSync(path, `${JSON.stringify(Line.parse(line))}\n`, { mode: 0o600 })
      lines.push(line)
    },
    lines: () => lines,
  }
}

/** A ledger held in memory: the dry run's, which keeps its would-be calls for caps and cooldown. */
export function memoryLedger(initial: readonly LedgerLine[] = []): Ledger {
  const lines = [...initial]
  return {
    append(line) {
      lines.push(Line.parse(line))
    },
    lines: () => lines,
  }
}
