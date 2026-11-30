// The receipt's words and its Raw record (first screen v2 §3.5, S6): the ET · UTC time line, its
// slot fallback when the chain has no block time, the "about" that goes once the fill is seen,
// and the signature in full in groups of 4. The phase words never say what only a confirmed
// status may say.
import { parseAmount } from '@horagon/sdk/amount'
import { HORAGON_ERROR_CODES } from '@horagon/sdk/errors'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  LandedFailedBox,
  limitsAnchor,
  ReceiptCard,
  UnsureCard,
} from '../components/chrono/call-result'
import { idGroups, LongId } from '../components/long-id'
import {
  failedTitle,
  phaseLine,
  phaseSpoken,
  recordedHeading,
  recordingLine,
  unsureTitle,
} from '../lib/chrono/call-words'
import { quote } from '../lib/chrono/fixtures'
import {
  etUtcTime,
  type Receipt,
  receiptLedger,
  receiptNext,
  receiptSummary,
  receiptTime,
  recordedLine,
  tenths,
} from '../lib/receipt'
import type { TradeStage } from '../lib/trade-shared'

/** A real 88-character base58 signature shape (64 bytes), as the explorer prints it. */
const SIG =
  '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'

// 2026-11-27 01:12:09 UTC is 8:12:09 PM on Nov 26 in New York (EST, UTC-5).
const TS = Date.UTC(2026, 10, 27, 1, 12, 9) / 1000

const receipt = (over: Partial<Receipt> = {}): Receipt => ({
  signature: SIG,
  status: 'confirmed',
  slot: 412_345_678,
  blockTime: TS,
  action: 'buy',
  side: 'home',
  team: 'CLE',
  amount: '25',
  quote: quote(),
  exact: null,
  afterMs: 2_440,
  at: 0,
  ...over,
})

describe('the receipt time line (§3.5)', () => {
  it('reads the chain time in ET and UTC, with seconds', () => {
    expect(etUtcTime(TS)).toBe('8:12:09 PM ET · 01:12:09 UTC')
    // A summer time: EDT is UTC-4.
    expect(etUtcTime(Date.UTC(2026, 6, 4, 0, 0, 5) / 1000)).toBe('8:00:05 PM ET · 00:00:05 UTC')
  })

  it('counts tenths of a second from the release, never below 0', () => {
    expect(tenths(2_440)).toBe('2.4 s')
    expect(tenths(2_460)).toBe('2.5 s')
    expect(tenths(-5)).toBe('0.0 s')
    expect(tenths(Number.NaN)).toBe('0.0 s')
  })

  it('says when, then how long after the release', () => {
    expect(receiptTime(receipt())).toBe(
      'Recorded 8:12:09 PM ET · 01:12:09 UTC · 2.4 s after you released',
    )
  })

  it('gives the slot when the chain has no block time yet (blockTime null)', () => {
    expect(receiptTime(receipt({ blockTime: null }))).toBe(
      'Recorded at slot 412,345,678 · 2.4 s after you released',
    )
    expect(receiptTime(receipt({ blockTime: null, slot: null }))).toBe(
      'Recorded · 2.4 s after you released',
    )
  })
})

describe('LongId grouping (§8.4)', () => {
  it('cuts a signature into 22 groups of 4 that join back to it', () => {
    const groups = idGroups(SIG)
    expect(SIG).toHaveLength(88)
    expect(groups).toHaveLength(22)
    expect(groups.every((g) => g.length === 4)).toBe(true)
    expect(groups.join('')).toBe(SIG)
    // An 87-character signature: the last group is short, nothing is lost.
    const short = SIG.slice(0, 87)
    expect(idGroups(short)).toHaveLength(22)
    expect(idGroups(short).at(-1)).toHaveLength(3)
    expect(idGroups(short).join('')).toBe(short)
  })

  it('draws the groups aria-hidden, with one full copy for a screen reader', () => {
    const html = renderToStaticMarkup(<LongId value={SIG} label="Signature" />)
    expect(html).toContain(`<p class="sr-only">${SIG}</p>`)
    expect(html).toMatch(/<p aria-hidden="true"[^>]*data-groups="true">/)
    expect(html.match(/<span class="mr-\[0\.5ch\] inline-block">/g)).toHaveLength(22)
    expect(html).not.toContain('…')
  })
})

