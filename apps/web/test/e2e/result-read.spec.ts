// The result read in the real browser (first screen v2 §6, S11a), on `next start` with no database
// (scripts/lib/serve.mjs): the server cannot read our record, so the page's one island asks for it
// from the browser and draws the same server parts there. Every answer is a real capture of the
// ATL @ BOS winner market of ET 11-27 (HU3TJDAV…): our API's market, game and night, the GameMarket
// and Config accounts a devnet RPC returned, and the evidence bytes its URI serves. Nothing here
// reaches the network, except the opt-in live run at the end (E2E_LIVE=1), which reads production
// read-only and checks against the real devnet RPC. axe runs in every state.
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { PUBLIC_RPC } from '../../lib/format'
import { runAxe } from './axe'
import { layoutShifts, observeLayoutShifts } from './layout-shift'
import { ACCOUNTS, EVIDENCE, GAME, MARKET, ORDER, PATH, type Seed, seed } from './result-seed'

/** The order the check rows arrived in, as each one showed (a MutationObserver from first paint). */
async function watchRows(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __rows: string[] }).__rows = seen
    new MutationObserver(() => {
      for (const li of document.querySelectorAll('[data-check-rows] [data-check]')) {
        const id = li.getAttribute('data-check')
        if (id && !seen.includes(id)) seen.push(id)
      }
    }).observe(document, { childList: true, subtree: true })
  })
}

/** Each id's groups per drawn row, read from where each group sits. */
const groupRows = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((ps) =>
    ps.map((p) => {
      const rows = new Map<number, number>()
      for (const g of p.querySelectorAll('span')) {
        const y = Math.round(g.getBoundingClientRect().top)
        rows.set(y, (rows.get(y) ?? 0) + 1)
      }
      return [...rows.values()]
    }),
  )

const expectAxeClean = async (page: Page, name: string, state: string) => {
  const r = await runAxe(page, `result-read/${name}`, state)
  expect(r.violations, JSON.stringify(r.violations, null, 2)).toEqual([])
}

for (const width of [375, 1280]) {
  test(`at ${width}: the checks arrive in order, 7 of 7, and the engraving turns ink`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 })
    await watchRows(page)
    const asked = await seed(page)
    await page.goto(PATH)
    const read = page.locator('[data-result-read]')
    await expect(read).toHaveAttribute('data-run', 'done', { timeout: 30_000 })
    await expect(read).toHaveAttribute('data-verdict', 'match')
    await expect(page.locator('[data-status]')).toHaveText('7 of 7 checks passed in this browser.')
    expect(await page.evaluate(() => (window as unknown as { __rows: string[] }).__rows)).toEqual(
      ORDER,
    )
    await expect(page.locator('[data-check][data-state="pass"]')).toHaveCount(7)
    // The H1 says "checked" only now, and names the real result.
    await expect(page.locator('h1[data-opening]')).toContainText('your browser just checked it: 7')
    await expect(page.locator('h1[data-opening]')).toContainText('ATL won 87')
    // Ink only after the match; no group marked.
    await expect(page.locator('[data-result-face]')).toHaveAttribute('data-engraving', 'match')
    await expect(page.locator('[data-layer="ink"]')).toHaveCSS('opacity', '1')
    await expect(page.locator('[data-differs]')).toHaveCount(0)
    // Both hashes in full groups, row by row: 8 groups a row, so 8 / 8 (§8.4), at 375 too.
    await expect(page.locator('[data-hash-rows] [data-long-id]')).toHaveCount(2)
    expect(await groupRows(page, '[data-hash-rows] [data-groups]')).toEqual([
      [8, 8],
      [8, 8],
    ])
    // The real reads: the market, the game, the night, both accounts and the evidence.
    expect(asked).toEqual(
      expect.arrayContaining([
        `api /markets/${MARKET}`,
        `api /games/${GAME.id}`,
        'api /nights/2026-11-27',
        `rpc getAccountInfo ${ACCOUNTS.gameMarket.address}`,
        `rpc getAccountInfo ${ACCOUNTS.config.address}`,
      ]),
    )
    // Plain <a> out of the page (R33): no link is a client-side route.
    const anchors = await page
      .locator('main a[href^="/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute('href')))
    expect(anchors.length).toBeGreaterThan(0)
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(sideways).toBeLessThanOrEqual(0)
    await expectAxeClean(page, `match-${width}`, 'done, match')
  })
}

