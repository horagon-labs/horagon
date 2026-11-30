// The proof line (first screen v2 §5.1, R28, S10): one line on every page that says what is on
// chain, never "N of M", never longer than 36 characters at 375, with a cold variant when the
// record is absent or failing. The record is peeked, never awaited, so a /record that is down or
// hangs adds nothing to any route's time to first byte: the stub tests below hold the loader
// failing and never answering, and every peek still returns at once.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProofLine } from '../components/proof-line'
import { CHECK_LINK, LIMITS_LINK, proofLineCopy, proofLineText } from '../lib/proof-line'
import { peekRecord, warmRecord } from '../lib/server/api'
import { loadRecord, RECORD_FAIL_MS, RECORD_STALE_MS, RECORD_TTL_MS } from '../lib/server/initial'
import { peekCache } from '../lib/server/peek'

vi.mock('../lib/server/initial', async (actual) => ({
  ...(await actual<typeof import('../lib/server/initial')>()),
  loadRecord: vi.fn(),
}))

const WEB = join(import.meta.dirname, '..')
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'")

describe('the proof line copy (§5.1)', () => {
  it('fits 36 characters in the narrow variant for every count up to 9,999 (decades of game nights)', () => {
    for (const final of [1, 2, 9, 10, 99, 100, 999, 1_000, 9_999]) {
      const narrow = proofLineText(proofLineCopy({ markets: final + 3, final }), 'narrow')
      expect(narrow.length, narrow).toBeLessThanOrEqual(36)
    }
    expect(proofLineText(proofLineCopy(null), 'narrow').length).toBeLessThanOrEqual(36)
  })

  it('never says "N of M": the markets count never appears beside the finals', () => {
    for (const record of [
      { markets: 40, final: 12 },
      { markets: 1, final: 1 },
      { markets: 0, final: 0 },
      null,
    ]) {
      const c = proofLineCopy(record)
      for (const v of ['wide', 'narrow'] as const) {
        const t = proofLineText(c, v)
        expect(t, t).not.toMatch(/\bof\b/)
        expect(t, t).not.toContain('40')
      }
    }
  })

  it('counts the results final on chain, singular for one', () => {
    const c = proofLineCopy({ markets: 14, final: 12 })
    expect(c.cold).toBe(false)
    expect(proofLineText(c, 'wide')).toBe(
      `12 results final on chain, each with its evidence hash · ${CHECK_LINK} · ${LIMITS_LINK}`,
    )
    expect(proofLineText(c, 'narrow')).toBe(`12 results final on chain · ${LIMITS_LINK}`)
    expect(proofLineCopy({ markets: 1, final: 1 }).wide.claim).toBe(
      '1 result final on chain, with its evidence hash',
    )
  })

  it('goes cold, with no universal claim, when the record is absent or has no final', () => {
    for (const record of [null, { markets: 3, final: 0 }]) {
      const c = proofLineCopy(record)
      expect(c.cold).toBe(true)
      expect(proofLineText(c, 'wide')).toBe(
        `Each result on chain carries its evidence hash · ${CHECK_LINK} · ${LIMITS_LINK}`,
      )
      expect(proofLineText(c, 'narrow')).toBe(`Check a result on chain · ${LIMITS_LINK}`)
    }
  })
})

describe('<ProofLine> (§5.1)', () => {
  it('holds both variants, CSS picks one at md, and every separator has words after it', () => {
    const html = renderToStaticMarkup(<ProofLine record={{ markets: 14, final: 12 }} />)
    expect(html).toMatch(/^<aside aria-label="Proof" class="h-6 overflow-clip [^"]*"/)
    expect(html).toContain('data-proof-line="count"')
    expect(html).toMatch(/<p class="hidden md:block" data-variant="wide">/)
    expect(html).toMatch(/<p class="md:hidden" data-variant="narrow">/)
    const wide = /data-variant="wide">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
    expect(text(wide).trim()).toBe(
      '12 results final on chain, each with its evidence hash · check one · limits',
    )
    // The slice-1 fault: "Pools … ↗ ·" with nothing after the dot.
    expect(text(html)).not.toMatch(/·\s*$/)
    expect(text(html)).not.toMatch(/·\s*·/)
  })

  it('links /verify and /limits with plain <a>, ink and underlined, never brass', () => {
    const html = renderToStaticMarkup(<ProofLine record={null} />)
    expect(html).toContain('data-proof-line="cold"')
    const links = html.match(/<a [^>]*>/g) ?? []
    expect(links.map((a) => /href="([^"]+)"/.exec(a)?.[1])).toEqual([
      '/verify',
      '/limits',
      '/verify',
      '/limits',
    ])
    for (const a of links) expect(a).toMatch(/text-ink underline/)
    expect(html).not.toContain('brass')
    expect(html).toContain('ledger')
  })

  it('sits in the root layout above the sticky header, peeked and never awaited', () => {
    const layout = readFileSync(join(WEB, 'app', 'layout.tsx'), 'utf8')
    expect(layout).toContain('<ProofLine record={peekRecord()} />')
    expect(layout).not.toMatch(/await\s+peekRecord/)
    expect(layout.indexOf('<ProofLine')).toBeLessThan(layout.indexOf('<header'))
    expect(readFileSync(join(WEB, 'instrumentation.ts'), 'utf8')).toContain('void warmRecord()')
  })
})