describe('the receipt words (§3.5)', () => {
  it('says "about" until the fill is seen, and the price after is always the quote\'s', () => {
    const q = quote()
    expect(receiptSummary(receipt())).toBe(
      `You called CLE with 25.00 play mUSDC at about 78%. The price after your call: about 79%.`,
    )
    expect(q.avgPrice).toBeCloseTo(0.78, 2)
    // 25 mUSDC for 31.25 shares: exactly 80% a share, no "about" on the fill.
    const exact = parseAmount('31.25')
    expect(receiptSummary(receipt({ exact }))).toBe(
      'You called CLE with 25.00 play mUSDC at 80%. The price after your call: about 79%.',
    )
    expect(receiptLedger(receipt())).toBe(`Pays about ${'31.50'} play mUSDC if CLE wins.`)
    expect(receiptLedger(receipt({ exact }))).toBe('Pays 31.25 play mUSDC if CLE wins.')
  })

  it('names the away side by its own price', () => {
    const q = quote()
    const s = receiptSummary(receipt({ side: 'away', team: 'MEM' }))
    expect(s).toContain(
      `The price after your call: about ${Math.round((1 - q.priceAfter) * 100)}%.`,
    )
  })

  it('words a sale as a sale', () => {
    const r = receipt({ action: 'sell', amount: '12.5' })
    expect(receiptSummary(r)).toBe(
      'You sold 12.50 shares of CLE for about 31.50 play mUSDC. The price after your sale: about 79%.',
    )
    expect(receiptLedger(r)).toBeNull()
    expect(receiptNext(r)).toBeNull()
    expect(recordedHeading('sale')).toBe('Sale recorded')
  })

  it('points at the ◆ only once the fill is seen (the dial draws it from the portfolio)', () => {
    expect(receiptNext(receipt())).toEqual({
      entry: false,
      text: 'You can sell before trading stops, or keep it for the result.',
    })
    expect(receiptNext(receipt({ exact: 1n }))?.entry).toBe(true)
  })

  it('gives the line under the Pusher when the sheet was closed', () => {
    expect(recordedLine(receipt())).toBe('Your call on CLE is recorded')
  })
})

describe('the receipt card (§3.5)', () => {
  it('has a focusable heading, the face, the time, the explorer link and the Raw record', () => {
    const html = renderToStaticMarkup(<ReceiptCard receipt={receipt()} takeFocus={() => false} />)
    expect(html).toContain(`tabindex="-1"`)
    expect(html).toMatch(/<h3[^>]*>Call recorded<\/h3>/)
    expect(html).toContain('On Solana devnet · play money')
    expect(html).toContain('data-receipt-face="true"')
    expect(html).toContain('Recorded 8:12:09 PM ET · 01:12:09 UTC · 2.4 s after you released')
    expect(html).toContain(`href="https://explorer.solana.com/tx/${SIG}?cluster=devnet"`)
    expect(html).toContain('View on explorer')
    expect(html).toMatch(/<summary[^>]*>Raw record<\/summary>/)
    expect(html).not.toContain('Technical details')
    expect(html).toContain(`<p class="sr-only">${SIG}</p>`)
    // The Raw record is one list: each value under its name, the slot grouped as the time line.
    expect(html).toMatch(/<dt[^>]*>Signature<\/dt><dd[^>]*><div[^>]*data-long-id="[^"]+"/)
    expect(html).toMatch(/<dt[^>]*>Slot<\/dt><dd[^>]*>412,345,678<\/dd>/)
    expect(html).toMatch(/<dt[^>]*>Status<\/dt><dd[^>]*>confirmed<\/dd>/)
    // The face: the price before hollow, after solid, the ◆ at the fill.
    expect(html).toContain('data-meaning="receipt-before"')
    expect(html).toContain('data-meaning="receipt-after"')
    expect(html).toContain('data-meaning="entry"')
    // No rim at 64 px (§2.4): a paper sheet sets the face apart from the white card.
    expect(html).toMatch(/<circle[^>]*class="fill-surface"[^>]*data-sheet/)
    expect(html).not.toContain('data-rim')
    // No typed glyph: the ◆ and the arrow are paths.
    expect(html).not.toMatch(/[◆▲→↗]/)
  })

  it('says the call may still land, with its explorer link, and never that it was recorded', () => {
    const html = renderToStaticMarkup(<UnsureCard signature={SIG} action="buy" />)
    expect(html).toContain('Your call may still land')
    expect(html).toContain('Solana devnet has not answered in 60 s.')
    expect(html).toContain('Do not call again for about 90 s, until it expires;')
    expect(html).not.toMatch(/recorded|on chain|You called/i)
    expect(html).not.toContain('role="alert"')
  })
})