test('the seeded mismatch: the differing groups take the error rim and stay faint elsewhere', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  // One byte of the evidence changed: it no longer hashes to the hash on chain.
  await seed(page, { evidence: EVIDENCE.replace('"homeScore":86', '"homeScore":85') })
  await page.goto(PATH)
  const read = page.locator('[data-result-read]')
  await expect(read).toHaveAttribute('data-run', 'done', { timeout: 30_000 })
  await expect(read).toHaveAttribute('data-verdict', 'mismatch')
  await expect(page.locator('[data-result-face]')).toHaveAttribute('data-engraving', 'mismatch')
  await expect(page.locator('[data-layer="ink"]')).toHaveCSS('opacity', '0')
  expect(await page.locator('[data-differs]').count()).toBeGreaterThan(0)
  expect(await page.locator('[data-hash-rows] [data-marked]').count()).toBe(
    await page.locator('[data-differs]').count(),
  )
  await expect(page.locator('h1[data-opening]')).toContainText('found a mismatch')
  await expect(page.locator('h1[data-opening]')).not.toContainText('checked it')
  await expectAxeClean(page, 'mismatch', 'done, mismatch')
})

test('the RPC does not answer: the stale arc, RPC_UNREACHABLE, the field in the box and focused', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, { rpc: 'down' })
  await page.goto(PATH)
  await expect(page.locator('[data-error-box="RPC_UNREACHABLE"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-stale-arc]')).toBeAttached()
  await expect(page.locator('[data-error-box]')).toContainText('could not reach the chain through')
  // No check row came: the box, with the RPC field in it, stands in the pending rows' place.
  const inPlace = page.locator('[data-check-slot] [data-error-box="RPC_UNREACHABLE"]')
  await expect(inPlace).toHaveAttribute('data-error-in-place', 'true')
  await expect(inPlace.locator('[data-rpc-field] input')).toBeFocused()
  await expect(inPlace.locator('[data-rpc-field] input')).toHaveValue(/^https:/)
  await expect(page.locator('[data-error-box]')).toHaveCount(1)
  await expect(page.locator('[data-check-pending]')).toHaveCount(0)
  await expect(page.locator('[data-result-face]')).toHaveAttribute('data-engraving', 'faint')
  await expectAxeClean(page, 'rpc-down', 'failed, RPC unreachable')
})

test('loading: the frame while our record is read, never an invented number', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, { market: 'hang' })
  await page.goto(PATH)
  const frame = page.locator('[data-result-read="loading"]')
  await expect(frame).toBeVisible()
  await expect(frame).toHaveAttribute('aria-busy', 'true')
  expect(await frame.innerText()).not.toMatch(/\d/)
  await expectAxeClean(page, 'loading', 'loading')
})

test('checking: the proposed record while the chain read is on its way', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, {
    rpc: 'hang',
    game: (g) => {
      g.resolutions[0].status = 'proposed'
      g.resolutions[0].finalizeSig = null
      g.resolutions[0].recycleSig = null
      g.resolutions[0].challengeEndsAt = Math.floor(Date.now() / 1000) + 600
      g.markets[0].status = 'proposed'
      g.markets[0].outcome = null
      return g
    },
  })
  await page.goto(PATH)
  const read = page.locator('[data-result-read]')
  await expect(read).toHaveAttribute('data-run', 'running', { timeout: 30_000 })
  await expect(read).toHaveAttribute('data-result-read', 'proposed')
  await expect(page.locator('[data-status]')).toHaveText(/^Checking\s1\sof\s7$/)
  await expect(page.locator('[data-check-pending]').first()).toBeAttached()
  await expect(page.locator('h1[data-opening]')).toContainText(
    'proposed by the keeper or a guardian',
  )
  await expect(page.locator('h1[data-opening]')).not.toContainText(/\bfinal\b/)
  await expectAxeClean(page, 'proposed-running', 'proposed, running')
})

