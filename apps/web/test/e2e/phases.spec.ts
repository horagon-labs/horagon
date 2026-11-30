// Honest phases and the receipt (first screen v2 §3.3, §3.5, §10.1, S6) in the real browser, from
// the production build with mocked API routes only: nothing reaches a real host, nothing is sent
// on any chain. The send's three calls are answered here: POST /tx/trade builds an unsigned v0
// transaction the play wallet made for this test pays for, POST /tx/submit names the signed
// transaction's own signature, and GET /tx/{signature} answers as each test plans.
//
// A text watcher, installed before any page script, counts the receipt words ("recorded", "Call
// recorded", "You called", "on chain", "sent", "confirmed") in the whole page's text and
// aria-labels on every DOM change. The route sets `__confirmed` in the page before it lets the confirmed answer through,
// so a count that rises while it is unset is a receipt word shown before the chain said so.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import { Buffer } from 'buffer'
import { runAxe } from './axe'
import { layoutShifts, observeLayoutShifts } from './layout-shift'
import { seedApi, seedGame, seedQuote, seedWallet } from './seed'

const nowSecs = () => Math.floor(Date.now() / 1000)
const HOLD = '[data-block="crown"] button:has([data-progress])'
/** 2026-11-27 01:12:09 UTC, 8:12:09 PM ET: the block time the confirmed answer carries. */
const BLOCK_TIME = Date.UTC(2026, 10, 27, 1, 12, 9) / 1000
const SHOTS = process.env.E2E_SHOTS

interface Watch {
  confirmed: boolean
  armed: boolean
  baseline: number[]
  /** Receipt-word counts above the baseline while not confirmed, with what was on the page. */
  early: Array<{ counts: number[]; at: number }>
  /** The HoldButton's label each time it changed, and whether the chain had confirmed. */
  labels: Array<{ text: string; confirmed: boolean; at: number }>
}

declare global {
  interface Window {
    __watch?: Watch
    __watchArm?: () => void
    __watchCounts?: () => number[]
  }
}

/** The watcher (see the head of this file), on every document the page loads. */
async function watchText(page: Page) {
  await page.addInitScript(() => {
    // §3.3: none of these before the chain answered confirmed (the baseline absorbs the page's own).
    const WORDS = [
      /recorded/gi,
      /Call recorded/g,
      /You called/g,
      /on chain/gi,
      /\bsent\b/gi,
      /\bconfirmed\b/gi,
    ]
    const w: Watch = { confirmed: false, armed: false, baseline: [], early: [], labels: [] }
    window.__watch = w
    const text = () => {
      let out = ''
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) =>
          n.parentElement?.closest('script,style,template,noscript')
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      })
      while (walker.nextNode()) out += `${walker.currentNode.nodeValue}\n`
      for (const el of document.querySelectorAll('[aria-label]')) {
        out += `${el.getAttribute('aria-label')}\n`
      }
      return out
    }
    const counts = () => {
      const t = text()
      return WORDS.map((re) => (t.match(re) ?? []).length)
    }
    window.__watchCounts = counts
    window.__watchArm = () => {
      w.baseline = counts()
      w.armed = true
    }
    const check = () => {
      const hold = document.querySelector('[data-block="crown"] button:has([data-progress])')
      const label = hold?.querySelector('.hold-label')?.childNodes[0]?.nodeValue ?? null
      const last = w.labels.at(-1)
      if (label !== null && last?.text !== label) {
        w.labels.push({ text: label, confirmed: w.confirmed, at: performance.now() })
      }
      if (!w.armed || w.confirmed) return
      const now = counts()
      if (now.some((n, i) => n > (w.baseline[i] ?? 0))) {
        w.early.push({ counts: now, at: performance.now() })
      }
    }
    const start = () =>
      new MutationObserver(check).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['aria-label'],
      })
    if (document.body) start()
    else document.addEventListener('DOMContentLoaded', start)
  })
}

type Final = 'confirmed' | 'failed' | 'never'

