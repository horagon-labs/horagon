// The result read on paper (first screen v2 §6 "Print", S11b), in the real browser on `next start`
// with the read's seeded answers (test/e2e/result-seed.ts): Chromium prints the page to PDF on A4
// and on Letter, and the PDF itself is read back (test/e2e/pdf.ts). One page each; the legal line
// byte-identical in the PDF's text; the status line says what this browser checked; the code
// decodes (jsQR) to the page's exact address; and no script the page loads carries the encoder.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { expect, type Page, test } from '@playwright/test'
import jsQR from 'jsqr'
import { NOT_CHECKED } from '../../lib/print-sheet'
import { readPdf } from './pdf'
import { readPng } from './png'
import { GAME, MARKET, PATH, seed } from './result-seed'

const SHOTS = process.env.E2E_SHOTS
const squeeze = (s: string) => s.replace(/\s+/g, '')
/** A4's printable width in CSS px: 210 mm less the two 10 mm margins of the @page rule. */
const PRINT_WIDTH = Math.round((190 * 96) / 25.4)
/** uqr's own words (an error message), which survive minification: in a chunk, it is uqr. */
const UQR_MARK = 'String contains unencodable characters in alphanumeric mode'

async function printed(page: Page, format: 'A4' | 'Letter', tag: string) {
  const pdf = await page.pdf({ format })
  if (SHOTS) {
    writeFileSync(join(SHOTS, `print-${tag}-${format}.pdf`), pdf)
    // The print media at the page's printable width (A4 less 2 × 10 mm), to look at.
    const vp = page.viewportSize()
    await page.setViewportSize({ width: PRINT_WIDTH, height: 1000 })
    await page.screenshot({
      path: join(SHOTS, `print-${tag}-${format}.png`),
      fullPage: true,
      scale: 'css',
    })
    if (vp) await page.setViewportSize(vp)
  }
  return readPdf(pdf)
}

/**
 * The code as Chromium paints it for print: a screenshot of the 30 mm square (at 4 device pixels
 * a CSS pixel, so about 10 a module), read back and decoded by jsQR.
 */
async function decodeQr(page: Page): Promise<string | null> {
  const shot = await page.locator('[data-qr] svg').screenshot({ scale: 'device' })
  const { width, height, data } = readPng(shot)
  return jsQR(data, width, height, { inversionAttempts: 'dontInvert' })?.data ?? null
}

test.use({ deviceScaleFactor: 4 })

test('after a run: one page on A4 and on Letter, the legal line exact, checked 7 of 7', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await seed(page)
  await page.goto(PATH)
  const read = page.locator('[data-result-read]')
  await expect(read).toHaveAttribute('data-run', 'done', { timeout: 30_000 })
  await expect(read).toHaveAttribute('data-verdict', 'match')
  // The quarters arrive with the run.
  await expect(page.locator('[data-periods]')).toBeAttached()
  // Past the 240 ms ink fade.
  await page.waitForTimeout(400)
  await page.emulateMedia({ media: 'print' })
  const status = page.locator('[data-print-status]')
  await expect(status).toBeVisible()
  await expect(status).toHaveText('Checked in this browser against api.devnet.solana.com: 7 of 7.')
  await expect(page.locator('[data-printed]')).toHaveText(
    /^Printed \w{3}, \w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M ET · \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/,
  )
  // The code: jsQR reads the page's exact address, printed in full under it.
  const href = `${baseURL}/verify/${MARKET}`
  await expect(page.locator('[data-qr-url]')).toHaveText(href)
  expect(await decodeQr(page)).toBe(href)
  // 30 mm square, ink on white.
  const box = await page.locator('[data-qr] svg').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const path = el.querySelector('path')
    const rect = el.querySelector('rect')
    return {
      w: r.width,
      h: r.height,
      ink: path ? getComputedStyle(path).fill : '',
      paper: rect ? getComputedStyle(rect).fill : '',
    }
  })
  const mm30 = (30 * 96) / 25.4
  expect(Math.abs(box.w - mm30)).toBeLessThan(0.5)
  expect(Math.abs(box.h - mm30)).toBeLessThan(0.5)
  expect(box.ink).toBe('rgb(23, 25, 29)')
  expect(box.paper).toBe('rgb(255, 255, 255)')

  for (const format of ['A4', 'Letter'] as const) {
    const pages = await printed(page, format, 'match')
    expect(pages, `${format}: ${pages.length} pages`).toHaveLength(1)
    const text = pages[0]?.text ?? ''
    // Byte-identical: one run of the PDF's text is exactly the legal line.
    expect(pages[0]?.runs).toContain(PLAY_MONEY_NOTICE)
    // The PDF's text runs break where the fonts and the isolates do: compared with no spaces.
    const flat = squeeze(text)
    expect(flat).toContain(
      squeeze('Checked in this browser against api.devnet.solana.com: 7 of 7.'),
    )
    expect(flat).toContain(squeeze('your browser just checked it: 7'))
    expect(flat).toContain(squeeze(href))
    expect(flat).toMatch(/Printed\w{3},\w{3}\d{1,2},\d{4},\d{1,2}:\d{2}[AP]MET·/)
    expect(flat).toContain(squeeze('Where this check stops'))
    expect(flat).toContain(squeeze('one person holds the keys'))
    // The movement and the quarters.
    expect(flat).toContain(squeeze('Opened'))
    // The hash and the market, in full.
    expect(flat).toContain(GAME.resolutions[0].evidenceHash)
    expect(flat).toContain(MARKET)
    expect(flat).toContain(squeeze('Q4'))
    // Nothing for the screen only.
    expect(flat).not.toContain(squeeze('Words used here'))
    expect(flat).not.toContain(squeeze('Print this result'))
    expect(flat).not.toContain(squeeze('Raw record'))
  }
})

