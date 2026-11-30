// The first screen says only what it saw (first-screen v2 §10), on the production build with its
// upstream late or failing: production on 11-30 rendered "No games are final yet this week" while
// tonight's games were listed and the night before had 10 final games, showed the night's strip
// twice, and rarely drew the kept face, its /nights read cut at the first frame's 1.5 s. Its own
// server (test/e2e/first-screen-server.mjs on port + 3), so every scenario meets cold caches: the
// failures first, which the server never keeps, then the late night, which it keeps.
import { type Browser, expect, type Page, test } from '@playwright/test'
import { layoutShifts, observeLayoutShifts } from './layout-shift'

const PORT = Number(process.env.E2E_PORT ?? 3100) + 3
const BASE = `http://127.0.0.1:${PORT}`
const UPSTREAM = `http://127.0.0.1:${PORT + 90}`
/** Screenshots for the human look (never in the repo): set FIRST_SCREEN_SHOTS to a folder. */
const SHOTS = process.env.FIRST_SCREEN_SHOTS

const SIZES = [
  { name: '1280x800', width: 1280, height: 800 },
  { name: '390x844', width: 390, height: 844 },
] as const

/** Words that claim an absence: on `/` only after an answer said so. */
const ABSENCE = /No games are final|not on the schedule|No game night|No final/

test.describe.configure({ mode: 'serial' })
test.use({ baseURL: BASE })

async function scenario(page: Page, name: 'down' | 'nights-down' | 'late-nights' | 's2') {
  const res = await page.request.post(`${UPSTREAM}/__scenario`, { data: { name } })
  expect(res.status()).toBe(204)
}

/** The browser's clock at the upstream's own, and its API reads to the upstream. */
async function wire(page: Page) {
  const now = (await (await page.request.get(`${UPSTREAM}/__now`)).json()) as { now: number }
  await page.clock.setFixedTime(new Date(now.now * 1000))
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    try {
      const response = await route.fetch({ url: `${UPSTREAM}${url.pathname}${url.search}` })
      await route.fulfill({ response })
    } catch {}
  })
}

/**
 * `/` at `size`, read to the end of its stream (the load event comes after the last chunk). The
 * fonts are warmed first on /practice (same layout, no /nights read): a cold font swap moves text
 * on every page whenever the first paint beats the font (the lead's `60ch` box and the header's
 * words), which is not what these scenarios measure; the slots' own swaps are.
 */
async function open(browser: Browser, size: (typeof SIZES)[number]) {
  const page = await browser.newPage({
    viewport: { width: size.width, height: size.height },
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'America/New_York',
  })
  await wire(page)
  await page.goto(`${BASE}/practice`, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await observeLayoutShifts(page)
  const t0 = Date.now()
  await page.goto(BASE, { waitUntil: 'load', timeout: 30_000 })
  return { page, ms: Date.now() - t0 }
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
  await page.screenshot({ path: `${SHOTS}/${name}-full.png`, fullPage: true })
}

/** Every word in the page's main, hidden ones too (the screen reader's words count). */
const shownText = async (page: Page) => (await page.locator('main').textContent()) ?? ''

test('every /games read failing: the hero keeps its fallback, and nothing says none', async ({
  browser,
  page,
}) => {
  await scenario(page, 'down')
  for (const size of SIZES) {
    const { page: p } = await open(browser, size)
    await expect(p.locator('[data-hero] [data-hero-fallback]')).toBeVisible()
    await expect(p.locator('[data-hero-empty]')).toHaveCount(0)
    await expect(p.locator('[data-hero] [data-cta="fallback"]')).toBeVisible()
    expect(await shownText(p)).not.toMatch(ABSENCE)
    const { cls, shifts } = await layoutShifts(p)
    expect(cls, `${size.name}: ${JSON.stringify(shifts)}`).toBe(0)
    await shot(p, `truth-down-${size.name}`)
    await p.close()
  }
})

test('/nights failing: the night that loaded shows as the strip, once', async ({
  browser,
  page,
}) => {
  await scenario(page, 'nights-down')
  for (const size of SIZES) {
    const { page: p } = await open(browser, size)
    await expect(p.locator('[data-hero] [data-hero-strip] [data-last-night]')).toBeVisible()
    await expect(p.locator('[data-last-night]')).toHaveCount(1)
    await expect(p.locator('[data-hero-face]')).toHaveCount(0)
    expect(await shownText(p)).not.toMatch(ABSENCE)
    const { cls } = await layoutShifts(p)
    expect(cls, size.name).toBe(0)
    await shot(p, `truth-nights-down-${size.name}`)
    await p.close()
  }
})

test('/nights 3 s late: the kept face still renders, the strip nowhere, CLS 0', async ({
  browser,
  page,
}) => {
  await scenario(page, 'late-nights')
  // Both widths at once, cold: they share the server's one /nights read.
  const opened = await Promise.all(SIZES.map((size) => open(browser, size)))
  for (const [i, { page: p, ms }] of opened.entries()) {
    const size = SIZES[i] as (typeof SIZES)[number]
    await expect(p.locator('[data-hero] [data-hero-face]')).toBeVisible()
    await expect(p.locator('[data-hero] [data-moment-chips]')).toBeVisible()
    await expect(p.locator('[data-last-night]')).toHaveCount(0)
    expect(await shownText(p)).not.toMatch(ABSENCE)
    // The H1 came first; the face streamed in after the late read, into its own box.
    const { cls, shifts } = await layoutShifts(p)
    expect(cls, `${size.name}: ${JSON.stringify(shifts)}`).toBe(0)
    expect(ms, `${size.name}: the stream ended after the 3 s read`).toBeGreaterThanOrEqual(2_900)
    console.log(`late /nights at ${size.name}: face streamed in, stream ended at ${ms} ms`)
    await shot(p, `truth-late-nights-${size.name}`)
    await p.close()
  }
  await scenario(page, 's2')
})