test('challenged: under review, nothing final', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, {
    rpc: 'hang',
    game: (g) => {
      g.resolutions[0].status = 'challenged'
      g.resolutions[0].evidenceHash = null
      g.resolutions[0].finalizeSig = null
      g.resolutions[0].recycleSig = null
      g.markets[0].status = 'challenged'
      g.markets[0].outcome = null
      return g
    },
  })
  await page.goto(PATH)
  await expect(page.locator('[data-result-read]')).toHaveAttribute(
    'data-result-read',
    'challenged',
    { timeout: 30_000 },
  )
  await expect(page.locator('h1[data-opening]')).toContainText('under review')
  await expectAxeClean(page, 'challenged', 'challenged, running')
})

test('not found: no Horagon market at this address', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, { market: 'missing' })
  await page.goto(PATH)
  await expect(page.locator('[data-result-missing="not-found"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('h1')).toHaveText('There is no Horagon market at this address.')
  await expectAxeClean(page, 'not-found', 'not found')
})

test('a holder: Your call in place of the stranger line, the ◆ on the face, no share control', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { Keypair } = await import('@solana/web3.js')
  const { BURNER_KEY, exportSecret } = await import('../../lib/key-store')
  const kp = Keypair.generate()
  await page.addInitScript(
    ([k, v]) => {
      try {
        localStorage.setItem(k, v)
      } catch {}
    },
    [BURNER_KEY, exportSecret(kp.secretKey)] as const,
  )
  const address = kp.publicKey.toBase58()
  await seed(page, {
    wallet: {
      address,
      positions: [
        {
          market: MARKET,
          gameId: GAME.id,
          kind: 'winner',
          side: 'away',
          shares: '120',
          costUsdc: '60',
          valueUsdc: '120',
          pnlUsdc: '60',
          price: null,
          marketStatus: 'recycled',
          outcome: 'no',
          claimable: true,
        },
      ],
    },
  })
  await page.goto(PATH)
  await expect(page.locator('[data-your-call]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-call-line]').first()).toContainText('You called ATL with 120')
  // The stranger line gives way to the holder's, in the same slot.
  await expect(page.locator('[data-context-slot]')).toHaveAttribute('data-context-slot', 'holder')
  await expect(page.locator('[data-result-context]')).toBeHidden()
  await expect(page.locator('[data-holder-line]')).toBeVisible()
  await expect(page.locator('[data-entry-marks]')).toBeAttached()
  await expect(page.getByRole('button', { name: /share/i })).toHaveCount(0)
  await expect(page.locator('[data-result-read]')).toHaveAttribute('data-run', 'done', {
    timeout: 30_000,
  })
  await expectAxeClean(page, 'holder', 'done, match, holder')
})

