// The first screen (first screen v2 §7.2, §7.4, §7.5, §7.7, §9, §11.5; S9) on the production build,
// its server reading the recorded ET 11-27 night from a local upstream on the loopback
// (test/e2e/first-screen-server.mjs), its clock the morning after. The browser's own reads go to
// the same upstream. Serial, and the slow scenario first: the server keeps its reads warm for a few
// seconds, and the CLS test must meet them cold, with every loader late.
import { expect, type Page, test } from '@playwright/test'
import { layoutShifts, observeLayoutShifts } from './layout-shift'
import { bannerOf, inFirstViewport } from './viewport'

const PORT = Number(process.env.E2E_PORT ?? 3100) + 1
const BASE = `http://127.0.0.1:${PORT}`
const UPSTREAM = `http://127.0.0.1:${PORT + 90}`
/** The server keeps the board and /practice for 3 s (lib/server/api.ts). */
const BOARD_TTL_MS = 3_000
/** Screenshots for the human look (never in the repo): set FIRST_SCREEN_SHOTS to a folder. */
const SHOTS = process.env.FIRST_SCREEN_SHOTS

test.describe.configure({ mode: 'serial' })
test.use({ baseURL: BASE })

async function scenario(page: Page, name: 's2' | 'open' | 'slow') {
  const res = await page.request.post(`${UPSTREAM}/__scenario`, { data: { name } })
  expect(res.status()).toBe(204)
}

/** The browser's clock at the upstream's own (the e2e morning), and its API reads to the upstream. */
async function wire(page: Page) {
  const now = (await (await page.request.get(`${UPSTREAM}/__now`)).json()) as { now: number }
  await page.clock.setFixedTime(new Date(now.now * 1000))
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    // A poll still in flight when a short test closes its page has no one left to answer.
    try {
      const response = await route.fetch({ url: `${UPSTREAM}${url.pathname}${url.search}` })
      await route.fulfill({ response })
    } catch {}
  })
}

async function open(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size)
  await wire(page)
  await page.goto('/')
  // In the section: a streamed part sits in a hidden holder until React moves it there.
  await expect(page.locator('[data-hero] [data-hero-face]')).toBeVisible()
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
  await page.screenshot({ path: `${SHOTS}/${name}-full.png`, fullPage: true })
}

/** Everything §7.2 lists, in order through the disclosure. */
const FIRST_SCREEN = [
  '#hero-title',
  '[data-lead]',
  '[data-cta]',
  '[data-cost]',
  '[data-hero-face]',
  '[data-readout]',
  '[data-disclosure]',
] as const

test('cold, with every loader late: CLS 0, the H1 first, then the hero streams in', async ({
  page,
}) => {
  await scenario(page, 'slow')
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await observeLayoutShifts(page)
  await page.goto('/', { waitUntil: 'commit' })
  await expect(page.locator('#hero-title')).toBeVisible()
  await expect(page.locator('[data-hero] [data-hero-face]')).toBeVisible()
  await expect(page.locator('[data-hero] [data-cta]')).toBeVisible()
  // The late board and the late proof below it, then a beat for any late shift.
  await expect(page.locator('#tonight [data-board], #tonight section').first()).toBeAttached()
  await page.waitForTimeout(500)
  const { cls, shifts } = await layoutShifts(page)
  expect(cls, JSON.stringify(shifts, null, 1)).toBe(0)
  console.log(`cold, every loader late: CLS ${cls}, ${shifts.length} shifts`)
  await scenario(page, 's2')
})

for (const banner of [
  { lines: 1, fold: 775 },
  { lines: 2, fold: 755 },
] as const) {
  test(`S2 at 375×812: §7.2 through the disclosure ends above the banner top (${banner.lines}-line legal line, y ${banner.fold})`, async ({
    page,
  }) => {
    await page.waitForTimeout(BOARD_TTL_MS)
    await open(page, { width: 375, height: 812 })
    if (banner.lines === 2) {
      // The legal line wraps to two lines on some phones (larger text): force it here.
      await bannerOf(page).evaluate((el) => {
        ;(el as HTMLElement).style.paddingInline = '110px'
      })
    }
    const band = bannerOf(page)
    let last = -1
    for (const sel of FIRST_SCREEN) {
      const p = await inFirstViewport(page.locator(sel).first(), { banner: band })
      expect(Math.round(p.fold)).toBe(banner.fold)
      expect(
        p.inside,
        `${sel} bottom y ${Math.round(p.bottom)}, banner top y ${Math.round(p.fold)}`,
      ).toBe(true)
      // In §7.2's order, top to bottom.
      expect(p.top, `${sel} after the one before it`).toBeGreaterThanOrEqual(last)
      last = p.top
      if (sel === '[data-disclosure]')
        console.log(
          `375×812 ${banner.lines}-line: disclosure bottom y ${Math.round(p.bottom)}, fold ${Math.round(p.fold)}`,
        )
    }
    await shot(page, `s2-375x812-${banner.lines}line`)
  })
}

test('S2 at 390×844: the same, at y 807', async ({ page }) => {
  await open(page, { width: 390, height: 844 })
  const p = await inFirstViewport(page.locator('[data-disclosure]'), { banner: bannerOf(page) })
  expect(Math.round(p.fold)).toBe(807)
  expect(p.inside, `disclosure bottom y ${Math.round(p.bottom)}`).toBe(true)
  console.log(`390×844: disclosure bottom y ${Math.round(p.bottom)}, fold ${Math.round(p.fold)}`)
  await shot(page, 's2-390x844')
})

