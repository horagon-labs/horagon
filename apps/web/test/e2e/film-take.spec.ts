// The pitch film's local take (R11 pitch script §5, version B): the hold-to-call ritual on the
// production build under `next start`, every API answer mocked in the browser (seed.ts and the
// send's three calls below), recorded at 375×812 from the browser's own screencast. Nothing
// reaches a real host or a chain: the transaction the page signs is never sent anywhere, the
// signature it shows is its own, and the 18+ box is ticked only on this local build.
//
//   E2E_FILM=<dir> pnpm --filter @horagon/web e2e film-take
//
// writes <dir>/frames/<n>.png and <dir>/frames.json ({ file, t } with t in s from the first
// frame); apps/video/scripts/film-take.ts encodes them. Skipped unless E2E_FILM names a folder.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import { Buffer } from 'buffer'
import { seedApi, seedGame, seedQuote, seedWallet } from './seed'

const FILM = process.env.E2E_FILM
const HOLD = '[data-block="crown"] button:has([data-progress])'
const nowSecs = () => Math.floor(Date.now() / 1000)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test.skip(!FILM, 'set E2E_FILM to a folder to record the take')
test.use({ viewport: { width: 375, height: 812 } })

test('the hold-to-call take at 375×812, local build, mocked upstreams', async ({ page }) => {
  test.setTimeout(120_000)
  const dir = FILM ?? ''
  const framesDir = join(dir, 'frames')
  mkdirSync(framesDir, { recursive: true })
  await page.setViewportSize({ width: 375, height: 812 })

  const now = nowSecs()
  const wallet = await seedWallet(page)
  const game = seedGame('live', now)
  await seedApi(page, [game], now, { wallet })
  // The send's three calls: an unsigned v0 transaction to sign, its own signature back, then
  // pending twice and confirmed at the clock's own time.
  let polls = 0
  await page.route('**/api/v1/tx/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, '')
    const reply = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (req.method() === 'POST' && path === '/tx/trade') {
      await sleep(500)
      const message = new TransactionMessage({
        payerKey: new PublicKey(wallet),
        recentBlockhash: bs58.encode(new Uint8Array(32).fill(7)),
        instructions: [],
      }).compileToV0Message()
      const tx = Buffer.from(new VersionedTransaction(message).serialize()).toString('base64')
      return reply({ tx, feePayer: wallet, quote: seedQuote(now), expiresAt: Date.now() + 60_000 })
    }
    if (req.method() === 'POST' && path === '/tx/submit') {
      await sleep(600)
      const { tx } = req.postDataJSON() as { tx: string }
      const signed = VersionedTransaction.deserialize(Buffer.from(tx, 'base64'))
      return reply({ signature: bs58.encode(signed.signatures[0] ?? new Uint8Array(64)) })
    }
    if (req.method() === 'GET' && path.startsWith('/tx/')) {
      polls++
      const signature = decodeURIComponent(path.slice('/tx/'.length))
      if (polls <= 2)
        return reply({ signature, status: 'pending', slot: null, blockTime: null, error: null })
      return reply({
        signature,
        status: 'confirmed',
        slot: 412_345_678,
        blockTime: nowSecs(),
        error: null,
      })
    }
    return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  })

  await page.goto(`/game/${game.id}`)
  const back = page.getByRole('button', { name: /^Back BOS · \d+%$/ })
  await expect(back).toBeVisible()
  await page.waitForTimeout(800)
  // The take starts on the open sheet: the game page under it shows the seed's own counts, which
  // are test data and never belong in a film.
  await back.click()
  const hold = page.locator(HOLD)
  await expect(hold).toBeAttached()
  await page.waitForTimeout(900)

  // The screencast: one PNG per painted frame, with the browser's own frame time.
  const cdp = await page.context().newCDPSession(page)
  const frames: Array<{ file: string; t: number }> = []
  let t0: number | null = null
  cdp.on(
    'Page.screencastFrame',
    (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
      const t = f.metadata.timestamp ?? Date.now() / 1000
      if (t0 === null) t0 = t
      const file = `${String(frames.length).padStart(5, '0')}.png`
      writeFileSync(join(framesDir, file), Buffer.from(f.data, 'base64'))
      frames.push({ file, t: t - t0 })
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    },
  )
  // Frames come at the CSS size (375×812) in the headless shell; the film shows them at about
  // 1.1×, so a device scale would add nothing.
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
  await page.waitForTimeout(1500)
  const box18 = page.locator('input[type="checkbox"]')
  if (await box18.count()) {
    await box18.check()
    await page.waitForTimeout(700)
  }
  await expect(hold).toBeEnabled()
  const b = await hold.boundingBox()
  if (!b) throw new Error('no HoldButton box')
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(400)
  await page.mouse.down()
  await expect(hold).toHaveAttribute('data-wind', 'full')
  await page.waitForTimeout(120)
  await page.mouse.up()
  await expect(hold).toContainText(/Recording your call · \d+ s/)
  await expect(page.getByRole('heading', { name: 'Call recorded' })).toBeVisible({
    timeout: 20_000,
  })
  await page.waitForTimeout(1200)
  // The receipt sits at the sheet's end: bring it up, as a reader would.
  await page
    .locator('[data-receipt]')
    .evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  await page.waitForTimeout(3500)
  await cdp.send('Page.stopScreencast')
  await page.waitForTimeout(300)
  writeFileSync(
    join(dir, 'frames.json'),
    `${JSON.stringify({ viewport: [375, 812], frames }, null, 2)}\n`,
  )
  expect(frames.length).toBeGreaterThan(10)
})