for (const holds of [true, false]) {
  test(`${holds ? 'a holder' : 'a stranger'}: the play wallet landing late moves nothing on screen (CLS 0)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await observeLayoutShifts(page)
    const { Keypair } = await import('@solana/web3.js')
    const { BURNER_KEY, exportSecret } = await import('../../lib/key-store')
    const kp = Keypair.generate()
    await page.addInitScript(
      ([k, v]) => {
        try {
          localStorage.setItem(k, v)
        } catch {}
      },
      [BURNER_KEY, exportSecret(kp.secretKey)] as const,
    )
    let land = () => {}
    const walletAfter = new Promise<void>((done) => {
      land = done
    })
    await seed(page, {
      walletAfter,
      wallet: {
        address: kp.publicKey.toBase58(),
        positions: holds
          ? [
              {
                market: MARKET,
                gameId: GAME.id,
                kind: 'winner',
                side: 'away',
                shares: '120',
                costUsdc: '60',
                valueUsdc: '120',
                pnlUsdc: '60',
                price: null,
                marketStatus: 'recycled',
                outcome: 'no',
                claimable: true,
              },
            ]
          : [],
      },
    })
    await page.goto(PATH)
    const read = page.locator('[data-result-read]')
    await expect(read).toHaveAttribute('data-run', 'done', { timeout: 30_000 })
    const slot = page.locator('[data-context-slot]')
    await expect(slot).toHaveAttribute('data-context-slot', 'stranger')
    const box = async () => {
      const r = await page.locator('[data-result-face]').boundingBox()
      const s = await slot.boundingBox()
      return { face: r?.y, slot: s?.height }
    }
    const before = await box()
    const shiftsBefore = (await layoutShifts(page)).shifts.length
    // The portfolio answers only now, long after the first paint and the check.
    land()
    if (holds) {
      await expect(page.locator('[data-your-call]')).toBeVisible({ timeout: 30_000 })
      await expect(slot).toHaveAttribute('data-context-slot', 'holder')
    } else {
      await expect
        .poll(() =>
          page.evaluate(() =>
            performance
              .getEntriesByType('resource')
              .some((e) => e.name.includes('/api/v1/positions/')),
          ),
        )
        .toBe(true)
    }
    const after = await box()
    expect(after).toEqual(before)
    const { shifts } = await layoutShifts(page)
    const late = shifts.slice(shiftsBefore)
    expect(late, JSON.stringify(late, null, 2)).toEqual([])
  })
}

// The run's end swaps the H1's words and nothing else above the fold (CLS 0, §11.5): the chain's
// answer is held until the "checking" sentence has painted, then let through. Before the fix the
// H1 lost a line or two here and the context slot and the face moved up (or down) with it.
const ENDS: Record<
  'match' | 'mismatch' | 'rpc-down',
  { seed: Seed; run: RegExp; verdict: string }
> = {
  match: { seed: {}, run: /^done$/, verdict: 'match' },
  mismatch: {
    seed: { evidence: EVIDENCE.replace('"homeScore":86', '"homeScore":85') },
    run: /^done$/,
    verdict: 'mismatch',
  },
  'rpc-down': { seed: { rpc: 'down' }, run: /^failed$/, verdict: 'unchecked' },
}
for (const end of ['match', 'mismatch', 'rpc-down'] as const) {
  const s = ENDS[end]
  for (const width of [375, 768, 1024, 1280]) {
    test(`the run ends (${end}) at ${width}: the H1 holds its box, nothing in view moves`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width < 768 ? 812 : width === 768 ? 1024 : 800 })
      await observeLayoutShifts(page)
      await seed(page, s.seed)
      let answer = () => {}
      const gate = new Promise<void>((done) => {
        answer = done
      })
      // Registered after the seed, so it runs first: it holds the chain's answer, then falls back.
      await page.route(
        (u) => u.href.startsWith(PUBLIC_RPC),
        async (route) => {
          await gate
          await route.fallback()
        },
      )
      await page.goto(PATH)
      const read = page.locator('[data-result-read]')
      await expect(read).toHaveAttribute('data-run', 'running', { timeout: 30_000 })
      await expect(page.locator('h1[data-opening]')).toContainText('checking that now')
      // Past the fonts and the first frames: only what the run's end does is counted below.
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)
      // In the document's coordinates: with no answer the RPC field takes focus and scrolls.
      const box = () =>
        page.evaluate(() => {
          const at = (sel: string) => document.querySelector(sel)?.getBoundingClientRect()
          return {
            opening: at('[data-opening-slot]')?.height,
            context: (at('[data-context-slot]')?.top ?? 0) + window.scrollY,
            face: (at('[data-result-face]')?.top ?? 0) + window.scrollY,
            check: (at('[data-check-it]')?.top ?? 0) + window.scrollY,
          }
        })
      const before = await box()
      const running = await page.locator('h1[data-opening]').textContent()
      const shiftsBefore = (await layoutShifts(page)).shifts.length
      answer()
      await expect(read).toHaveAttribute('data-run', s.run, { timeout: 30_000 })
      await expect(read).toHaveAttribute('data-verdict', s.verdict)
      // The words changed; the box did not.
      expect(await page.locator('h1[data-opening]').textContent()).not.toBe(running)
      expect(await box()).toEqual(before)
      const { shifts } = await layoutShifts(page)
      const late = shifts.slice(shiftsBefore)
      // With no answer the error box and its RPC field take the pending rows' held place (§6.1),
      // so nothing moves under "Check it yourself" either.
      expect(late, JSON.stringify(late, null, 2)).toEqual([])
      // One heading, read once: the held sentences are invisible and hidden from the tree.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.locator('[data-opening-held]').first()).toBeHidden()
    })
  }
}

// The browser's own read of our record (the server could not ask in time): the loading frame is
// the read's own box and a screen tall, so the read replacing it moves nothing in view.
for (const width of [375, 768, 1280]) {
  test(`at ${width}: the loading frame gives way to the read with nothing in view moving`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 768 ? 1024 : 812 })
    await observeLayoutShifts(page)
    let answer = () => {}
    const gate = new Promise<void>((done) => {
      answer = done
    })
    await seed(page, { rpc: 'hang' })
    await page.route(
      (u) => u.pathname === `/api/v1/markets/${MARKET}`,
      async (route) => {
        await gate
        await route.fallback()
      },
    )
    await page.goto(PATH)
    const frame = page.locator('[data-result-read="loading"]')
    await expect(frame).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    const at = await frame.boundingBox()
    const shiftsBefore = (await layoutShifts(page)).shifts.length
    answer()
    const read = page.locator('[data-result-read]')
    await expect(read).toHaveAttribute('data-run', 'running', { timeout: 30_000 })
    const now = await read.boundingBox()
    expect({ x: now?.x, y: now?.y, width: now?.width }).toEqual({
      x: at?.x,
      y: at?.y,
      width: at?.width,
    })
    const { shifts } = await layoutShifts(page)
    const late = shifts.slice(shiftsBefore)
    expect(late, JSON.stringify(late, null, 2)).toEqual([])
  })
}

test('reduced motion: the engraving turns ink by a 120 ms opacity crossfade, nothing moves', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page)
  await page.goto(PATH)
  await expect(page.locator('[data-result-face]')).toHaveAttribute('data-engraving', 'match', {
    timeout: 30_000,
  })
  const ink = page.locator('[data-layer="ink"]')
  await expect(ink).toHaveCSS('transition-property', 'opacity')
  await expect(ink).toHaveCSS('transition-duration', '0.12s')
  await expect(ink).toHaveCSS('opacity', '1')
})

// 7 of 7 on the real market, in a fresh browser (the S11a accept item): opt-in, as it reads the
// network. Our record comes read-only from the production API (GET only), and the chain from the
// public devnet RPC, through this build's own island. Never writes anywhere.
test('live: 7 of 7 on HU3TJDAV… against production read-only and the real devnet RPC', async ({
  browser,
}) => {
  test.skip(process.env.E2E_LIVE !== '1', 'set E2E_LIVE=1 to read the network')
  test.setTimeout(120_000)
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/') && url.hostname === '127.0.0.1',
    async (route) => {
      const req = route.request()
      if (req.method() !== 'GET') return route.abort()
      const url = new URL(req.url())
      const res = await route.fetch({ url: `https://www.horagon.xyz${url.pathname}${url.search}` })
      return route.fulfill({ response: res })
    },
  )
  await page.goto(PATH)
  const read = page.locator('[data-result-read]')
  await expect(read).toHaveAttribute('data-run', 'done', { timeout: 90_000 })
  await expect(page.locator('[data-status]')).toHaveText('7 of 7 checks passed in this browser.')
  await expect(page.locator('[data-result-face]')).toHaveAttribute('data-engraving', 'match')
  await context.close()
})

