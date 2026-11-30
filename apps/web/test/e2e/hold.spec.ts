// Wind and release in the real browser (first screen v2 §3.2, §3.6, §9, S5). Keyboard only, from
// /game to a receipt: Tab to the Pusher, Enter, Tab to the 18+ box, Space, Tab to the HoldButton,
// hold Space until the ring closes, release; the send builds, signs with the play wallet made for
// this test, submits and waits, and the receipt's heading takes the focus and links its
// transaction. The button keeps the focus while the send is out (aria-disabled), and the zod
// that comes with the signer logs no CSP violation. Then reduced motion: nothing rotates or
// shakes, the ring fills by opacity. Seeded and mocked API answers only (test/e2e/seed.ts and
// the /tx routes below): nothing reaches a real host, nothing is sent on any chain.
import { expect, type Locator, type Page, test } from '@playwright/test'
import { PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import { Buffer } from 'buffer'
import { seedApi, seedGame, seedQuote, seedWallet } from './seed'

const nowSecs = () => Math.floor(Date.now() / 1000)

const HOLD = '[data-block="crown"] button:has([data-progress])'

/** Every console line or page error about the CSP. */
function cspWatch(page: Page) {
  const csp: string[] = []
  const hit = (text: string) => {
    if (/Content Security Policy|unsafe-eval|EvalError/i.test(text)) csp.push(text)
  }
  page.on('console', (msg) => hit(msg.text()))
  page.on('pageerror', (err) => hit(err.message))
  return csp
}

/**
 * Answers the send's three calls: POST /tx/trade builds an unsigned v0 transaction the play wallet
 * pays for, POST /tx/submit takes the signed one and names its real signature, and GET /tx/{sig}
 * says pending `pending` times, then confirmed.
 */
async function mockSend(page: Page, wallet: string, now: number, pending = 2) {
  const seen = { built: 0, submitted: [] as string[], polls: 0, signer: null as string | null }
  await page.route('**/api/v1/tx/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, '')
    const reply = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (req.method() === 'POST' && path === '/tx/trade') {
      seen.built++
      const message = new TransactionMessage({
        payerKey: new PublicKey(wallet),
        recentBlockhash: bs58.encode(new Uint8Array(32).fill(7)),
        instructions: [],
      }).compileToV0Message()
      const tx = Buffer.from(new VersionedTransaction(message).serialize()).toString('base64')
      return reply({ tx, feePayer: wallet, quote: seedQuote(now), expiresAt: Date.now() + 60_000 })
    }
    if (req.method() === 'POST' && path === '/tx/submit') {
      const { tx } = req.postDataJSON() as { tx: string }
      const signed = VersionedTransaction.deserialize(Buffer.from(tx, 'base64'))
      const sig = signed.signatures[0] ?? new Uint8Array(64)
      seen.signer = signed.message.staticAccountKeys[0]?.toBase58() ?? null
      const signature = bs58.encode(sig)
      seen.submitted.push(signature)
      return reply({ signature })
    }
    if (req.method() === 'GET' && path.startsWith('/tx/')) {
      seen.polls++
      const signature = decodeURIComponent(path.slice('/tx/'.length))
      const done = seen.polls > pending
      return reply({
        signature,
        status: done ? 'confirmed' : 'pending',
        slot: done ? 1 : null,
        blockTime: null,
        error: null,
      })
    }
    return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  })
  return seen
}

/** Presses Tab until the focused element matches `selector` (keyboard only, no clicks). */
async function tabTo(page: Page, selector: string, text = '', max = 80) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    const there = await page.evaluate(
      ([s, t]) => {
        const el = document.activeElement
        return (el?.matches(s) ?? false) && (el?.textContent ?? '').includes(t)
      },
      [selector, text] as const,
    )
    if (there) return
  }
  throw new Error(`Tab never reached ${selector} ${text}`)
}