interface Plan {
  buildMs?: number
  submitMs?: number
  /** GET /tx/{signature} answers pending this many times, then `final`. */
  pending?: number
  final?: Final
  /** Each gate holds its call until the test opens it. */
  gates?: { build?: Promise<void>; submit?: Promise<void>; confirm?: Promise<void> }
  blockTime?: number | null
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Answers the send's three calls as `plan` says; returns what the page asked for. */
async function mockSend(page: Page, wallet: string, now: number, plan: Plan = {}) {
  const seen = { built: 0, submitted: [] as string[], polls: 0 }
  const pending = plan.pending ?? 3
  await page.route('**/api/v1/tx/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, '')
    const reply = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (req.method() === 'POST' && path === '/tx/trade') {
      seen.built++
      await plan.gates?.build
      await sleep(plan.buildMs ?? 0)
      const message = new TransactionMessage({
        payerKey: new PublicKey(wallet),
        recentBlockhash: bs58.encode(new Uint8Array(32).fill(7)),
        instructions: [],
      }).compileToV0Message()
      const tx = Buffer.from(new VersionedTransaction(message).serialize()).toString('base64')
      return reply({ tx, feePayer: wallet, quote: seedQuote(now), expiresAt: Date.now() + 60_000 })
    }
    if (req.method() === 'POST' && path === '/tx/submit') {
      await plan.gates?.submit
      await sleep(plan.submitMs ?? 0)
      const { tx } = req.postDataJSON() as { tx: string }
      const signed = VersionedTransaction.deserialize(Buffer.from(tx, 'base64'))
      const signature = bs58.encode(signed.signatures[0] ?? new Uint8Array(64))
      seen.submitted.push(signature)
      return reply({ signature })
    }
    if (req.method() === 'GET' && path.startsWith('/tx/')) {
      seen.polls++
      const signature = decodeURIComponent(path.slice('/tx/'.length))
      const pendingNow = { signature, status: 'pending', slot: null, blockTime: null, error: null }
      if (plan.final === 'never' || seen.polls <= pending) return reply(pendingNow)
      if (plan.gates?.confirm) {
        // Held: pending until the test opens the gate.
        let open = false
        void plan.gates.confirm.then(() => {
          open = true
        })
        await Promise.resolve()
        if (!open) return reply(pendingNow)
      }
      if (plan.final === 'failed') {
        return reply({
          signature,
          status: 'failed',
          slot: 412_345_679,
          blockTime: BLOCK_TIME,
          error: {
            code: 'PROGRAM_ERROR',
            message: 'The program refused the swap',
            hint: 'Get a new quote and call again.',
            programCode: 6001,
          },
        })
      }
      // The chain said confirmed: tell the page before it can read the answer.
      await page.evaluate(() => {
        if (window.__watch) window.__watch.confirmed = true
      })
      return reply({
        signature,
        status: 'confirmed',
        slot: 412_345_678,
        blockTime: plan.blockTime === undefined ? BLOCK_TIME : plan.blockTime,
        error: null,
      })
    }
    return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  })
  return seen
}

/** A gate the test opens. */
function gate() {
  let open = () => {}
  const p = new Promise<void>((r) => {
    open = r
  })
  return { p, open }
}

async function openGame(page: Page, plan: Plan = {}) {
  const now = nowSecs()
  await watchText(page)
  const wallet = await seedWallet(page)
  const game = seedGame('live', now)
  const api = await seedApi(page, [game], now, { wallet })
  const send = await mockSend(page, wallet, now, plan)
  await page.goto(`/game/${game.id}`)
  await expect(page.getByRole('button', { name: /^Back BOS · 62%$/ })).toBeVisible()
  return { wallet, api, send, game }
}

/** Opens the crown on BOS (the sheet below 1024 px), ticks the 18+ box, and arms the watcher. */
async function readyCrown(page: Page) {
  await page.getByRole('button', { name: /^Back BOS · 62%$/ }).click()
  const hold = page.locator(HOLD)
  await expect(hold).toBeAttached()
  // The 18+ box shows until this browser ticked it once (a second send in one test skips it).
  const box = page.locator('input[type="checkbox"]')
  if (await box.count()) await box.check()
  await expect(hold).toBeEnabled()
  await page.evaluate(() => window.__watchArm?.())
  return hold
}

