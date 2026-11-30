// The crown in reach (first-screen v2 S4, spec 3.7, 11.3, 11.5), on a production build:
//   pnpm --filter @horagon/web build
//   PLAYWRIGHT_CORE=<a playwright-core folder> AXE_SOURCE=<axe.min.js> node test/e2e/crown-placement.e2e.mjs
// It prints one line per check and a JSON summary, and exits 1 when any check fails.
// Placement: the Pusher's bottom at least 8 px above the banner's top at 390x844 and 375x812;
// the sheet's HoldButton at least 8 px above the sheet footer; the inline HoldButton at or above
// the banner's top (y 763) at 1280x800, its panel within the fixed 784 px slot. States: live,
// closing, pre-tip with the market open, and Practice live both with no one else trading it and
// with the reference agent trading it (the usual case), each with and without the 18+ box and the
// Reconnecting line; at 1280 also with the hint filled (no balance, a failing quote).
// Then: a 20 px default font at 1200x900 (lg is 64rem = 1280 px there, so the Pusher must open
// the sheet), CLS on sheet open and on a live /game at 1280 with the lazy chunks held back 3 s,
// the sheet skeleton within one frame, the time until the first sheet's controls work at 4x CPU
// on a slow network (against R23), the first-load markers on the network, and axe.
import {
  axe,
  bannerTop,
  delayChunks,
  fixtures,
  inFirstViewport,
  loadPlaywright,
  mockApi,
  seedStorage,
  startServer,
  testBurner,
  watchShifts,
} from './harness.mjs'

const { detail, game, market, activity, NOW } = fixtures
const iso = (s) => new Date(s * 1000).toISOString()
const agent = { swaps: 22, wallets: 1, volumeUsdc: '840', wallet: activity().agent.wallet }

/** The four states of spec 3.7, from the unit fixtures; every market still trades. */
const STATES = {
  live: { game: detail({ activity: activity({ agent }) }), startTs: NOW - 3_730 },
  closing: {
    game: detail({ markets: [market({ endTs: NOW + 252 })], activity: activity({ agent }) }),
    startTs: NOW - 7_000,
  },
  pre: {
    game: detail({
      ...game({
        status: 'scheduled',
        scheduledTipoff: iso(NOW + 1_800),
        homeScore: 0,
        awayScore: 0,
        period: 0,
        clockSecs: null,
        markets: [market({ endTs: NOW + 1_800 + 7_800, price: 0.62 })],
      }),
      activity: activity({ agent: { ...agent, swaps: 3, volumeUsdc: '120' } }),
    }),
    startTs: NOW - 1_800,
  },
  // No one else trades this replay: the note says so, and who moved is not shown (R8).
  practice: {
    game: detail({ id: 'practice-401810001pa', league: 'PRACTICE', activity: activity({ agent }) }),
    startTs: NOW - 900,
    counterparty: 'none',
  },
  // The agent trades it (the usual case): who moved under the dial and the bot's commit line.
  'practice+agent': {
    game: detail({ id: 'practice-401810001pa', league: 'PRACTICE', activity: activity({ agent }) }),
    startTs: NOW - 900,
    counterparty: 'agent',
  },
}

/** The inline slot from 1024 px (lg:min-h-[49rem] at a 16 px default font). */
const SLOT_PX = 784
/** R23's stated cost of loading the crown on intent: 50-150 ms before the sheet's controls work. */
const R23_MS = 150
/** The lazy chunks, by the markers of spec 11.4. */
const CROWN_MARKER = 'Worst case (price moves'
const CHART_MARKER = 'tv-lightweight-charts'

const MOBILE = [
  { width: 390, height: 844 },
  { width: 375, height: 812 },
]
const DESKTOP = { width: 1280, height: 800 }
const GAP = 8

