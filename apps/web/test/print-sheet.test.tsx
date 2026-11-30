// The result read on paper (first screen v2 §6 "Print", S11b): the sheet's words, and the code.
// The code is drawn by the server (lib/server/qr.ts) as one path; here that path is painted back
// into pixels, module by module, and jsQR must read the exact address out of it. The browser's
// own paint of it, and the PDF, are checked in test/e2e/print.spec.ts.
import jsQR from 'jsqr'
import { renderToStaticMarkup } from 'react-dom/server'
import { encode } from 'uqr'
import { describe, expect, it } from 'vitest'
import { ResultQr } from '../components/result-qr'
import {
  NOT_CHECKED,
  printedLine,
  printStatus,
  printStatusText,
  rpcHost,
  verifyHref,
} from '../lib/print-sheet'
import type { RunRead } from '../lib/result-read'
import { QUIET_ZONE, qrDrawing } from '../lib/server/qr'
import { MARKET } from './result-fixtures'

const HREF = `https://www.horagon.xyz/verify/${MARKET}`

/** The path's runs ("M4 4h7v1h-7z") painted at `scale` px a module: dark on a white sheet. */
function paint(d: string, size: number, scale = 6) {
  const w = size * scale
  const data = new Uint8ClampedArray(w * w * 4).fill(255)
  const runs = [...d.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)]
  // Every byte of the path is a run of this exact shape: nothing else is drawn.
  expect(runs.map((r) => r[0]).join('')).toBe(d)
  for (const [, xs, ys, ws, back] of runs) {
    const [x0, y0, len] = [Number(xs), Number(ys), Number(ws)]
    expect(Number(back)).toBe(len)
    for (let y = y0 * scale; y < (y0 + 1) * scale; y++) {
      for (let x = x0 * scale; x < (x0 + len) * scale; x++) {
        const i = (y * w + x) * 4
        data[i] = 0x17
        data[i + 1] = 0x19
        data[i + 2] = 0x1d
      }
    }
  }
  return { data, width: w, height: w }
}

describe('the server QR code', () => {
  it('reads back as the exact address (jsQR), at ECC M with a 4-module quiet zone', () => {
    const { size, d } = qrDrawing(HREF)
    const img = paint(d, size)
    const read = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })
    expect(read?.data).toBe(HREF)
    // The same modules uqr encodes at ECC M with that border: nothing lost in the path.
    const qr = encode(HREF, { ecc: 'M', border: QUIET_ZONE })
    expect(size).toBe(qr.size)
    const dark = qr.data.flat().filter(Boolean).length
    const painted = [...d.matchAll(/h(\d+)v1/g)].reduce((s, m) => s + Number(m[1]), 0)
    expect(painted).toBe(dark)
    // The quiet zone: no dark module in the outer 4 rows and columns.
    for (const [, x, y, w] of d.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
      expect(Number(x)).toBeGreaterThanOrEqual(QUIET_ZONE)
      expect(Number(y)).toBeGreaterThanOrEqual(QUIET_ZONE)
      expect(Number(x) + Number(w)).toBeLessThanOrEqual(size - QUIET_ZONE)
      expect(Number(y)).toBeLessThan(size - QUIET_ZONE)
    }
    // ECC M: a lower level would fit this address in fewer modules, a higher one in more.
    expect(encode(HREF, { ecc: 'L', border: QUIET_ZONE }).size).toBeLessThanOrEqual(size)
    expect(encode(HREF, { ecc: 'H', border: QUIET_ZONE }).size).toBeGreaterThan(size)
  })

  it('draws 30 mm square, ink on white, with the full address under it', () => {
    const html = renderToStaticMarkup(<ResultQr href={HREF} />)
    const { size, d } = qrDrawing(HREF)
    expect(html).toContain(`viewBox="0 0 ${size} ${size}"`)
    expect(html).toContain('class="block h-[30mm] w-[30mm]"')
    expect(html).toContain(
      `<rect width="${size}" height="${size}" class="fill-surface-raised"></rect>`,
    )
    expect(html).toContain(`<path d="${d}" class="fill-ink"></path>`)
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="QR code of this page&#x27;s address"')
    expect(html).toMatch(new RegExp(`<figcaption [^>]*data-qr-url="true">${HREF}</figcaption>`))
    // No image request and no script: a path in the page's own HTML.
    expect(html).not.toMatch(/<img|<script|href=|xlink/)
  })
})

describe("the sheet's words", () => {
  const read = (r: Partial<RunRead>): RunRead => ({
    run: 'not-run',
    verdict: 'unchecked',
    passed: 0,
    failure: null,
    stopped: null,
    ...r,
  })
  const HOST = 'api.devnet.solana.com'
  const status = (r: RunRead, total: number, host: string, failedAt: number | null) =>
    printStatusText(printStatus(r, total, host, failedAt))

  it('says "checked" only after a run that matched', () => {
    expect(status(read({ run: 'done', verdict: 'match', passed: 7 }), 7, HOST, null)).toBe(
      'Checked in this browser against api.devnet.solana.com: 7 of 7.',
    )
    for (const run of ['not-run', 'running', 'failed'] as const) {
      expect(status(read({ run }), 7, HOST, null)).toBe(NOT_CHECKED)
    }
    expect(NOT_CHECKED).toBe('Not checked in this copy. Scan the code to check it.')
    const mismatch = status(read({ run: 'done', verdict: 'mismatch', passed: 3 }), 7, HOST, 4)
    expect(mismatch).toBe(
      'This browser found a mismatch against api.devnet.solana.com: check 4 of 7 failed. Scan the code to check it again.',
    )
    expect(mismatch).not.toMatch(/\bchecked\b/i)
    const none = status(read({ run: 'done', verdict: 'unchecked', passed: 3 }), 3, HOST, null)
    expect(none).toBe('No result is on chain to check yet. Scan the code to check it later.')
    expect(none).not.toMatch(/\bchecked\b/i)
  })

  it('keeps the host (the viewer typed it) apart, for FeedText to render', () => {
    const typed = `evil.example${String.fromCharCode(0x202e)}<b>`
    const s = printStatus(read({ run: 'done', verdict: 'match', passed: 7 }), 7, typed, null)
    expect(s).toEqual({ lead: 'Checked in this browser against ', host: typed, tail: ': 7 of 7.' })
    expect(printStatus(read({}), 7, typed, null).host).toBeNull()
  })

  it('names the RPC by its host', () => {
    expect(rpcHost('https://api.devnet.solana.com')).toBe('api.devnet.solana.com')
    expect(rpcHost('http://127.0.0.1:8899/')).toBe('127.0.0.1:8899')
    expect(rpcHost('not a url')).toBe('not a url')
  })

  it('prints the time in ET and UTC, with the date of each', () => {
    // 2026-11-28 04:56:00 UTC is 11:56 PM ET on Nov 27.
    expect(printedLine(Date.UTC(2026, 10, 28, 4, 56) / 1000)).toBe(
      'Printed Fri, Nov 27, 2026, 11:56 PM ET · 2026-11-28 04:56 UTC',
    )
  })

  it("builds the page's own address from the site's origin", () => {
    expect(verifyHref('https://www.horagon.xyz', MARKET)).toBe(HREF)
    expect(verifyHref('https://www.horagon.xyz/', MARKET)).toBe(HREF)
  })
})