async function openGame(page: Page) {
  const now = nowSecs()
  const wallet = await seedWallet(page)
  const game = seedGame('live', now)
  const api = await seedApi(page, [game], now, { wallet })
  const send = await mockSend(page, wallet, now)
  await page.goto(`/game/${game.id}`)
  await expect(page.getByRole('button', { name: /^Back BOS · 62%$/ })).toBeVisible()
  return { wallet, api, send }
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
] as const) {
  test(`keyboard only at ${vp.width}×${vp.height}: Pusher, 18+, hold Space, release, receipt`, async ({
    page,
  }) => {
    await page.setViewportSize(vp)
    const csp = cspWatch(page)
    const { wallet, api, send } = await openGame(page)
    await tabTo(page, '[data-block="crown"] button', 'Back BOS')
    await page.keyboard.press('Enter')
    // The crown panel loads on intent (its own chunk): Tab once its 18+ box is there, as a reader
    // would, not through the skeleton that stands in for it.
    await expect(page.locator('[data-block="crown"] input[type="checkbox"]')).toBeAttached()
    await tabTo(page, 'input[type="checkbox"]')
    await page.keyboard.press('Space')
    await expect(page.locator('input[type="checkbox"]:focus')).toBeChecked()
    const hold = page.locator(HOLD)
    // The quote landed and the wallet holds 1,000 play mUSDC: the hold can act.
    await expect(hold).toBeEnabled()
    await tabTo(page, HOLD)
    await expect(hold).toBeFocused()

    // An early Space release calls nothing and says how.
    await page.keyboard.down('Space')
    await page.waitForTimeout(200)
    await page.keyboard.up('Space')
    await expect(hold).toContainText('Hold until the ring closes, then release')
    expect(send.built).toBe(0)

    // Held past 500 ms: the ring closes, the label says so, the release calls.
    await page.keyboard.down('Space')
    await expect(hold).toHaveAttribute('data-wind', 'full')
    await expect(hold).toContainText('Release to call BOS')
    await page.keyboard.up('Space')

    // The send is out: the button keeps the focus, is aria-disabled, not disabled.
    await expect(hold).toHaveAttribute('aria-disabled', 'true')
    await expect(hold).toBeFocused()
    expect(await hold.evaluate((b) => (b as HTMLButtonElement).disabled)).toBe(false)

    // The receipt (S6): its heading takes the focus, and it links its transaction.
    const heading = page.getByRole('heading', { name: 'Call recorded' })
    await expect(heading).toBeFocused()
    const receipt = page.locator('[data-receipt]').getByRole('link', { name: 'View on explorer' })
    await expect(receipt).toBeVisible()
    expect(send.built).toBe(1)
    expect(send.submitted).toHaveLength(1)
    expect(send.signer).toBe(wallet)
    expect(await receipt.getAttribute('href')).toContain(send.submitted[0])
    expect(send.polls).toBeGreaterThan(2)
    await expect(hold).not.toHaveAttribute('aria-disabled', 'true')

    // zod came with the signer, under jitless, and logged nothing about the CSP.
    expect(
      await page.evaluate(
        () =>
          (globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig
            ?.jitless,
      ),
    ).toBe(true)
    expect(csp).toEqual([])
    expect(api.unanswered.filter((p) => !p.startsWith('POST /tx/'))).toEqual([])
  })
}

/** What the bezel's ring and the button draw at one moment, read in the page. */
function drawn(b: Element) {
  const ring = b.querySelector<HTMLElement>('.wind')
  const opacity = Number(ring ? getComputedStyle(ring).opacity : '0')
  const halves = [...b.querySelectorAll<HTMLElement>('.wind i')]
  const s = ring ? getComputedStyle(ring) : null
  const ms = (v: string) =>
    Math.max(
      0,
      ...v.split(',').map((t) => Number.parseFloat(t) * (t.trim().endsWith('ms') ? 1 : 1000)),
    )
  // The longest transition or animation on any element of the button but the ring, in ms.
  let longest = 0
  for (const el of [b, ...b.querySelectorAll<HTMLElement>('*')]) {
    if (el.classList.contains('wind')) continue
    const c = getComputedStyle(el)
    const anim = c.animationName === 'none' ? 0 : ms(c.animationDuration)
    longest = Math.max(longest, ms(c.transitionDuration), anim)
  }
  return {
    opacity,
    ringTransition: `${s?.transitionProperty} ${s?.transitionDuration}`,
    halves: halves.map((i) => getComputedStyle(i).transform),
    halfDurations: halves.map((i) => getComputedStyle(i).transitionDuration),
    button: getComputedStyle(b).transform,
    animations: b
      .getAnimations({ subtree: true })
      .map((a) =>
        'animationName' in a
          ? (a as CSSAnimation).animationName
          : `transition ${(a as CSSTransition).transitionProperty}`,
      ),
    longest,
  }
}
type Drawn = ReturnType<typeof drawn>

const wind = (hold: Locator) => hold.evaluate(drawn)

/**
 * Presses the mouse on the button for `ms` (between 250 and 500: an early release) and returns
 * what it drew `at` ms into the press, sampled in the page so the read takes no press time.
 */
async function pressEarly(page: Page, hold: Locator, at: number, ms = 340): Promise<Drawn> {
  // A string evaluate runs through the debugger, not the page's CSP (which has no unsafe-eval).
  await page.evaluate(`window.__read = ${drawn.toString()}`)
  await hold.evaluate((b, at) => {
    const w = window as { __read?: (b: Element) => unknown; __drawn?: unknown }
    b.addEventListener('pointerdown', () => setTimeout(() => (w.__drawn = w.__read?.(b)), at), {
      once: true,
    })
  }, at)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
  return page.evaluate(() => (window as { __drawn?: Drawn }).__drawn as Drawn)
}

const IDENTITY = ['none', 'matrix(1, 0, 0, 1, 0, 0)']

async function readyHold(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openGame(page)
  await page.locator('input[type="checkbox"]').check()
  const hold = page.locator(HOLD)
  await expect(hold).toBeEnabled()
  const box = await hold.boundingBox()
  if (!box) throw new Error('no HoldButton box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(100)
  expect(await hold.getAttribute('data-wind')).toBe('idle')
  return hold
}

test('reduced motion: the ring fills by opacity, nothing rotates, no shake, 120 ms at most', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const hold = await readyHold(page)
  const before = await wind(hold)
  expect(before.opacity).toBe(0)
  // Released early (between 250 and 500 ms): the words, and no shake.
  const mid = await pressEarly(page, hold, 250)
  // Filling by opacity over the 500 ms of the hold (keep-motion, §9): partway, not a jump.
  expect(mid.opacity).toBeGreaterThan(0.1)
  expect(mid.opacity).toBeLessThan(0.95)
  expect(mid.ringTransition).toBe('opacity 0.5s')
  // Nothing turns: the masks sit still, with no transition, and the button is not scaled.
  for (const t of mid.halves) expect(IDENTITY).toContain(t)
  for (const d of mid.halfDurations) expect(d).toBe('0s')
  expect(IDENTITY).toContain(mid.button)
  expect(mid.longest).toBeLessThanOrEqual(120)
  await expect(hold).toContainText('Hold until the ring closes, then release')
  const after = await wind(hold)
  // No shake: what still runs is a label crossfade or the ring's opacity going back, if anything.
  for (const a of after.animations) expect(['xfade-in', 'transition opacity']).toContain(a)
  expect(IDENTITY).toContain(after.button)
  expect(after.longest).toBeLessThanOrEqual(120)
})

test('no preference: the ring winds by transform, the press scales, an early release shakes once', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const hold = await readyHold(page)
  // The shake lasts 300 ms, less than a round trip on a loaded machine: the page notes each
  // animation the button itself starts, with its iterations, as it starts.
  await hold.evaluate((b) => {
    const w = window as { __shakes?: unknown[] }
    w.__shakes = []
    b.addEventListener('animationstart', (ev) => {
      const e = ev as AnimationEvent
      if (e.target !== b) return
      const a = b.getAnimations().find((x) => (x as CSSAnimation).animationName === e.animationName)
      w.__shakes?.push({ name: e.animationName, iterations: a?.effect?.getTiming().iterations })
    })
  })
  const mid = await pressEarly(page, hold, 300)
  // The ring shows at full opacity, its left half is turning, and the press scales the button.
  expect(mid.opacity).toBe(1)
  expect(IDENTITY).not.toContain(mid.halves[1])
  expect(mid.button).toBe('matrix(0.98, 0, 0, 0.98, 0, 0)')
  // One shake, once.
  await expect
    .poll(() => page.evaluate(() => (window as { __shakes?: unknown[] }).__shakes))
    .toEqual([{ name: 'chrono-shake', iterations: 1 }])
  await expect(hold).toContainText('Hold until the ring closes, then release')
})