const results = []
const check = (name, ok, info) => {
  results.push({ name, ok, info })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(info)}`)
}

const { chromium } = await loadPlaywright()
const server = await startServer(Number(process.env.PORT ?? 3217))
const browser = await chromium.launch()
const burner = testBurner()

/**
 * A fresh context and page on one state, waiting for the game screen's Pusher. `scenario` adds
 * to the state's API answers (`balance`, `quoteFails`); `shifts` starts a layout-shift observer
 * before any page script, and `hold` holds back the chunks with those markers by 3 s.
 */
async function open(
  state,
  viewport,
  { ageNeeded = false, stale = false, scenario = {}, shifts = false, hold = [], fontPx } = {},
) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
  await seedStorage(context, burner, { ageNeeded })
  const s = STATES[state]
  const log = await mockApi(context, { ...s, ...scenario, failAfter: stale ? 1 : undefined })
  const watch = shifts ? await watchShifts(context) : null
  const landed = hold.length ? await delayChunks(context, hold, 3_000) : []
  const page = await context.newPage()
  if (fontPx) {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Page.enable')
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: fontPx } })
  }
  await page.clock.setFixedTime(new Date(NOW * 1000))
  await page.goto(`${server.base}/game/${s.game.id}`)
  await page.locator('[data-pusher] button').first().waitFor()
  if (stale) await page.getByText('Reconnecting…').first().waitFor({ timeout: 15_000 })
  // A Practice page reads who else trades it from GET /practice: wait for that answer's mark.
  if (s.counterparty === 'none') await page.locator('[data-counterparty="none"]').waitFor()
  if (s.counterparty === 'agent') await page.locator('[data-who-moved]').waitFor()
  // The wallet's balance has loaded: the crown shows its real first state, not the wait line.
  await page.waitForFunction(() => !document.querySelector('[data-wallet-wait]'), null, {
    timeout: 15_000,
  })
  return {
    context,
    page,
    log,
    landed,
    shifts: watch ? () => watch.read(page) : null,
  }
}

const tag = (state, v, o) =>
  `${state} ${v.width}x${v.height}${o.ageNeeded ? ' +18' : ''}${o.stale ? ' +reconnecting' : ''}${
    o.label ? ` ${o.label}` : ''
  }`

/** The sheet's parts in DOM order, each with its top: the visual order must be the same. */
const sheetParts = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('dialog[open] [data-crown-part], dialog[open] [role="slider"]')]
      .filter((n) => n.getClientRects().length > 0)
      .map((n) => ({
        part: n.getAttribute('data-crown-part') ?? 'slider',
        top: n.getBoundingClientRect().top,
      })),
  )

const MATRIX = []
for (const state of Object.keys(STATES)) {
  for (const ageNeeded of [false, true]) {
    for (const stale of [false, true]) MATRIX.push({ state, ageNeeded, stale })
  }
}

// Placement below 1024 px: the Pusher in the first viewport, then the sheet's HoldButton.
for (const v of MOBILE) {
  for (const { state, ...o } of MATRIX) {
    const { context, page } = await open(state, v, o)
    const banner = await bannerTop(page)
    const pusher = await inFirstViewport(page.locator('[data-pusher]'), { banner: banner.top })
    check(`pusher above the fold: ${tag(state, v, o)}`, pusher.room >= GAP, {
      pusherBottom: Math.round(pusher.bottom),
      bannerTop: banner.top,
      bannerHeight: banner.height,
      room: Math.round(pusher.room),
    })
    await page.locator('[data-pusher] button').first().click()
    const send = page.locator('dialog[open] [data-crown-panel] [data-crown-part="send"]')
    await send.waitFor()
    const hold = await send.boundingBox()
    const footer = await page.locator('dialog[open] [data-sheet-footer]').boundingBox()
    const parts = await sheetParts(page)
    const focus = await page.evaluate(() => document.activeElement?.getAttribute('role'))
    const ordered = parts.every((p, i) => i === 0 || p.top >= parts[i - 1].top)
    check(
      `sheet HoldButton above the footer: ${tag(state, v, o)}`,
      footer.y - (hold.y + hold.height) >= GAP,
      {
        holdBottom: Math.round(hold.y + hold.height),
        footerTop: Math.round(footer.y),
        room: Math.round(footer.y - hold.y - hold.height),
      },
    )
    check(
      `sheet DOM order = visual order, focus on the slider: ${tag(state, v, o)}`,
      ordered && focus === 'slider',
      {
        parts: parts.map((p) => p.part).join(','),
        focus,
      },
    )
    await context.close()
  }
}

// Placement from 1024 px: the inline HoldButton at or above the banner's top, and the panel
// within its fixed slot, also with the hint area filled by what arrives with no input: no
// balance (the check line and its faucet button) and a failing quote (the error line), in the
// API's own words and as a 503 page from in front of it, whose SDK line names the request. Then the one that lands seconds after a press, past the 500 ms that
// excuses a shift: no balance and a faucet that does not answer. That one never shows the 18+
// box: the faucet goes only once the box is ticked, and a ticked box leaves.
const HINTED = [
  { label: 'no balance', scenario: { balance: '0' } },
  { label: 'quote fails', scenario: { quoteFails: true } },
  { label: 'quote 503 page', scenario: { quoteFails: 'edge' } },
]
const INLINE = [
  ...MATRIX,
  ...['live', 'closing', 'practice+agent'].flatMap((state) => [
    ...HINTED.flatMap((h) => [false, true].map((ageNeeded) => ({ state, ageNeeded, ...h }))),
    {
      state,
      ageNeeded: false,
      label: 'no balance, faucet fails',
      scenario: { balance: '0', faucetFails: true },
      faucet: true,
    },
  ]),
]
for (const { state, ...o } of INLINE) {
  const { context, page } = await open(state, DESKTOP, o)
  const banner = await bannerTop(page)
  const send = page.locator(
    '[data-crown-slot="inline"] [data-crown-panel] [data-crown-part="send"]',
  )
  await send.waitFor()
  if (o.scenario) {
    await page.waitForFunction(
      () =>
        (document.querySelector('[data-crown-slot="inline"] [data-crown-part="hint"]')?.textContent
          ?.length ?? 0) > 0,
      null,
      { timeout: 15_000 },
    )
  }
  if (o.faucet) {
    await page.locator('[data-crown-slot="inline"] [data-crown-part="hint"] button').click()
    await page
      .locator('[data-crown-slot="inline"] [data-crown-part="hint"] [role="alert"]')
      .waitFor({ timeout: 15_000 })
  }
  const hold = await inFirstViewport(send, { banner: banner.top })
  const age = await page.locator('[data-crown-slot="inline"] [data-crown-part="age"]').count()
  // The slot's height is fixed, and the panel fits inside it: a taller panel would spill.
  const fit = await page.evaluate(() => {
    const slot = document.querySelector('[data-crown-slot="inline"]')
    const panel = slot?.querySelector('[data-crown-panel]')
    const hint = slot?.querySelector('[data-crown-part="hint"]')
    return {
      slot: slot?.getBoundingClientRect().height,
      panel: panel?.getBoundingClientRect().height,
      hint: hint?.textContent ?? '',
    }
  })
  check(
    `inline HoldButton above the fold, panel in its slot: ${tag(state, DESKTOP, o)}`,
    hold.room >= 0 && age === (o.ageNeeded ? 1 : 0) && fit.slot === SLOT_PX && fit.panel <= SLOT_PX,
    {
      holdBottom: Math.round(hold.bottom),
      bannerTop: banner.top,
      ageBox: age === 1,
      slot: Math.round(fit.slot),
      panel: Math.round(fit.panel),
      hint: fit.hint.slice(0, 120),
    },
  )
  await context.close()
}

// A 20 px default font at 1200x900 (WCAG 1.4.4): lg is 64rem = 1280 px there, so the CSS keeps
// one column and hides the inline slot; the Pusher must open the sheet and show its HoldButton.
{
  const { context, page } = await open('live', { width: 1200, height: 900 }, { fontPx: 20 })
  const before = await page.evaluate(() => ({
    lg: matchMedia('(min-width: 64rem)').matches,
    px1024: matchMedia('(min-width: 1024px)').matches,
    slot: (() => {
      const el = document.querySelector('[data-crown-slot="inline"]')
      return el ? getComputedStyle(el).display : null
    })(),
  }))
  await page.locator('[data-pusher] button').first().click()
  const send = page.locator('dialog[open] [data-crown-panel] [data-crown-part="send"]')
  const shown = await send
    .waitFor({ timeout: 10_000 })
    .then(() => send.isVisible())
    .catch(() => false)
  check(
    '20 px default font at 1200x900: the Pusher opens the sheet with its HoldButton',
    shown && before.px1024 && !before.lg && before.slot === 'none',
    { ...before, holdVisible: shown },
  )
  await context.close()
}

// CLS 0 when the sheet opens, the crown chunk held back 3 s: the skeleton, then the panel.
{
  const { context, page, shifts, landed } = await open('live', MOBILE[0], {
    ageNeeded: true,
    shifts: true,
    hold: [CROWN_MARKER],
  })
  await page.locator('[data-pusher] button').first().click()
  await page.locator('dialog[open] [data-crown-skeleton]').waitFor()
  await page.locator('dialog[open] [data-crown-panel]').waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1_000)
  const s = await shifts()
  check(
    'CLS 0 on sheet open (390x844, crown chunk held 3 s)',
    s.raw === 0 && s.gameAt !== null && landed.length > 0,
    { ...s, held: landed.map((l) => l.marker) },
  )
  await context.close()
}

// CLS 0 on a live /game at 1280: the inline crown lands on idle (its chunk held 3 s, so it lands
// while the observer runs), then the tape's chart after a wheel (held 3 s too).
for (const ageNeeded of [false, true]) {
  const { context, page, shifts, landed } = await open('live', DESKTOP, {
    ageNeeded,
    shifts: true,
    hold: [CROWN_MARKER, CHART_MARKER],
  })
  const early = await page.locator('[data-crown-slot="inline"] [data-crown-skeleton]').count()
  await page.locator('[data-crown-slot="inline"] [data-crown-panel]').waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1_000)
  await page.mouse.move(400, 400)
  await page.mouse.wheel(0, 300)
  await page.locator('[data-tape="chart"]').waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1_000)
  const s = await shifts()
  check(
    `CLS 0 on a live /game at 1280${ageNeeded ? ' +18' : ''} (crown and chart chunks held 3 s)`,
    s.raw === 0 && s.gameAt !== null && early === 1 && landed.length === 2,
    { ...s, skeletonFirst: early === 1, held: landed.map((l) => l.marker) },
  )
  await context.close()
}

// The sheet's skeleton opens within one frame of the press, the panel's code not loaded yet.
for (const throttle of [1, 4]) {
  const { context, page } = await open('live', MOBILE[0])
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })
  const r = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const button = document.querySelector('[data-pusher] button')
        const t0 = performance.now()
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        button.click()
        requestAnimationFrame(() => {
          const d = document.querySelector('[data-block="crown"] dialog')
          resolve({
            open: d?.open === true,
            skeleton: d?.querySelector('[data-crown-skeleton]') !== null,
            panel: d?.querySelector('[data-crown-panel]') !== null,
            ms: performance.now() - t0,
          })
        })
      }),
  )
  check(
    `sheet skeleton in the first frame (${throttle}x CPU)`,
    r.open && (r.skeleton || r.panel),
    r,
  )
  await context.close()
}

// The time until the first sheet's controls work: 4x CPU and a slow 4G-like network (150 ms
// RTT, 1.6 Mbps down), cold cache. "Work" = the bezel slider focused and the HoldButton drawn.
{
  const context = await browser.newContext({ viewport: MOBILE[0], deviceScaleFactor: 1 })
  await seedStorage(context, burner, { ageNeeded: false })
  await mockApi(context, STATES.live)
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(NOW * 1000))
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.goto(`${server.base}/game/${STATES.live.game.id}`)
  await page.locator('[data-pusher] button').first().waitFor({ timeout: 60_000 })
  await page.waitForFunction(() => !document.querySelector('[data-wallet-wait]'), null, {
    timeout: 60_000,
  })
  const r = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const button = document.querySelector('[data-pusher] button')
        const t0 = performance.now()
        let skeletonAt = null
        const tick = () => {
          const d = document.querySelector('dialog[open]')
          if (skeletonAt === null && d?.querySelector('[data-crown-skeleton]')) {
            skeletonAt = performance.now() - t0
          }
          const ready =
            d?.querySelector('[data-crown-part="send"] button') &&
            document.activeElement?.getAttribute('role') === 'slider'
          if (ready) resolve({ skeletonMs: skeletonAt, controlsMs: performance.now() - t0 })
          else requestAnimationFrame(tick)
        }
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        button.click()
        requestAnimationFrame(tick)
      }),
  )
  // Measured, not gated (S4 accept): R23 put this cost at 50-150 ms; the line says how far off.
  check('first sheet controls work (4x CPU, 150 ms RTT, 1.6 Mbps)', r.controlsMs > 0, {
    skeletonMs: r.skeletonMs === null ? null : Math.round(r.skeletonMs),
    controlsMs: Math.round(r.controlsMs),
    r23Ms: R23_MS,
    overR23Ms: Math.max(0, Math.round(r.controlsMs - R23_MS)),
  })
  await context.close()
}

// First load on the network: neither the chart nor the crown panel comes before intent.
{
  const context = await browser.newContext({ viewport: MOBILE[0], deviceScaleFactor: 1 })
  await seedStorage(context, burner, { ageNeeded: false })
  await mockApi(context, STATES.live)
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(NOW * 1000))
  const bodies = []
  page.on('response', async (res) => {
    if (!res.url().endsWith('.js')) return
    try {
      bodies.push({ url: res.url(), text: await res.text(), at: Date.now() })
    } catch {
      // a navigation dropped it
    }
  })
  const has = (marker) => bodies.filter((b) => b.text.includes(marker)).map((b) => b.url)
  await page.goto(`${server.base}/game/${STATES.live.game.id}`)
  await page.locator('[data-pusher] button').first().waitFor()
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(2_000)
  const first = { chart: has(CHART_MARKER), crown: has(CROWN_MARKER) }
  check(
    'no tv-lightweight-charts and no crown panel on the first load (390)',
    first.chart.length === 0 && first.crown.length === 0,
    first,
  )
  await page.mouse.move(200, 400)
  await page.mouse.wheel(0, 600)
  await page.locator('[data-tape="chart"]').waitFor()
  await page.locator('[data-pusher] button').first().dispatchEvent('pointerdown')
  await page.waitForTimeout(1_500)
  const later = {
    chart: has(CHART_MARKER).length,
    crown: has(CROWN_MARKER).length,
  }
  check(
    'the chart after the first scroll, the crown on the Pusher intent',
    later.chart > 0 && later.crown > 0,
    later,
  )
  await context.close()
}

// axe on the page, the open sheet and the inline crown (with the 18+ box).
if (process.env.AXE_SOURCE) {
  for (const [name, state, v, o, step] of [
    ['page 390x844', 'live', MOBILE[0], {}, null],
    ['sheet 390x844 +18', 'live', MOBILE[0], { ageNeeded: true }, 'sheet'],
    ['inline 1280x800 +18', 'live', DESKTOP, { ageNeeded: true }, 'inline'],
    ['practice 390x844', 'practice', MOBILE[0], {}, null],
    ['practice+agent 390x844', 'practice+agent', MOBILE[0], {}, null],
  ]) {
    const { context, page } = await open(state, v, o)
    if (step === 'sheet') {
      await page.locator('[data-pusher] button').first().click()
      await page.locator('dialog[open] [data-crown-panel]').waitFor()
    }
    if (step === 'inline')
      await page.locator('[data-crown-slot="inline"] [data-crown-panel]').waitFor()
    const violations = await axe(page)
    check(`axe clean: ${name}`, violations.length === 0, violations)
    await context.close()
  }
} else {
  check('axe (AXE_SOURCE not set)', false, 'skipped')
}

await browser.close()
server.stop()
const failed = results.filter((r) => !r.ok)
console.log(JSON.stringify({ checks: results.length, failed: failed.length }))
process.exit(failed.length ? 1 : 0)
