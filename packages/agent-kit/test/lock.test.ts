// The one-live-process lock: a stale lock (its process gone) is taken over atomically, so of two
// processes taking one stale lock over at the same moment exactly one wins. Two interleavings are
// forced in process through the takeover's test seams; then real processes race for it.
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LedgerError, lockAgent, lockPath } from '../src/ledger'

const KIT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A PID whose process has exited. */
function deadPid(): number {
  const r = spawnSync(process.execPath, ['-e', ''])
  return r.pid as number
}

function staleLock(): { path: string; dead: number } {
  const home = mkdtempSync(join(tmpdir(), 'horagon-lock-'))
  const path = lockPath('race', home)
  const dead = deadPid()
  writeFileSync(path, `${dead}\n`)
  return { path, dead }
}

const holder = (path: string) => Number.parseInt(readFileSync(path, 'utf8').trim(), 10)

describe('stale lock takeover', () => {
  // Two live PIDs that are not each other: this process and its parent.
  const A = process.ppid
  const B = process.pid

  it('takes over a stale lock and leaves no takeover token or moved file behind', () => {
    const { path } = staleLock()
    const release = lockAgent(path, B)
    expect(holder(path)).toBe(B)
    expect(readdirSync(dirname(path))).toEqual(['race.lock'])
    release()
    expect(existsSync(path)).toBe(false)
  })

  it('a takeover that read the dead holder before another finished refuses: one winner', () => {
    const { path } = staleLock()
    let releaseB: (() => void) | null = null
    // A reads the dead holder; B then runs its whole takeover; A goes on with what it read.
    expect(() =>
      lockAgent(path, A, {
        beforeTakeover: () => {
          releaseB = lockAgent(path, B)
        },
      }),
    ).toThrow(LedgerError)
    expect(releaseB).not.toBeNull()
    expect(holder(path)).toBe(B)
    expect(readdirSync(dirname(path))).toEqual(['race.lock'])
  })

  it('a takeover that starts while another holds the token refuses: one winner', () => {
    const { path } = staleLock()
    let refused: unknown = null
    const release = lockAgent(path, A, {
      duringTakeover: () => {
        try {
          lockAgent(path, B)
        } catch (err) {
          refused = err
        }
      },
    })
    expect(refused).toBeInstanceOf(LedgerError)
    expect(holder(path)).toBe(A)
    release()
  })

  /** `n` processes wait at one barrier, then all take the same stale lock at once. */
  async function race(n: number): Promise<string[]> {
    const { path } = staleLock()
    const dir = dirname(path)
    const go = join(dir, 'go')
    const script = join(dir, 'child.mjs')
    writeFileSync(
      script,
      [
        `import { existsSync } from 'node:fs'`,
        `const { lockAgent } = await import(${JSON.stringify(pathToFileURL(join(KIT, 'src', 'ledger.ts')).href)})`,
        `process.stdout.write('ready\\n')`,
        `while (!existsSync(${JSON.stringify(go)})) await new Promise((r) => setTimeout(r, 1))`,
        `let out`,
        `try { lockAgent(${JSON.stringify(path)}); out = 'won' } catch (e) { out = e.name === 'LedgerError' ? 'refused' : 'error ' + e.message }`,
        `process.stdout.write(out + '\\n')`,
        `process.stdin.resume()`,
        `process.stdin.on('end', () => process.exit(0))`,
      ].join('\n'),
    )
    const children: ChildProcessWithoutNullStreams[] = []
    const lines = (c: ChildProcessWithoutNullStreams) => {
      const got: string[] = []
      let buf = ''
      c.stdout.on('data', (d: Buffer) => {
        buf += d.toString('utf8')
        const parts = buf.split('\n')
        buf = parts.pop() ?? ''
        got.push(...parts.map((p) => p.trim()).filter(Boolean))
      })
      return got
    }
    const outs: string[][] = []
    for (let i = 0; i < n; i++) {
      const c = spawn(process.execPath, ['--import', 'tsx', script], { cwd: KIT })
      children.push(c)
      outs.push(lines(c))
    }
    const until = async (ok: () => boolean) => {
      const end = Date.now() + 60_000
      while (!ok()) {
        if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(outs)}`)
        await new Promise((r) => setTimeout(r, 10))
      }
    }
    try {
      await until(() => outs.every((o) => o.includes('ready')))
      writeFileSync(go, '')
      await until(() => outs.every((o) => o.length >= 2))
      return outs.map((o) => o[1] as string)
    } finally {
      // Every result is in before any child exits, so no winner releases the lock early.
      for (const c of children) c.stdin.end()
      await Promise.all(
        children.map((c) =>
          c.exitCode === null ? new Promise((r) => c.once('exit', r)) : Promise.resolve(),
        ),
      )
    }
  }

  it('two processes take one stale lock over at the same moment: exactly one wins', async () => {
    const results = await race(2)
    expect(results.sort()).toEqual(['refused', 'won'])
  }, 120_000)

  it('six processes race for one stale lock: exactly one wins', async () => {
    const results = await race(6)
    expect(results.filter((r) => r === 'won')).toHaveLength(1)
    expect(results.filter((r) => r === 'refused')).toHaveLength(5)
  }, 120_000)
})
