// The dial flight (M3) on the production build: a board row's dial on `/` and the big face on
// `/game/{id}` wear one view-transition name per game, and the row's plain link lets the browser's
// cross-document view transition fly the one into the other. Its own server and upstream (the
// first screen's recorded night, test/e2e/upstream.mjs), so no other spec's scenario or warm cache
// is touched. Each document records, on `pagereveal`, whether a view transition runs and every
// animation it starts, so the test reads what the browser did, not what the CSS says.
import { expect, type Page, test } from '@playwright/test'
import { startServer } from '../../scripts/lib/serve.mjs'
import { layoutShifts, observeLayoutShifts } from './layout-shift'
import { E2E_NOW, startUpstream } from './upstream.mjs'

const PORT = Number(process.env.E2E_PORT ?? 3100) + 2
const BASE = `http://127.0.0.1:${PORT}`
/** PHI @ IND on tonight's slate: scheduled, with no market yet, in every upstream scenario. */
const GAME = 'nba-401910002'
const NAME = `dial-${GAME}`
/** Screenshots for the human look (never in the repo): set DIAL_FLIGHT_SHOTS to a folder. */
const SHOTS = process.env.DIAL_FLIGHT_SHOTS

interface Recorded {
  /** Animations the transition started, read once it is ready. */
  anims: Array<{ pseudo: string | null; duration: number; props: string[]; from: string }>
}
interface Reveal {
  transition: boolean
  /** Whether the page being left offered a transition on `pageswap` (sessionStorage). */
  swap?: string | null
  /** The browser's own start keyframe of our group, before the dial-flight script rewrote it. */
  browser?: { transform: string; width: string; props: string[] }
  /** The group's own end width (no width animates once the script ran), in px. */
  endWidth?: number
  anims?: Recorded['anims']
  error?: string
  finished?: boolean
}

declare global {
  interface Window {
    __reveal?: Reveal
  }
}

test.describe.configure({ mode: 'serial' })
test.use({ baseURL: BASE })

let stop: () => Promise<unknown> = async () => {}

test.beforeAll(async () => {
  test.setTimeout(120_000)
  const upstream = await startUpstream({ port: PORT + 90 })
  const server = await startServer({
    port: PORT,
    upstream: upstream.url,
    now: E2E_NOW,
    ready: '/icon.svg',
  })
  stop = () => Promise.all([server.stop(), upstream.stop()])
})

test.afterAll(() => stop())

/** Console errors and page errors per page (`wire`), for the inline script's check. */
const errorsOf = new WeakMap<Page, string[]>()

/** The browser's clock at the upstream's, its API reads to the upstream, and the reveal recorder. */
async function wire(page: Page) {
  const errors: string[] = []
  errorsOf.set(page, errors)
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  const upstream = `http://127.0.0.1:${PORT + 90}`
  const now = (await (await page.request.get(`${upstream}/__now`)).json()) as { now: number }
  await page.clock.setFixedTime(new Date(now.now * 1000))
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    // A poll still in flight when the test closes its page has no one left to answer.
    try {
      const response = await route.fetch({ url: `${upstream}${url.pathname}${url.search}` })
      await route.fulfill({ response })
    } catch {}
  })
  await page.addInitScript((name) => {
    window.addEventListener('pageswap', (e) => {
      const vt = (e as Event & { viewTransition: ViewTransition | null }).viewTransition
      sessionStorage.setItem('swap', vt ? 'transition' : 'none')
    })
    window.addEventListener('pagereveal', (e) => {
      const vt = (e as Event & { viewTransition: ViewTransition | null }).viewTransition
      const reveal: Reveal = { transition: vt !== null, swap: sessionStorage.getItem('swap') }
      sessionStorage.removeItem('swap')
      window.__reveal = reveal
      if (!vt) return
      const meta = new Set(['offset', 'computedOffset', 'easing', 'composite'])
      const group = `::view-transition-group(${name})`
      // This listener was added before the page's own head script (an init script runs first),
      // so its `ready` reaction runs first too: it reads the browser's keyframes, then a
      // microtask later, after the dial-flight script, what actually runs.
      vt.ready
        .then(() => {
          const ua = document
            .getAnimations()
            .find((a) => (a.effect as KeyframeEffect).pseudoElement === group)
          const k = (ua?.effect as KeyframeEffect | undefined)?.getKeyframes()[0]
          if (k)
            reveal.browser = {
              transform: String(k.transform),
              width: String(k.width),
              props: Object.keys(k).filter((p) => !meta.has(p)),
            }
          return new Promise<void>((resolve) => queueMicrotask(resolve))
        })
        .then(() => {
          if (reveal.browser)
            reveal.endWidth = Number.parseFloat(
              getComputedStyle(document.documentElement, group).width,
            )
          const anims = document.getAnimations()
          reveal.anims = anims.map((a) => {
            const effect = a.effect as KeyframeEffect
            return {
              pseudo: effect.pseudoElement,
              duration: Number(effect.getComputedTiming().duration),
              props: [...new Set(effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter(
                (k) => !meta.has(k),
              ),
              from: String(effect.getKeyframes()[0]?.transform ?? ''),
            }
          })
          // The shots hold the flight at a set ms (sessionStorage, set on the page being left).
          const at = Number(sessionStorage.getItem('hold-at') ?? NaN)
          if (Number.isFinite(at))
            for (const a of anims) {
              a.pause()
              a.currentTime = at
            }
        })
        .catch((err: unknown) => {
          reveal.error = String(err)
        })
      vt.finished.then(
        () => {
          reveal.finished = true
        },
        () => {
          reveal.finished = true
        },
      )
    })
  }, NAME)
}

/** Every view-transition name in the document, in DOM order. */
const names = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .map((el) => getComputedStyle(el).viewTransitionName)
      .filter((n) => n !== 'none'),
  )