/** Holds the mouse on the button past the wind (500 ms), then releases: a call. */
async function holdAndRelease(page: Page) {
  const hold = page.locator(HOLD)
  const box = await hold.boundingBox()
  if (!box) throw new Error('no HoldButton box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(hold).toHaveAttribute('data-wind', 'full')
  await page.waitForTimeout(80)
  await page.mouse.up()
}

const watch = (page: Page) => page.evaluate(() => window.__watch as Watch)

/**
 * Waits out every running 120 ms label crossfade (.xfade): axe reads a label's colour with its
 * opacity, so a label caught mid-fade would read as low contrast that no reader ever settles on.
 */
async function settled(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState !== 'running' ||
          !((a.effect as KeyframeEffect | null)?.target as Element | null)?.matches('.xfade'),
      ),
  )
}

async function axeClean(page: Page, name: string, state: string) {
  await settled(page)
  const r = await runAxe(page, name, state)
  if (r.violations.length) console.log(name, JSON.stringify(r.violations, null, 2))
  expect(r.violations, name).toEqual([])
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  const size = page.viewportSize()
  await page.screenshot({ path: join(SHOTS, `${name}-${size?.width}x${size?.height}.png`) })
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
] as const) {
  test(`phases in order, no receipt word before confirmed, focus to the heading (${vp.width})`, async ({
    page,
  }) => {
    await page.setViewportSize(vp)
    await observeLayoutShifts(page)
    // build 300 ms, submit 400 ms, pending ×3, then confirmed (S6 accept).
    const { send } = await openGame(page, { buildMs: 300, submitMs: 400, pending: 3 })
    const hold = await readyCrown(page)
    // Shifts from the page's own load are the load's gates (helpers.spec); these are the send's.
    const released = await page.evaluate(() => performance.now())
    await holdAndRelease(page)

    // The recording phase names the signature: its explorer link shows before the receipt.
    await expect(hold).toContainText(/Recording your call · \d+ s/)
    const recordingLink = page.locator('[data-recording-link] a')
    await expect(recordingLink).toHaveText('View on explorer')
    expect(await recordingLink.getAttribute('href')).toContain(send.submitted[0])
    await expect(page.locator('[data-sec-tick]')).toBeVisible()

    // The receipt, and the focus on its heading.
    const heading = page.getByRole('heading', { name: 'Call recorded' })
    await expect(heading).toBeVisible()
    await expect(heading).toBeFocused()
    const receipt = page.locator('[data-receipt]')
    await expect(receipt).toContainText('On Solana devnet · play money')
    await expect(receipt).toContainText(
      /You called BOS with 10\.00 play mUSDC at about 63%\. The price after your call: about 63%\./,
    )
    await expect(receipt).toContainText('Pays about 15.80 play mUSDC if BOS wins.')
    await expect(receipt).toContainText(
      /Recorded 8:12:09 PM ET · 01:12:09 UTC · \d+\.\d s after you released/,
    )
    expect(await receipt.getByRole('link', { name: 'View on explorer' }).getAttribute('href')).toBe(
      `https://explorer.solana.com/tx/${send.submitted[0]}?cluster=devnet`,
    )
    // The Raw record: the signature in full, its slot and status.
    await receipt.locator('summary', { hasText: 'Raw record' }).click()
    await expect(receipt.locator('[data-raw-record] .sr-only')).toHaveText(send.submitted[0] ?? '')
    await expect(receipt.locator('[data-raw-record]')).toContainText('412,345,678')
    // The dial keeps the call's receipt ticks.
    await expect(page.locator('[data-call="recorded"] [data-meaning="tick-after"]')).toHaveCount(1)
    // The button rests on the receipt, then reads its words again.
    await expect(hold).toContainText('Hold to call BOS')
    await expect(hold).not.toHaveAttribute('aria-disabled', 'true')

    const w = await watch(page)
    expect(w.early).toEqual([])
    // The watcher sees the words once they are there: "Call recorded" and "You called" now count.
    const after = await page.evaluate(() => window.__watchCounts?.() ?? [])
    expect(after[1]).toBeGreaterThan(w.baseline[1] ?? 0)
    expect(after[2]).toBeGreaterThan(w.baseline[2] ?? 0)
    const texts = w.labels.map((l) => l.text)
    const at = (re: RegExp) => texts.findIndex((t) => re.test(t))
    const order = [
      at(/^Preparing your call…$/),
      at(/^Sending your call…$/),
      at(/^Recording your call · \d+ s$/),
      at(/^Call recorded$/),
    ]
    expect(
      order.every((i) => i >= 0),
      texts.join(' | '),
    ).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // Signing takes milliseconds: if it showed, it showed between preparing and sending.
    const signing = at(/^Signing with your play wallet…$/)
    if (signing >= 0) expect(signing > (order[0] ?? -1) && signing < (order[1] ?? -1)).toBe(true)
    // Nothing else between the release and the receipt: only the phases, the count ticking.
    for (const t of texts.slice(order[0], order[3])) {
      expect(t).toMatch(
        /^(Preparing your call…|Signing with your play wallet…|Sending your call…|Recording your call · \d+ s)$/,
      )
    }
    // "Call recorded" on the button only once the chain had answered confirmed.
    expect(w.labels.filter((l) => /recorded/i.test(l.text)).every((l) => l.confirmed)).toBe(true)
    expect(send.polls).toBe(4)
    // CLS 0 over the send (§11.5): the recording link and the receipt come in at the crown's
    // end, so nothing on the page moves when they arrive, seconds after the release.
    const ls = await layoutShifts(page)
    const late = ls.shifts.filter((x) => x.startTime > released)
    expect(late, JSON.stringify(late)).toEqual([])
  })
}