test('before a run: the sheet says it was not checked, and hands over the code', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 375, height: 812 })
  // The chain never answers: the run never ends, so nothing was checked in this copy.
  await seed(page, { rpc: 'hang' })
  await page.goto(PATH)
  await expect(page.locator('[data-result-read]')).toHaveAttribute('data-run', 'running', {
    timeout: 30_000,
  })
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('[data-print-status]')).toHaveText(NOT_CHECKED)
  const href = `${baseURL}/verify/${MARKET}`
  expect(await decodeQr(page)).toBe(href)
  for (const format of ['A4', 'Letter'] as const) {
    const pages = await printed(page, format, 'not-checked')
    expect(pages, `${format}: ${pages.length} pages`).toHaveLength(1)
    expect(pages[0]?.runs).toContain(PLAY_MONEY_NOTICE)
    const flat = squeeze(pages[0]?.text ?? '')
    expect(flat).toContain(squeeze(NOT_CHECKED))
    expect(flat).not.toContain(squeeze('Checked in this browser'))
  }
})

test('the stop box prints in 2 lines, the ids at 10 pt, and the sheet hides the screen parts', async ({
  page,
}) => {
  // The print media at A4's printable width (210 mm less the 2 × 10 mm margins): what the sheet
  // lays out against.
  await page.setViewportSize({ width: PRINT_WIDTH, height: 1000 })
  await seed(page)
  await page.goto(PATH)
  await expect(page.locator('[data-result-read]')).toHaveAttribute('data-run', 'done', {
    timeout: 30_000,
  })
  await page.emulateMedia({ media: 'print' })
  // Lines of the stop box: the distinct line boxes its visible text sits on.
  const stop = await page.locator('[data-stop]').evaluate((el) => {
    const tops = new Set<number>()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.bottom))
    }
    return { lines: tops.size, text: el.textContent ?? '' }
  })
  expect(stop.lines, stop.text).toBe(2)
  expect(stop.text).toContain('Where this check stops')
  expect(stop.text).toContain('one person holds the keys')
  await expect(page.locator('[data-stop] a')).toBeHidden()
  // The hash on chain, the hash in this browser and the market: each in full groups at 10 pt.
  let ids = 0
  for (const id of await page.locator('[data-result-read] [data-groups]').all()) {
    if (!(await id.isVisible())) continue
    ids++
    // 10 pt is 13.333… CSS px.
    const px = Number.parseFloat(await id.evaluate((el) => getComputedStyle(el).fontSize))
    expect(Math.abs(px - (10 * 96) / 72)).toBeLessThan(0.01)
  }
  expect(ids).toBe(3)
  await expect(page.locator('[data-print-market] [data-long-id]')).toHaveAttribute(
    'data-long-id',
    MARKET,
  )
  for (const hidden of [
    'aside[aria-label="Proof"]',
    'body > * header.sticky',
    '[data-footer-facts]',
    '[data-glossary]',
    '[data-actions]',
    '[data-raw-record]',
    '[data-check-rows]',
  ]) {
    await expect(page.locator(hidden).first()).toBeHidden()
  }
  // The legal line sits in the flow, at the sheet's foot: never fixed over the content.
  await expect(page.locator('[data-legal-line]')).toHaveCSS('position', 'static')
  await expect(page.locator('[data-legal-line]')).toHaveText(PLAY_MONEY_NOTICE)
})

test('the encoder is in no script the page loads', async ({ page }) => {
  const scripts: string[] = []
  page.on('response', async (res) => {
    if (res.request().resourceType() === 'script') scripts.push(await res.text())
  })
  await seed(page)
  await page.goto(PATH)
  await expect(page.locator('[data-result-read]')).toHaveAttribute('data-run', 'done', {
    timeout: 30_000,
  })
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('[data-qr] svg')).toBeVisible()
  expect(scripts.length).toBeGreaterThan(0)
  expect(scripts.filter((s) => s.includes(UQR_MARK))).toEqual([])
})