/** Whether the document's CSS holds the cross-document opt-in, `@view-transition`. */
const optIn = (page: Page) =>
  page.evaluate(() =>
    [...document.styleSheets]
      .flatMap((s) => [...s.cssRules])
      .some((r) => r.cssText.startsWith('@view-transition')),
  )

async function board(page: Page) {
  await page.goto('/')
  // A streamed part sits in a hidden holder until React moves it in: the row shown, then one
  // row left in the document.
  const dial = page.locator(`a[href="/game/${GAME}"] svg.dial-mini`)
  await expect(dial.filter({ visible: true })).toHaveCount(1)
  await expect(dial).toHaveCount(1)
  // The row and its dial after hydration, as a click meets them.
  await page.waitForLoadState('networkidle')
}

/**
 * Clicks the row and waits for the game page: it must land, with or without a transition (a
 * browser may skip one, and then the navigation is a plain one). Returns the reveal of the first
 * of `attempts` clicks whose transition ran: on a loaded machine Chromium sometimes skips a
 * cross-document transition when the old page's snapshot is late, so a skip is tried again from
 * the board, and a transition that never runs still fails the test.
 */
/** Every click of the suite and whether its transition ran, for the skip rate (last test). */
const flights: Array<{ test: string; attempt: number; ran: boolean; swap: string | null }> = []

async function fly(page: Page, attempts = 3): Promise<Reveal> {
  for (let i = 1; ; i++) {
    await page.locator(`a[href="/game/${GAME}"]`).click()
    await page.waitForURL(`**/game/${GAME}`)
    await page.waitForFunction(
      () => {
        const r = window.__reveal
        return r !== undefined && (!r.transition || r.anims !== undefined || r.error !== undefined)
      },
      undefined,
      { timeout: 10_000 },
    )
    const r = await page.evaluate(() => window.__reveal as Reveal)
    await expect(page.getByRole('heading', { level: 1, name: 'PHI @ IND' })).toBeVisible()
    // A test that expects no transition clicks once (attempts 1) and is not counted.
    if (attempts > 1)
      flights.push({ test: test.info().title, attempt: i, ran: r.transition, swap: r.swap ?? null })
    if (r.transition || i >= attempts) return r
    console.log(
      `attempt ${i}: no transition (pageswap: ${r.swap ?? 'not recorded'}); the browser simply navigated; again`,
    )
    await board(page)
  }
}

const ours = (r: Reveal) => (r.anims ?? []).filter((a) => a.pseudo?.includes(`(${NAME})`))
const moves = (props: string[]) =>
  props.some((p) => ['transform', 'width', 'height', 'translate', 'scale'].includes(p))