// Focus never hidden (§10, WCAG 2.4.11): the receipt comes in at the crown's end, which on a
// desktop window is below the fold, under the fixed legal line. Its focused heading must be what
// the eye finds there: the element at the heading's centre is the heading, nothing covers it.
for (const vp of [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const) {
  test(`the receipt's focused heading is in view, under no bar (${vp.width}×${vp.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(vp)
    await openGame(page, { pending: 1 })
    await readyCrown(page)
    await holdAndRelease(page)
    const heading = page.getByRole('heading', { name: 'Call recorded' })
    await expect(heading).toBeFocused()
    const seen = await heading.evaluate((h) => {
      const r = h.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      // The legal line at the window's foot (and the sheet's own, below 1024 px): the highest top.
      const bars = [...document.querySelectorAll('[role="note"]')]
        .map((n) => n.getBoundingClientRect())
        .filter((b) => b.height > 0 && b.bottom >= innerHeight - 1)
      const card = h.closest('[data-receipt]')?.getBoundingClientRect()
      return {
        hit: hit !== null && (hit === h || h.contains(hit)),
        top: r.top,
        bottom: r.bottom,
        barTop: Math.min(innerHeight, ...bars.map((b) => b.top)),
        cardBottom: card?.bottom ?? 0,
        cardHeight: card?.height ?? 0,
        inSheet: h.closest('dialog') !== null,
        innerHeight,
      }
    })
    expect(seen.hit, JSON.stringify(seen)).toBe(true)
    expect(seen.top).toBeGreaterThanOrEqual(56)
    expect(seen.bottom).toBeLessThanOrEqual(seen.barTop)
    // In the page, a card that fits between the bars shows whole: its link and next step are not
    // cut off. In the sheet only the heading is brought into view (call-result.tsx says why).
    if (!seen.inSheet && seen.cardHeight <= seen.barTop - 56) {
      expect(seen.cardBottom, JSON.stringify(seen)).toBeLessThanOrEqual(seen.barTop)
    }
    await shot(page, 's6-receipt-in-view')
  })
}

test('axe is clean at every phase, and the receipt, at 390', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const build = gate()
  const submit = gate()
  const confirm = gate()
  await openGame(page, {
    pending: 0,
    gates: { build: build.p, submit: submit.p, confirm: confirm.p },
  })
  const hold = await readyCrown(page)
  await holdAndRelease(page)
  await expect(hold).toContainText('Preparing your call…')
  await axeClean(page, 'axe-s6-preparing-390', 'S6 preparing')
  await shot(page, 's6-preparing')
  build.open()
  await expect(hold).toContainText('Sending your call…')
  await axeClean(page, 'axe-s6-sending-390', 'S6 sending')
  submit.open()
  await expect(hold).toContainText(/Recording your call · \d+ s/)
  await axeClean(page, 'axe-s6-recording-390', 'S6 recording')
  await shot(page, 's6-recording')
  expect((await watch(page)).early).toEqual([])
  confirm.open()
  await expect(page.getByRole('heading', { name: 'Call recorded' })).toBeFocused()
  // The button rests 900 ms on the receipt, then its label crossfades back: axe the card after
  // that swap, so the crossfade never lands inside axe's run.
  await expect(hold).toContainText('Hold to call BOS')
  await axeClean(page, 'axe-s6-receipt-390', 'S6 receipt')
  await shot(page, 's6-receipt')
  await page.locator('[data-raw-record] summary').click()
  await axeClean(page, 'axe-s6-raw-record-390', 'S6 receipt, Raw record open')
  await shot(page, 's6-raw-record')
})

test('a blockTime of null says the slot instead', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openGame(page, { pending: 1, blockTime: null })
  await readyCrown(page)
  await holdAndRelease(page)
  await expect(page.locator('[data-receipt-time]')).toHaveText(
    /^Recorded at slot 412,345,678 · \d+\.\d s after you released$/,
  )
})

test('landed and failed: an alert, the play wallet paid the fee, no receipt word', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openGame(page, { pending: 1, final: 'failed' })
  const hold = await readyCrown(page)
  await holdAndRelease(page)
  const box = page.locator('[data-landed-failed]')
  await expect(box).toBeVisible()
  await expect(box).toHaveAttribute('role', 'alert')
  await expect(box).toContainText('Your call did not go through')
  await expect(box).toContainText('PROGRAM_ERROR · The program refused the swap')
  // What to do now: the API's hint, on its own line.
  await expect(box.locator('[data-landed-hint]')).toHaveText('Get a new quote and call again.')
  // These mocks build with the play wallet as fee payer: the claim is never made then.
  await expect(box).not.toContainText('Nothing left your wallet')
  await expect(hold).toContainText('Hold to call BOS')
  expect((await watch(page)).early).toEqual([])
  await expect(page.getByRole('heading', { name: 'Call recorded' })).toHaveCount(0)
  await axeClean(page, 'axe-s6-failed-390', 'S6 landed and failed')
  await shot(page, 's6-failed')
})

test('unsure after 60 s: the card, polite, with the explorer, no receipt word', async ({
  page,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const { send } = await openGame(page, { final: 'never' })
  const hold = await readyCrown(page)
  await holdAndRelease(page)
  await expect(hold).toContainText(/Recording your call · \d+ s/)
  const card = page.locator('[data-unsure]')
  await expect(card).toBeVisible({ timeout: 90_000 })
  await expect(card).toContainText('Your call may still land')
  await expect(card).toContainText('Solana devnet has not answered in 60 s.')
  expect(await card.getByRole('link', { name: 'View on explorer' }).getAttribute('href')).toContain(
    send.submitted[0],
  )
  await expect(card).not.toHaveAttribute('role', 'alert')
  // The crown's one polite region says it.
  await expect(page.locator('[data-crown-part="send"] [aria-live="polite"]')).toHaveText(
    'Your call may still land',
  )
  await expect(page.locator('[data-call="unsure"] [data-form="dot-outline"]')).toHaveCount(1)
  expect((await watch(page)).early).toEqual([])
  await axeClean(page, 'axe-s6-unsure-390', 'S6 unsure')
  await shot(page, 's6-unsure')
})

test('the sheet closed during the send: one line under the Pusher, focus not moved', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const confirm = gate()
  await openGame(page, { pending: 0, gates: { confirm: confirm.p } })
  const hold = await readyCrown(page)
  await holdAndRelease(page)
  await expect(hold).toContainText(/Recording your call · \d+ s/)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  const focused = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))
  confirm.open()
  const line = page.locator('[data-receipt-line]')
  await expect(line).toHaveText('Your call on BOS is recorded · View receipt')
  // Said by the page's polite region; the focus stays where it was.
  await expect(
    page.locator('[data-block="crown"] > p[aria-live="polite"]', {
      hasText: 'Your call on BOS is recorded',
    }),
  ).toHaveCount(1)
  expect(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))).toBe(focused)
  expect((await watch(page)).early).toEqual([])
  await axeClean(page, 'axe-s6-line-390', 'S6 receipt line under the Pusher')
  await shot(page, 's6-line')
  // "View receipt" opens the sheet on the receipt, its heading focused.
  await line.getByRole('button', { name: 'View receipt' }).click()
  await expect(page.getByRole('heading', { name: 'Call recorded' })).toBeFocused()
  await expect(line).toHaveCount(0)
})

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`the call's motion under ${motion}: the seconds tick and the receipt's ◆`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({ reducedMotion: motion })
    const confirm = gate()
    await openGame(page, { pending: 0, gates: { confirm: confirm.p } })
    const hold = await readyCrown(page)
    await holdAndRelease(page)
    await expect(hold).toContainText(/Recording your call · \d+ s/)
    const tick = await page.locator('[data-sec-tick]').evaluate((el) =>
      el.getAnimations().map((a) => ({
        name: (a as CSSAnimation).animationName,
        // A CSS animation's steps are its keyframes' timing function.
        easing: getComputedStyle(el).animationTimingFunction,
        iterations: a.effect?.getTiming().iterations,
      })),
    )
    if (motion === 'reduce') {
      // Reduced: the tick stands still; the count still updates.
      expect(tick).toEqual([])
    } else {
      expect(tick).toEqual([{ name: 'sec-tick', easing: 'steps(1)', iterations: Infinity }])
    }
    confirm.open()
    const entry = page.locator('[data-receipt-face] [data-entry]')
    await expect(entry).toHaveCount(1)
    const anims = await entry.evaluate((el) =>
      el.getAnimations().map((a) => ({
        name: (a as CSSAnimation).animationName,
        duration: a.effect?.getTiming().duration,
      })),
    )
    // Read at once: the ◆ lands in 420 ms (spring, transform) or fades in 120 ms (reduced).
    if (anims.length) {
      expect(anims).toEqual(
        motion === 'reduce'
          ? [{ name: 'xfade-in', duration: 120 }]
          : [{ name: 'entry-in', duration: 420 }],
      )
    }
    const css = await entry.evaluate((el) => getComputedStyle(el).animationName)
    expect(css).toBe(motion === 'reduce' ? 'xfade-in' : 'entry-in')
  })
}

test.describe('S6 shots', () => {
  test.skip(!SHOTS, 'set E2E_SHOTS to a folder to take the shots')
  for (const vp of [
    { width: 375, height: 812 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ] as const) {
    test(`receipt shots at ${vp.width}×${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp)
      const confirm = gate()
      await openGame(page, { pending: 0, gates: { confirm: confirm.p } })
      const hold = await readyCrown(page)
      await holdAndRelease(page)
      await expect(hold).toContainText(/Recording your call · \d+ s/)
      await shot(page, 'm-recording')
      confirm.open()
      const heading = page.getByRole('heading', { name: 'Call recorded' })
      await expect(heading).toBeFocused()
      await expect(hold).toContainText('Hold to call BOS')
      await heading.scrollIntoViewIfNeeded()
      await shot(page, 'm-receipt')
      await page.locator('[data-raw-record] summary').click()
      await page.locator('[data-raw-record]').scrollIntoViewIfNeeded()
      await shot(page, 'm-raw-record')
      await page.screenshot({
        path: join(SHOTS ?? '', `m-full-${vp.width}x${vp.height}.png`),
        fullPage: true,
      })
    })
    test(`failed and line shots at ${vp.width}×${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp)
      await openGame(page, { pending: 1, final: 'failed' })
      await readyCrown(page)
      await holdAndRelease(page)
      await expect(page.locator('[data-landed-failed]')).toBeVisible()
      await page.locator('[data-landed-failed]').scrollIntoViewIfNeeded()
      await shot(page, 'm-failed')
      if (vp.width >= 1024) return
      const confirm = gate()
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await openGame(page, { pending: 0, gates: { confirm: confirm.p } })
      await readyCrown(page)
      await holdAndRelease(page)
      await expect(page.locator(HOLD)).toContainText(/Recording your call/)
      await page.keyboard.press('Escape')
      confirm.open()
      await expect(page.locator('[data-receipt-line]')).toBeVisible()
      await shot(page, 'm-line')
    })
  }
})