describe('landed and failed (§10.1)', () => {
  const box = (walletPaidFee: boolean, hint?: string, code = 'PROGRAM_ERROR') =>
    renderToStaticMarkup(
      <LandedFailedBox
        landed={{ signature: SIG, walletPaidFee }}
        action="buy"
        code={code}
        reason="The program refused the swap"
        hint={hint}
      />,
    )

  it('says nothing left the wallet only when the sponsor paid the fee', () => {
    expect(box(false)).toContain('Nothing left your wallet.')
    expect(box(true)).not.toContain('Nothing left your wallet')
  })

  it('is an alert with the code, the reason and the explorer, and no receipt word', () => {
    const html = box(false)
    expect(html).toContain('role="alert"')
    expect(html).toContain('PROGRAM_ERROR · The program refused the swap')
    expect(html).toContain(`href="https://explorer.solana.com/tx/${SIG}?cluster=devnet"`)
    expect(html).not.toMatch(/recorded|on chain|You called/i)
  })

  it("says what to do with the API's hint, apart from the code and the reason", () => {
    const html = box(true, 'Get a new quote and call again.')
    expect(html).toMatch(/<p[^>]*data-landed-hint[^>]*>Get a new quote and call again\.<\/p>/)
    // Title, what happened, what to do, then the machine's words.
    const order = [
      'Your call did not go through',
      'It reached Solana devnet and failed there.',
      'Get a new quote and call again.',
      'PROGRAM_ERROR · The program refused the swap',
    ].map((t) => html.indexOf(t))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // Slippage says what happened in the spec's words, and the hint still says what to do.
    const slip = box(true, 'Get a new quote and call again.', 'SLIPPAGE_EXCEEDED')
    expect(slip).toContain('The price moved more than 2% before it landed.')
    expect(slip).toContain('Get a new quote and call again.')
    // No hint from the API: no empty line.
    expect(box(true)).not.toContain('data-landed-hint')
  })

  it('links to its code on /limits, and only for a code /limits lists', () => {
    expect(box(true, undefined, 'SLIPPAGE_EXCEEDED')).toMatch(
      /<a href="\/limits#error-SLIPPAGE_EXCEEDED"[^>]*data-landed-limits[^>]*>What this error means<\/a>/,
    )
    expect(box(true, undefined, 'PROGRAM_ERROR')).toContain('href="/limits#error-PROGRAM_ERROR"')
    // A code the API never sends has no entry: no link that lands nowhere.
    expect(box(true, undefined, 'SOMETHING_NEW')).not.toContain('data-landed-limits')
    expect(limitsAnchor('SOMETHING_NEW')).toBeNull()
    // Every API code has its anchor (/limits renders them: test/limits.test.tsx).
    for (const code of HORAGON_ERROR_CODES) expect(limitsAnchor(code)).toBe(`error-${code}`)
  })
})

describe('the phase words never run ahead of the chain (§3.3)', () => {
  const stages: TradeStage[] = ['building', 'signing', 'submitting', 'confirming', 'requoting']
  const RECEIPT_WORDS = /recorded|call recorded|you called|on chain|confirmed|\bsent\b|done/i

  it('reads each phase in order, for a call and a sale', () => {
    expect(phaseLine('building', 'call')).toBe('Preparing your call…')
    expect(phaseLine('signing', 'call')).toBe('Signing with your play wallet…')
    expect(phaseLine('submitting', 'call')).toBe('Sending your call…')
    expect(recordingLine('call', 3.9)).toBe('Recording your call · 3 s')
    expect(recordingLine('call', -1)).toBe('Recording your call · 0 s')
    expect(phaseLine('requoting', 'call')).toBe('The price moved · getting a new quote…')
    expect(phaseLine('submitting', 'sale')).toBe('Sending your sale…')
  })

  it('never says recorded, sent, confirmed or on chain before the receipt', () => {
    for (const noun of ['call', 'sale'] as const) {
      for (const s of stages) {
        expect(phaseSpoken(s, noun)).not.toMatch(RECEIPT_WORDS)
        if (s !== 'confirming') expect(phaseLine(s, noun)).not.toMatch(RECEIPT_WORDS)
      }
      expect(recordingLine(noun, 12)).not.toMatch(RECEIPT_WORDS)
      expect(unsureTitle(noun)).not.toMatch(RECEIPT_WORDS)
      expect(failedTitle(noun)).not.toMatch(RECEIPT_WORDS)
    }
    // Signing takes milliseconds: it is not announced (the region keeps "Preparing").
    expect(phaseSpoken('signing', 'call')).toBe(phaseSpoken('building', 'call'))
  })
})
