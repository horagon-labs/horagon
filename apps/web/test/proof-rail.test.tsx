// First screen, slice 2 "Proof rail" (first-screen spec §5 C2b, C5, §7 W6): the mechanism line and
// an H1 that claims no price move (first-screen v2 S1, R4). Since v2 S10 the counts live in the
// proof line (test/proof-line.test.tsx) and the program ids, in full, on /limits.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID, type RecordResponse } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { HowItWorks } from '../components/chrono/hero'
import { HeroHead } from '../components/first-screen'
import { MECHANISM_LINE, ProofRail } from '../components/proof-rail'
import { game, market } from '../lib/chrono/fixtures'
import { H1_IDLE, H1_OPEN } from '../lib/server/hero'
import { loadRecord, RECORD_TTL_MS } from '../lib/server/initial'
import { nightRows } from '../lib/server/last-night'

const POOLS = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y'
const RESULTS = 'HtDJ3vfx8vtFSmskm2Ks39kBMuDmFZH3H2B173BB9qHF'
/** The ET 11-25 story market (MIN @ OKC), finalized on devnet. */
const STORY = '54WUazC5v1tYQm1kY3dZ1n7cAJ1XYw3t3Yb1H9bL2xQ1'
const TODAY: RecordResponse = { markets: 12, final: 12 }

/** The visible text: tags dropped, entities read. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')

/** The element with `attr`, through its closing tag (no nesting of the same tag inside). */
function part(html: string, attr: string): string {
  const at = html.indexOf(attr)
  expect(at, attr).toBeGreaterThan(-1)
  const open = html.lastIndexOf('<', at)
  const tag = /^<(\w+)/.exec(html.slice(open))?.[1] ?? ''
  const close = html.indexOf(`</${tag}>`, at)
  return html.slice(open, close + tag.length + 3)
}

describe('the mechanism rail (C5; v2 S10: counts to the proof line, ids to /limits)', () => {
  const html = renderToStaticMarkup(<ProofRail />)

  it('reads the program ids from the SDK, the ones the spec names (now in full on /limits)', () => {
    expect(PM_AMM_PROGRAM_ID.toBase58()).toBe(POOLS)
    expect(HORAGON_PROGRAM_ID.toBase58()).toBe(RESULTS)
  })

  it('says how a share pays and why a late call moves the price more, word for word', () => {
    expect(MECHANISM_LINE).toBe(
      'Each share pays 1 mUSDC if its team wins. One pm-AMM pool per game; its liquidity thins toward a fixed end time, so a late call moves the price more.',
    )
    expect(text(part(html, 'data-mechanism'))).toBe(MECHANISM_LINE)
  })

  it('holds no count, no shortened id and no separator that could hang at a line end', () => {
    expect(text(html)).toBe(`${MECHANISM_LINE}How the Horagon model is checked`)
    expect(html).not.toContain('·')
    expect(html).not.toContain('…')
    expect(html).not.toMatch(/\bmarkets? created\b|results? final/)
    expect(html).not.toContain(POOLS.slice(0, 4))
  })

  it('shows from sm up only; below sm the mechanism line is in "How it works"', () => {
    expect(part(html, 'data-proof-rail')).toMatch(/class="[^"]*\bhidden\b[^"]*\bsm:block\b/)
  })

  it('links /study with a plain <a>, a 44 px target, with no Live blue and no style attribute', () => {
    const links = html.match(/<a [^>]*>/g) ?? []
    expect(links).toHaveLength(1)
    expect(links[0]).toContain('href="/study"')
    expect(links[0]).toMatch(/\bmin-h-11\b/)
    expect(html).not.toMatch(/\btext-live\b|\bbg-live\b|\bborder-live\b/)
    expect(html).not.toContain('style=')
  })
})

describe('the hero with the rail (C5 at 375)', () => {
  it('claims no price move, whatever the board holds (R4)', () => {
    for (const [state, h1] of [
      ['later', H1_IDLE],
      ['live', H1_OPEN],
    ] as const) {
      const html = renderToStaticMarkup(<HeroHead state={state} />)
      const got = html.match(/<h1 [^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? ''
      expect(text(got)).toBe(h1)
      expect(html).not.toMatch(/Prices move|every run|buzzer/)
    }
  })

  it('puts the mechanism line after the steps in "How it works" below sm only', () => {
    const html = renderToStaticMarkup(<HowItWorks />)
    const how = part(html, 'data-how')
    const line = part(how, 'data-how-mechanism')
    expect(text(line)).toBe(MECHANISM_LINE)
    expect(line).toMatch(/class="[^"]*\bsm:hidden\b/)
    expect(how.indexOf('data-how-mechanism')).toBeGreaterThan(how.lastIndexOf('<li'))
  })
})

describe('the record loader (§7 W6)', () => {
  it('keeps the counts fresh for 60 s', () => {
    expect(RECORD_TTL_MS).toBe(60_000)
  })

  it('returns the counts, or null when the API fails or is late, and never throws', async () => {
    const ok = { record: vi.fn(async () => TODAY) }
    expect(await loadRecord(ok, 50)).toEqual(TODAY)
    const failing = {
      record: vi.fn(async (): Promise<RecordResponse> => {
        throw new Error('down')
      }),
    }
    expect(await loadRecord(failing, 50)).toBeNull()
    const late = { record: vi.fn(() => new Promise<RecordResponse>(() => {})) }
    expect(await loadRecord(late, 20)).toBeNull()
  })
})

describe('last night names its winner markets (the 375 rail opens one on /verify)', () => {
  it('keeps each row’s winner market address', () => {
    const g = game({
      id: 'nba-401909318',
      status: 'final',
      home: 'OKC',
      away: 'MIN',
      homeScore: 106,
      awayScore: 113,
      period: 4,
      clockSecs: null,
      markets: [market({ pubkey: STORY, status: 'finalized', initialPriceBps: 7_181 })],
    })
    expect(nightRows([g]).rows[0]?.market).toBe(STORY)
  })
})

describe('/ wires the rail (§7 W6)', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8')

  it('awaits no record and renders the mechanism rail under the board (v2 §5.1, §7.2, CLS 0)', () => {
    const page = src('app/page.tsx')
    // The count is the proof line's, peeked in the layout (v2 §5.1): / never waits for /record.
    expect(page).not.toMatch(/initialRecord|peekRecord|record\(/)
    // The first screen leads; the H1 takes no `moved` (R4).
    expect(page).toContain('<FirstScreenFrame')
    expect(page.indexOf('<FirstScreenFrame')).toBeLessThan(page.indexOf('<BoardSlot'))
    // The rail is static text after the board: nothing to wait for, nothing to move above it.
    expect(page).toContain('<ProofRail />')
    expect(page.indexOf('<TonightBoard')).toBeLessThan(page.indexOf('<ProofRail />'))
  })

  it('keeps the rail and the hero server components, so they ship in HTML only', () => {
    for (const f of [
      'components/proof-rail.tsx',
      'components/chrono/hero.tsx',
      'components/first-screen.tsx',
    ]) {
      expect(src(f), f).not.toMatch(/^['"]use client['"]/m)
    }
  })

  it('links with plain <a> only: next/link here added a 3.2 KiB client chunk to /', () => {
    expect(src('components/proof-rail.tsx')).not.toMatch(/from 'next\/link'/)
  })
})
