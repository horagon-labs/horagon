// First screen, slice 2 "Proof rail" (first-screen spec §5 C2b, C5, C6, C6m, §6 rail counts and
// program ids, §7 W6): the mechanism line, both programs linked to the devnet explorer, the real
// counts from GET /record, and an H1 that claims no price move (first-screen v2 S1, R4).

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID, type RecordResponse } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { HowItWorks } from '../components/chrono/hero'
import { HeroHead } from '../components/first-screen'
import { H1_IDLE, H1_OPEN } from '../lib/server/hero'
import { MECHANISM_LINE, ProofRail } from '../components/proof-rail'
import { game, market } from '../lib/chrono/fixtures'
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

describe('the proof rail (C5, C6, C6m)', () => {
  const html = renderToStaticMarkup(<ProofRail record={TODAY} proofMarket={STORY} />)

  it('reads the program ids from the SDK, the ones the spec names', () => {
    expect(PM_AMM_PROGRAM_ID.toBase58()).toBe(POOLS)
    expect(HORAGON_PROGRAM_ID.toBase58()).toBe(RESULTS)
  })

  it('says how a share pays and why a late call moves the price more, word for word', () => {
    expect(MECHANISM_LINE).toBe(
      'Each share pays 1 mUSDC if its team wins. One pm-AMM pool per game; its liquidity thins toward a fixed end time, so a late call moves the price more.',
    )
    expect(text(part(html, 'data-mechanism'))).toBe(MECHANISM_LINE)
  })

  it('names both programs and the real counts on the desktop rail', () => {
    expect(text(part(html, 'data-rail-wide'))).toBe(
      'Pools: pm-AMM GV1F…N16y ↗ · Results: Horagon program HtDJ…9qHF ↗ · 12 markets created · 12 results final on chain · How the Horagon model is checked',
    )
    const devnet = (k: string) => `https://explorer.solana.com/address/${k}?cluster=devnet`
    expect(html).toContain(`href="${devnet(POOLS)}"`)
    expect(html).toContain(`href="${devnet(RESULTS)}"`)
    // Each link carries its program's name, so the two never read as one.
    expect(html).toMatch(
      new RegExp(`href="${devnet(POOLS).replace(/[?.]/g, '\\$&')}"[^>]*>pm-AMM `),
    )
    expect(html).toMatch(
      new RegExp(`href="${devnet(RESULTS).replace(/[?.]/g, '\\$&')}"[^>]*>Horagon program `),
    )
    expect(html).toContain('href="/study"')
  })

  it('folds to one line at 375 that opens the story market on /verify', () => {
    const narrow = part(html, 'data-rail-narrow')
    expect(text(narrow)).toBe('12 markets · 12 results on chain ↗')
    expect(narrow).toContain(`href="/verify/${STORY}"`)
    // One rail per width: the narrow one hides from sm up, the wide one below sm.
    expect(narrow).toMatch(/class="[^"]*\bsm:hidden\b/)
    expect(part(html, 'data-rail-wide')).toMatch(/class="[^"]*\bhidden\b[^"]*\bsm:block\b/)
    expect(part(html, 'data-mechanism')).toMatch(/class="[^"]*\bhidden\b[^"]*\bsm:block\b/)
  })

  it('makes every link a 44 px tap target, in mono 12, with no Live blue and no style attribute', () => {
    const links = html.match(/<a [^>]*>/g) ?? []
    expect(links).toHaveLength(4)
    for (const a of links) expect(a).toMatch(/\bmin-h-11\b/)
    // A flex link drops the space before its arrow: the gap keeps "N16y ↗" apart (slice 2 shots).
    for (const a of links) expect(a).toMatch(/\binline-flex\b[^"]*\bgap-1\b/)
    expect(html).toContain('data-proof-rail')
    expect(part(html, 'data-rail-wide')).toMatch(
      /\bfont-mono\b[^"]*\btext-12\b|\btext-12\b[^"]*\bfont-mono\b/,
    )
    expect(html).not.toMatch(/\btext-live\b|\bbg-live\b|\bborder-live\b/)
    expect(html).not.toContain('style=')
    // The explorer opens in a new tab; the arrow is not read out.
    expect(html.match(/target="_blank" rel="noreferrer"/g)).toHaveLength(2)
    expect(html.match(/<span aria-hidden="true">↗<\/span>/g)).toHaveLength(3)
  })

  it('says 1 market and 1 result in the singular', () => {
    const one = renderToStaticMarkup(
      <ProofRail record={{ markets: 1, final: 1 }} proofMarket={STORY} />,
    )
    expect(text(part(one, 'data-rail-narrow'))).toBe('1 market · 1 result on chain ↗')
    expect(text(part(one, 'data-rail-wide'))).toContain(
      '· 1 market created · 1 result final on chain ·',
    )
    const none = renderToStaticMarkup(
      <ProofRail record={{ markets: 3, final: 0 }} proofMarket={STORY} />,
    )
    expect(text(part(none, 'data-rail-wide'))).toContain(
      '· 3 markets created · 0 results final on chain ·',
    )
  })

  it('links the Horagon program at 375 when there is no story market to open', () => {
    const html = renderToStaticMarkup(<ProofRail record={TODAY} proofMarket={null} />)
    const narrow = part(html, 'data-rail-narrow')
    expect(narrow).toContain(`href="https://explorer.solana.com/address/${RESULTS}?cluster=devnet"`)
    expect(narrow).toContain('target="_blank"')
  })

  it('shows the program links at every width and no count when the counts are unknown or zero', () => {
    for (const record of [null, { markets: 0, final: 0 }]) {
      const html = renderToStaticMarkup(<ProofRail record={record} proofMarket={STORY} />)
      expect(html).not.toContain('data-rail-narrow')
      expect(text(part(html, 'data-rail-wide'))).toBe(
        'Pools: pm-AMM GV1F…N16y ↗ · Results: Horagon program HtDJ…9qHF ↗ · How the Horagon model is checked',
      )
      expect(part(html, 'data-rail-wide')).not.toMatch(/class="[^"]*\bhidden\b/)
      expect(html).not.toMatch(/\bmarkets?\b.*created/)
    }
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
  it('keeps the counts for 60 s', () => {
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

  it('loads the counts beside the board and renders the rail under the board (v2 §7.2, CLS 0)', () => {
    const page = src('app/page.tsx')
    // Every loader starts at once, side by side, the record's among them.
    expect(page).toMatch(/const record = initialRecord\(\)/)
    // The story's market (C6m), the night's lead game without one. The H1 takes no `moved` (R4).
    expect(page).toContain('<FirstScreenFrame')
    expect(page).toContain('proofMarket={story?.game.market ?? night?.rows[0]?.market ?? null}')
    expect(page.indexOf('<FirstScreenFrame')).toBeLessThan(page.indexOf('<BoardSlot'))
    // The rail streams after the board, so its late answer moves nothing above it.
    expect(page.indexOf('<TonightBoard')).toBeLessThan(page.indexOf('<ProofSlot'))
  })

  it('keeps the rail and the hero server components, so the program ids ship in HTML only', () => {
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