// The screenshot matrix of the read (§6.1 states, §12.1): only when E2E_SHOTS names a folder.
// Looked at, not asserted; the tests above hold the gates.
const SHOTS = process.env.E2E_SHOTS
const SHOT_STATES: Record<string, Seed> = {
  match: {},
  mismatch: { evidence: EVIDENCE.replace('"homeScore":86', '"homeScore":85') },
  'rpc-down': { rpc: 'down' },
  loading: { market: 'hang' },
  'not-found': { market: 'missing' },
}
for (const vp of [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]) {
  test(`shots of the read at ${vp.width}×${vp.height}`, async ({ page }) => {
    test.skip(!SHOTS, 'set E2E_SHOTS to a folder to take the shots')
    test.setTimeout(180_000)
    await page.setViewportSize(vp)
    for (const [name, s] of Object.entries(SHOT_STATES)) {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await seed(page, s)
      await page.goto(PATH)
      if (name === 'loading')
        await expect(page.locator('[data-result-read="loading"]')).toBeVisible()
      else if (name === 'not-found')
        await expect(page.locator('[data-result-missing]')).toBeVisible()
      else if (name === 'rpc-down') await expect(page.locator('[data-error-box]')).toBeVisible()
      else await expect(page.locator('[data-result-read]')).toHaveAttribute('data-run', 'done')
      // Past the 240 ms ink fade.
      await page.waitForTimeout(400)
      const tag = `${name}-${vp.width}x${vp.height}`
      await page.screenshot({ path: join(SHOTS ?? '', `verify-${tag}.png`) })
      await page.screenshot({ path: join(SHOTS ?? '', `verify-${tag}-full.png`), fullPage: true })
    }
  })
}
