// The kept face on a cold instance (first-screen hotfix review, finding 1), on the production
// build: the board answers at once, but each ET day before tonight's takes 2 s and /nights 2.5 s,
// as production's cold database did. Last night's read used to stop at the first frame's 1.5 s and
// drop its answer, so the hero kept its bare fallback for the whole stream. Now one shared read
// runs on and the hero waits its own 6 s: the face renders, the board keeps its Night dial, the
// night's strip shows nowhere, and nothing moves. Its own server (port + 4), so its caches are cold.
import { expect, test } from '@playwright/test'
import { layoutShifts, observeLayoutShifts } from './layout-shift'

const PORT = Number(process.env.E2E_PORT ?? 3100) + 4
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

test.use({ baseURL: BASE })

test('a cold instance: last night 2 s late, its story 2.5 s more, the face still renders', async ({
  browser,
  page,
}) => {
  const set = await page.request.post(`${UPSTREAM}/__scenario`, { data: { name: 'cold' } })
  expect(set.status()).toBe(204)
  const now = (await (await page.request.get(`${UPSTREAM}/__now`)).json()) as { now: number }
  // Both widths at once, cold: they share the server's one last-night read and one /nights read.
  const opened = await Promise.all(
    SIZES.map(async (size) => {
      const p = await browser.newPage({
        viewport: { width: size.width, height: size.height },
        colorScheme: 'light',
        locale: 'en-US',
        timezoneId: 'America/New_York',
      })
      await p.clock.setFixedTime(new Date(now.now * 1000))
      await p.route('**/api/v1/**', async (route) => {
        const url = new URL(route.request().url())
        try {
          const response = await route.fetch({ url: `${UPSTREAM}${url.pathname}${url.search}` })
          await route.fulfill({ response })
        } catch {}
      })
      // Fonts warmed on /practice (same layout, no night read), so only the slots' swaps count.
      await p.goto(`${BASE}/practice`, { waitUntil: 'load' })
      await p.evaluate(() => document.fonts.ready)
      await observeLayoutShifts(p)
      const t0 = Date.now()
      await p.goto(BASE, { waitUntil: 'load', timeout: 30_000 })
      return { p, size, ms: Date.now() - t0 }
    }),
  )
  for (const { p, size, ms } of opened) {
    await expect(p.locator('[data-hero] [data-hero-face]')).toBeVisible()
    await expect(p.locator('[data-hero] [data-moment-chips]')).toBeVisible()
    await expect(p.locator('[data-hero-fallback]')).toHaveCount(0)
    await expect(p.locator('[data-hero] [data-check="link"]')).toBeVisible()
    // The board answered at once: tonight's slate, and the night told once, by the face.
    await expect(p.locator('[data-board-list] li')).not.toHaveCount(0)
    await expect(p.locator('[data-last-night]')).toHaveCount(0)
    expect((await p.locator('main').textContent()) ?? '').not.toMatch(ABSENCE)
    const { cls, shifts } = await layoutShifts(p)
    expect(cls, `${size.name}: ${JSON.stringify(shifts)}`).toBe(0)
    expect(ms, `${size.name}: the stream ended after both late reads`).toBeGreaterThanOrEqual(4_000)
    console.log(`cold instance at ${size.name}: face streamed in, stream ended at ${ms} ms`)
    if (SHOTS) {
      await p.evaluate(() => window.scrollTo(0, 0))
      await p.screenshot({ path: `${SHOTS}/cold-${size.name}.png` })
      await p.screenshot({ path: `${SHOTS}/cold-${size.name}-full.png`, fullPage: true })
    }
    await p.close()
  }
})