describe('peekCache (R28): fresh 60 s, stale up to 10 min, a failure remembered 30 s', () => {
  it('keeps the spec numbers', () => {
    expect(RECORD_TTL_MS).toBe(60_000)
    expect(RECORD_STALE_MS).toBe(600_000)
    expect(RECORD_FAIL_MS).toBe(30_000)
  })

  const setup = () => {
    let now = 0
    let answer: () => Promise<{ n: number } | null> = async () => ({ n: 1 })
    const load = vi.fn(() => answer())
    const cache = peekCache(load, {
      freshMs: 60_000,
      staleMs: 600_000,
      failMs: 30_000,
      nowMs: () => now,
    })
    return {
      cache,
      load,
      at: (t: number) => {
        now = t
      },
      answer: (f: typeof answer) => {
        answer = f
      },
    }
  }

  it('answers null when cold, loads in the background, then serves the value', async () => {
    const s = setup()
    expect(s.cache.peek()).toBeNull()
    expect(s.load).toHaveBeenCalledTimes(1)
    await s.cache.warm()
    expect(s.cache.peek()).toEqual({ n: 1 })
    s.at(59_999)
    expect(s.cache.peek()).toEqual({ n: 1 })
    expect(s.load).toHaveBeenCalledTimes(1)
  })

  it('serves a stale value while it reloads, and drops it after 10 min', async () => {
    const s = setup()
    await s.cache.warm()
    s.answer(() => new Promise(() => {}))
    s.at(60_000)
    expect(s.cache.peek()).toEqual({ n: 1 })
    expect(s.load).toHaveBeenCalledTimes(2)
    s.at(599_999)
    expect(s.cache.peek()).toEqual({ n: 1 })
    s.at(600_000)
    expect(s.cache.peek()).toBeNull()
    // One load in flight at a time, however many peeks.
    expect(s.load).toHaveBeenCalledTimes(2)
  })

  it('remembers a failed or empty load for 30 s, then asks again', async () => {
    const s = setup()
    s.answer(async () => {
      throw new Error('down')
    })
    await s.cache.warm()
    for (const t of [1, 10_000, 29_999]) {
      s.at(t)
      expect(s.cache.peek()).toBeNull()
    }
    expect(s.load).toHaveBeenCalledTimes(1)
    s.answer(async () => null)
    s.at(30_000)
    expect(s.cache.peek()).toBeNull()
    expect(s.load).toHaveBeenCalledTimes(2)
    await s.cache.warm()
    s.at(59_999)
    s.cache.peek()
    expect(s.load).toHaveBeenCalledTimes(2)
  })
})

describe('/record down adds nothing to a route (the failing stub, §5.1)', () => {
  const load = loadRecord as unknown as Mock
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => {
    vi.useRealTimers()
    load.mockReset()
  })

  it('peeks in well under a millisecond while /record hangs, then while it fails', async () => {
    vi.setSystemTime(new Date('2026-11-30T00:00:00Z'))
    load.mockImplementation(() => new Promise(() => {}))
    const started = performance.now()
    for (let i = 0; i < 1_000; i++) expect(peekRecord()).toBeNull()
    const perPeek = (performance.now() - started) / 1_000
    expect(perPeek).toBeLessThan(1)
    expect(load).toHaveBeenCalledTimes(1)

    // The hanging read never settles; a new process's read fails at once.
    load.mockReset()
    load.mockRejectedValue(new Error('ECONNREFUSED'))
    vi.setSystemTime(new Date('2026-11-30T01:00:00Z'))
    const fresh = peekCache(load, { freshMs: 60_000, staleMs: 600_000, failMs: 30_000 })
    await fresh.warm()
    const t0 = performance.now()
    for (let i = 0; i < 1_000; i++) expect(fresh.peek()).toBeNull()
    expect((performance.now() - t0) / 1_000).toBeLessThan(1)
    // Negative caching: one failed read, then no new one for 30 s.
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('warms once at start, without blocking a request', async () => {
    expect(typeof warmRecord).toBe('function')
    const layout = readFileSync(join(WEB, 'app', 'layout.tsx'), 'utf8')
    expect(layout).not.toContain('warmRecord')
  })
})
