// "Your call" on the result read (first screen v2 §6 item 7, S11a): shown only when the play
// wallet held a position on this market. A win and a loss share one component, one size, one ink
// and one place, and neither gets a share control (the culture rule: none after a loss, and one
// after a win alone would make a loss louder). The holder's ◆ marks land on the face; the
// stranger's context line goes. The wallet is mocked; the market and its record are real.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Position } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resultSlots } from '../components/result-read'
import { VerifyRun } from '../components/verify-run'
import { seedOf, yourCall } from '../lib/result-read'
import { atStatus, DATA, MARKET } from './result-fixtures'

const wallet = vi.hoisted(() => ({ positions: [] as Position[] }))
vi.mock('../components/wallet', () => ({
  useWallet: () => ({
    portfolio: { wallet: 'W', usdcBalance: '0', positions: wallet.positions },
  }),
}))

const NOW = 1_796_035_872

const held = (
  side: 'home' | 'away',
  shares: string,
  cost: string,
  claimable: boolean,
): Position => ({
  market: MARKET,
  gameId: DATA.game.id,
  kind: 'winner',
  side,
  shares,
  costUsdc: cost,
  valueUsdc: side === 'away' ? shares : '0',
  pnlUsdc: '0',
  price: null,
  marketStatus: 'recycled',
  outcome: 'no',
  claimable,
})

function page(positions: Position[], data = DATA) {
  wallet.positions = positions
  return renderToStaticMarkup(
    <VerifyRun market={MARKET} seed={seedOf(data)} slots={resultSlots(data, NOW)} now={NOW} />,
  )
}

/** The opening tag of each "Your call" line. */
const callTags = (html: string) => html.match(/<p [^>]*data-call-line[^>]*>/g) ?? []

describe('Your call: a win and a loss read alike', () => {
  beforeEach(() => {
    wallet.positions = []
  })

  it('says what a win pays and a loss pays, from the real result', () => {
    expect(yourCall([held('away', '120', '40', true)], seedOf(DATA))).toEqual([
      'You called ATL with 120.00 shares. ATL won 87–86, so they pay 120.00 play mUSDC. Claim them on the game page.',
    ])
    expect(yourCall([held('home', '80', '60', false)], seedOf(DATA))).toEqual([
      'You called BOS with 80.00 shares. BOS did not win, so they pay nothing.',
    ])
    // Both sides: one line each, in the same shape.
    expect(
      yourCall([held('away', '120', '40', false), held('home', '80', '60', false)], seedOf(DATA)),
    ).toEqual([
      'You called ATL with 120.00 shares. ATL won 87–86, so they pay 120.00 play mUSDC. Nothing is left to claim from this wallet.',
      'You called BOS with 80.00 shares. BOS did not win, so they pay nothing.',
    ])
    // Before the result is final nothing is promised.
    expect(yourCall([held('away', '5', '2', false)], seedOf(atStatus('proposed')))).toEqual([
      'You called ATL with 5.00 shares. Nothing is paid until the result is final on chain.',
    ])
  })

  it('renders a win and a loss with identical classes in the same place, and no share control', () => {
    const win = page([held('away', '120', '40', true)])
    const loss = page([held('home', '80', '60', false)])
    expect(callTags(win)).toHaveLength(1)
    expect(callTags(loss)).toHaveLength(1)
    expect(callTags(win)).toEqual(callTags(loss))
    // The section sits at the same place: right after the movement, before the check.
    for (const html of [win, loss]) {
      const at = (marker: string) => html.indexOf(marker)
      expect(at('data-movement')).toBeLessThan(at('data-your-call'))
      expect(at('data-your-call')).toBeLessThan(at('data-check-it'))
      // No control anywhere on the page offers to share ("shares" in a sentence is a count).
      const controls = html.match(/<(button|a)\b[^>]*>.*?<\/\1>/g) ?? []
      expect(controls.length).toBeGreaterThan(3)
      for (const c of controls) expect(c).not.toMatch(/\bshare\b|post it|tell a friend/i)
    }
    // The island has no share path at all.
    const src = readFileSync(
      join(import.meta.dirname, '..', 'components', 'verify-run.tsx'),
      'utf8',
    )
    expect(src).not.toMatch(/navigator\.share|ShareButton|share-button/)
  })

  it('draws the holder ◆ at the average entry on the face, and drops the stranger line', () => {
    const holder = page([held('away', '120', '40', true)])
    expect(holder).toContain('data-entry-marks="1"')
    // 40 for 120 shares of ATL: an average of 1/3 on the ATL face.
    expect(holder).toContain('data-entry="0.333"')
    expect(holder).toContain('data-context-slot="holder"')
    const stranger = page([])
    expect(stranger).not.toContain('data-your-call')
    expect(stranger).not.toContain('data-entry-marks')
    expect(stranger).toContain('data-context-slot="stranger"')
  })

  it('swaps the words under the H1 in one fixed slot, never adding or removing a line (CLS 0)', () => {
    /** The slot's markup with its layers' visibility; same layers in the same cell for both. */
    const slot = (html: string) => {
      const at = html.indexOf('data-context-slot')
      const end = html.indexOf('</header>', at)
      return html.slice(html.lastIndexOf('<div', at), end)
    }
    const layers = (html: string) =>
      (slot(html).match(/<(div|p) class="col-start-1 row-start-1[^"]*"[^>]*>/g) ?? []).map((t) => ({
        hidden: / invisible/.test(t) && /aria-hidden="true"/.test(t),
        holder: t.includes('data-holder-line'),
      }))
    const holder = page([held('away', '120', '40', true)])
    const stranger = page([])
    // Both pages hold both layers, stacked in one grid cell: the slot's height is the taller
    // layer's, whoever reads, so the portfolio landing after the first paint moves nothing.
    expect(layers(stranger)).toEqual([
      { hidden: false, holder: false },
      { hidden: true, holder: true },
    ])
    expect(layers(holder)).toEqual([
      { hidden: true, holder: false },
      { hidden: false, holder: true },
    ])
    expect(slot(stranger)).toContain('data-result-context')
    expect(slot(holder)).toContain('data-result-context')
    // The words differ; the box does not.
    expect(
      slot(holder).replace(/ invisible| ?aria-hidden="true"|"(holder|stranger)"/g, ''),
    ).toEqual(slot(stranger).replace(/ invisible| ?aria-hidden="true"|"(holder|stranger)"/g, ''))
  })
})