test('S2 at 1280×800: the whole first screen ends at or above y 763', async ({ page }) => {
  await open(page, { width: 1280, height: 800 })
  const band = bannerOf(page)
  for (const sel of [...FIRST_SCREEN, '[data-check]', '[data-first-screen]']) {
    const p = await inFirstViewport(page.locator(sel).first(), { banner: band })
    expect(Math.round(p.fold)).toBe(763)
    expect(p.inside, `${sel} bottom y ${Math.round(p.bottom)}`).toBe(true)
    if (sel === '[data-first-screen]')
      console.log(
        `1280×800: first screen bottom y ${Math.round(p.bottom)}, fold ${Math.round(p.fold)}`,
      )
  }
  await shot(page, 's2-1280x800')
})

test('S2 at 768×1024: the face, readout and disclosure end at or above y 987', async ({ page }) => {
  await open(page, { width: 768, height: 1024 })
  const p = await inFirstViewport(page.locator('[data-moments]'), { banner: bannerOf(page) })
  expect(Math.round(p.fold)).toBe(987)
  expect(p.inside, `face block bottom y ${Math.round(p.bottom)}`).toBe(true)
  console.log(`768×1024: face block bottom y ${Math.round(p.bottom)}, fold ${Math.round(p.fold)}`)
  await shot(page, 's2-768x1024')
})

/** The frame and readout line on show: the visible ones of each. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const on = (sel: string) =>
      [...document.querySelectorAll<HTMLElement>(`[data-hero] ${sel}`)]
        .filter((el) => getComputedStyle(el).visibility === 'visible')
        .map((el) => el.dataset.momentFrame ?? el.dataset.momentLine)
    return { frames: on('[data-moment-frame]'), lines: on('[data-moment-line]') }
  })

test('the moment chips switch the frame by keyboard and by pointer, the rest frame first', async ({
  page,
}) => {
  await open(page, { width: 375, height: 812 })
  const radios = page.locator('[data-moment-chips] input[type="radio"]')
  const values = await radios.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
  const rest = await page.locator('[data-moment-chips] input:checked').getAttribute('value')
  expect(rest).toBe('low')
  await expect.poll(() => shown(page)).toEqual({ frames: ['low'], lines: ['low'] })
  // Keyboard: focus the checked radio, then the arrow keys move within the group.
  await page.locator('[data-moment-chips] input:checked').focus()
  await page.keyboard.press('ArrowDown')
  const next = values[values.indexOf('low') + 1]
  await expect(page.locator(`[data-moment-chips] input[value="${next}"]`)).toBeChecked()
  await expect.poll(() => shown(page)).toEqual({ frames: [next], lines: [next] })
  // Pointer: a click on a chip's label.
  await page.locator('[data-chip="final"]').click()
  await expect.poll(() => shown(page)).toEqual({ frames: ['final'], lines: ['final'] })
  await page.locator('[data-chip="open"]').click()
  await expect.poll(() => shown(page)).toEqual({ frames: ['open'], lines: ['open'] })
})

test('reduced motion: the chips crossfade opacity in 120 ms, nothing moves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, { width: 375, height: 812 })
  const motion = await page.locator('[data-moment-frame="low"]').evaluate((el) => {
    const s = getComputedStyle(el)
    return {
      property: s.transitionProperty,
      duration: s.transitionDuration,
      transform: s.transform,
      animation: s.animationName,
    }
  })
  expect(motion.property).toContain('opacity')
  expect(motion.property).not.toContain('transform')
  expect(motion.duration.split(',')[0]?.trim()).toBe('0.12s')
  expect(motion.transform).toBe('none')
  expect(motion.animation).toBe('none')
  await page.locator('[data-chip="cap"]').click()
  await expect.poll(() => shown(page)).toEqual({ frames: ['cap'], lines: ['cap'] })
})

test('with no :has(), the chips are hidden and the Low frame stays', async ({ page }) => {
  // A browser without :has(): every :has() rule (and the @supports test) in the CSS is unknown.
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replaceAll(':has(', ':x-no-has(')
    await route.fulfill({ response, body })
  })
  await open(page, { width: 375, height: 812 })
  await expect(page.locator('[data-moment-chips]')).toBeHidden()
  expect(await shown(page)).toEqual({ frames: ['low'], lines: ['low'] })
})

test('S3/S4 at 375×812: the H1 says right now and the first open row starts above y 775', async ({
  page,
}) => {
  await scenario(page, 'open')
  await page.waitForTimeout(BOARD_TTL_MS + 300)
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await page.goto('/')
  await expect(page.locator('#hero-title')).toHaveText("What is your team's chance right now?")
  const row = page.locator('#first-open')
  await expect(row).toBeVisible()
  const p = await inFirstViewport(row, { banner: bannerOf(page) })
  expect(Math.round(p.fold)).toBe(775)
  expect(p.top, `first open row top y ${Math.round(p.top)}`).toBeLessThan(775)
  console.log(`S4 375×812: first open row top y ${Math.round(p.top)}`)
  // No hero face: the live dials are the hero (§7.7).
  await expect(page.locator('[data-hero-face]')).toHaveCount(0)
  await shot(page, 's4-375x812')
  await scenario(page, 's2')
})