test('the names: one per game on `/`, the game page wears its own once', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await board(page)
  const onBoard = await names(page)
  const rows = await page.locator('a[href^="/game/"] svg.dial-mini').count()
  expect(rows).toBeGreaterThan(1)
  expect(onBoard).toHaveLength(rows)
  expect(new Set(onBoard).size).toBe(onBoard.length)
  for (const n of onBoard) expect(n).toMatch(/^dial-nba-\d+$/)
  expect(onBoard).toContain(NAME)
  // This browser keeps the opt-in (the control for the no-support test below).
  expect(await optIn(page)).toBe(true)
  // The page itself is never snapshotted: only the dials move.
  expect(
    await page.evaluate(() => getComputedStyle(document.documentElement).viewTransitionName),
  ).toBe('none')

  await page.goto(`/game/${GAME}`)
  await expect(page.getByRole('heading', { level: 1, name: 'PHI @ IND' })).toBeVisible()
  expect(await names(page)).toEqual([NAME])
})

for (const size of [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
] as const) {
  test(`full motion at ${size.width}×${size.height}: the row's dial flies into the game's face, 240 ms, no shift`, async ({
    page,
  }) => {
    await page.setViewportSize(size)
    await wire(page)
    await observeLayoutShifts(page)
    await board(page)
    const r = await fly(page)
    expect(r.error).toBeUndefined()
    expect(r.transition).toBe(true)
    // Only our pair animates: the group moves it, the old and new snapshots crossfade.
    const anims = r.anims ?? []
    expect(anims.length).toBeGreaterThan(0)
    expect(anims.every((a) => a.pseudo?.includes(`(${NAME})`))).toBe(true)
    const group = ours(r).find((a) => a.pseudo === `::view-transition-group(${NAME})`)
    expect(group?.duration).toBe(240)
    // By transform alone (spec §9): the browser's own keyframes also size the box (width,
    // height, backdrop-filter); the dial-flight script leaves only the transform, its start
    // scaled so the snapshot starts as wide as the row's dial was.
    expect(r.browser?.props.sort()).toEqual(['backdropFilter', 'height', 'transform', 'width'])
    expect(group?.props).toEqual(['transform'])
    const scale = /scale\(([\d.e-]+)\)$/.exec(group?.from ?? '')
    expect(group?.from.startsWith(`${r.browser?.transform} scale(`)).toBe(true)
    expect(Number(scale?.[1]) * (r.endWidth ?? 0)).toBeCloseTo(
      Number.parseFloat(r.browser?.width ?? ''),
      1,
    )
    const old = ours(r).filter((a) => a.pseudo === `::view-transition-old(${NAME})`)
    const now = ours(r).filter((a) => a.pseudo === `::view-transition-new(${NAME})`)
    expect(old.some((a) => a.props.includes('opacity'))).toBe(true)
    expect(now.some((a) => a.props.includes('opacity'))).toBe(true)
    for (const a of [...old, ...now]) expect(moves(a.props)).toBe(false)
    // The game page landed, its face named, and the flight shifted nothing.
    await page.waitForFunction(() => window.__reveal?.finished === true)
    await expect(page.getByRole('heading', { level: 1, name: 'PHI @ IND' })).toBeVisible()
    expect(await names(page)).toEqual([NAME])
    const { cls, shifts } = await layoutShifts(page)
    expect(cls, JSON.stringify(shifts, null, 1)).toBe(0)
    // The inline head script runs under the CSP nonce and hydrates without a mismatch.
    const errors = errorsOf.get(page) ?? []
    // (React's production hydration errors are #418 to #425.)
    const bad = /hydrat|react\.dev\/errors\/4(1[89]|2[0-5])|Content Security Policy|nonce/i
    expect(
      errors.filter((e) => bad.test(e)),
      errors.join(' | '),
    ).toEqual([])
    console.log(`console errors: ${errors.length ? errors.join(' | ') : 'none'}`)
    console.log(
      `${size.width}×${size.height}: ${anims.length} animations, group ${group?.duration} ms (${group?.props.join(', ')}; the browser's: ${r.browser?.props.join(', ')}), start ${r.browser?.width} → end ${r.endWidth}px, CLS ${cls}`,
    )
  })
}