test('touch: wound, then lifted off the button, is not a call, and its click calls nothing', async ({
  page,
}) => {
  const hold = await readyHold(page)
  const built: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/tx/trade')) built.push(r.url())
  })
  const box = await hold.boundingBox()
  if (!box) throw new Error('no HoldButton box')
  const on = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const off = { x: on.x, y: box.y + box.height + 60 }
  const touch = (type: string, at: { x: number; y: number }, buttons: number) =>
    hold.evaluate(
      (b, a) =>
        b.dispatchEvent(
          new PointerEvent(a.type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 7,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: a.buttons,
            detail: a.type === 'click' ? 1 : 0,
            clientX: a.x,
            clientY: a.y,
          }),
        ),
      { type, buttons, ...at },
    )
  await touch('pointerdown', on, 1)
  await expect(hold).toHaveAttribute('data-wind', 'full')
  await expect(hold).toContainText('Release to call BOS')
  // A finger that slid off without a pan: the browser kept the pointer on the button it went
  // down on, so the up (off its box) and then the click both come to the button.
  await touch('pointerup', off, 0)
  await touch('click', off, 0)
  await expect(hold).toContainText('Not called')
  await page.waitForTimeout(700)
  expect(built).toEqual([])
  await expect(hold).not.toContainText('again to call')
  // The same press lifted on the button calls: the rule is the place of the lift.
  await touch('pointerdown', on, 1)
  await expect(hold).toHaveAttribute('data-wind', 'full')
  await touch('pointerup', on, 0)
  await expect.poll(() => built.length).toBe(1)
})