test('mid-flight: only the pair is drawn, every other row dial left behind is gone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await board(page)
  const others = (await names(page)).filter((n) => n !== NAME)
  expect(others.length).toBeGreaterThan(0)
  await page.evaluate(() => sessionStorage.setItem('hold-at', '80'))
  const r = await fly(page)
  expect(r.transition).toBe(true)
  const drawn = await page.evaluate(
    ([pair, rest]) => {
      const opacity = (pseudo: string) =>
        Number(getComputedStyle(document.documentElement, pseudo).opacity)
      return {
        group: opacity(`::view-transition-group(${pair})`),
        others: rest.map((n) => opacity(`::view-transition-old(${n})`)),
      }
    },
    [NAME, others] as const,
  )
  expect(drawn.group).toBe(1)
  expect(
    drawn.others.every((o) => o === 0),
    JSON.stringify(drawn.others),
  ).toBe(true)
  await page.evaluate(() => {
    sessionStorage.removeItem('hold-at')
    for (const a of document.getAnimations()) a.finish()
  })
  await page.waitForFunction(() => window.__reveal?.finished === true)
})

test('reduced motion: nothing moves, a 120 ms crossfade of opacity only', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await observeLayoutShifts(page)
  await board(page)
  const r = await fly(page)
  expect(r.error).toBeUndefined()
  expect(r.transition).toBe(true)
  const anims = r.anims ?? []
  expect(anims.length).toBeGreaterThan(0)
  for (const a of anims) {
    expect(a.pseudo).not.toContain('view-transition-group')
    expect(moves(a.props), `${a.pseudo}: ${a.props.join(',')}`).toBe(false)
    expect(a.duration).toBe(120)
  }
  expect(ours(r).some((a) => a.props.includes('opacity'))).toBe(true)
  await page.waitForFunction(() => window.__reveal?.finished === true)
  await expect(page.getByRole('heading', { level: 1, name: 'PHI @ IND' })).toBeVisible()
  expect(await names(page)).toEqual([NAME])
  const { cls } = await layoutShifts(page)
  expect(cls).toBe(0)
})

test("the app's own reduced switch: the row drops its name and the game page simply appears", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await page.addInitScript(() => {
    localStorage.setItem('horagon.feel.v1', JSON.stringify({ reducedMotion: true }))
  })
  await board(page)
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced')
  expect(await names(page)).toEqual([])
  const r = await fly(page, 1)
  expect(r.error).toBeUndefined()
  // A transition may still be opened, but nothing in it animates.
  expect(r.anims ?? []).toEqual([])
  await expect(page.getByRole('heading', { level: 1, name: 'PHI @ IND' })).toBeVisible()
})

test('a browser without cross-document view transitions simply navigates', async ({ page }) => {
  // Such a browser drops the unknown at-rule, as it does here once renamed: no page opts in.
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replaceAll('@view-transition', '@x-view-transition')
    await route.fulfill({ response, body })
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await wire(page)
  await board(page)
  expect(await optIn(page)).toBe(false)
  const r = await fly(page, 1)
  expect(r.transition).toBe(false)
  expect(await optIn(page)).toBe(false)
  expect(await names(page)).toEqual([NAME])
})

test('the shots: the flight held halfway, for the human look', async ({ page }) => {
  test.skip(!SHOTS, 'set DIAL_FLIGHT_SHOTS to a folder outside the repo')
  await wire(page)
  for (const size of [
    { width: 375, height: 812 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size)
    await board(page)
    await page.screenshot({ path: `${SHOTS}/${size.width}x${size.height}-board.png` })
    await page.evaluate(() => sessionStorage.setItem('hold-at', '30'))
    await fly(page)
    await page.screenshot({ path: `${SHOTS}/${size.width}x${size.height}-mid.png` })
    await page.evaluate(() => {
      sessionStorage.removeItem('hold-at')
      for (const a of document.getAnimations()) a.finish()
    })
    await page.waitForFunction(() => window.__reveal?.finished === true)
    await page.screenshot({ path: `${SHOTS}/${size.width}x${size.height}-game.png` })
  }
})

test('the skip rate: every click counted, at most one flight needed a second click', () => {
  // Chromium may skip a cross-document transition and simply navigate; `fly` then clicks again.
  // The rate is reported, not hidden: no transition on more than one of the suite's flights fails.
  const skipped = flights.filter((f) => !f.ran)
  const retried = new Set(skipped.map((f) => f.test))
  console.log(
    `skip rate: ${skipped.length} of ${flights.length} clicks had no transition (${retried.size} flights retried): ${JSON.stringify(skipped)}`,
  )
  expect(flights.length).toBeGreaterThan(0)
  expect(retried.size).toBeLessThanOrEqual(1)
})
