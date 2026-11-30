// The result read in the real browser (first screen v2 §6, S11a), on `next start` with no database
// (scripts/lib/serve.mjs): the server cannot read our record, so the page's one island asks for it
// from the browser and draws the same server parts there. Every answer is a real capture of the
// ATL @ BOS winner market of ET 11-27 (HU3TJDAV…): our API's market, game and night, the GameMarket
// and Config accounts a devnet RPC returned, and the evidence bytes its URI serves. Nothing here
// reaches the network, except the opt-in live run at the end (E2E_LIVE=1), which reads production
// read-only and checks against the real devnet RPC. axe runs in every state.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, type Route, test } from '@playwright/test'
import { PUBLIC_RPC } from '../../lib/format'
import { runAxe } from './axe'

const WEB = join(import.meta.dirname, '..', '..')
const MARKET = 'HU3TJDAVzBngceniuowhSfyPQbDytYbpuFeKMubuF3e5'
const PATH = `/verify/${MARKET}`
const fixture = (rel: string) => readFileSync(join(WEB, 'test', 'fixtures', 'api', rel), 'utf8')
const GAME = JSON.parse(fixture('game-nba-401909330.json'))
const MARKET_STATE = JSON.parse(fixture(`market-${MARKET}.json`))
const NIGHT = readFileSync(
  join(WEB, '..', '..', 'tests', 'fixtures', 'nights', '2026-11-27.night.json'),
  'utf8',
)
const EVIDENCE = fixture('evidence-nba-401909330-winner.json')
const ACCOUNTS = JSON.parse(fixture('accounts-nba-401909330.json')) as Record<
  'gameMarket' | 'config',
  { address: string; owner: string; data: string }
>
const ORDER = ['owner', 'address', 'market', 'hash', 'canonical', 'evidence', 'proposer']

/** How each state answers; anything left out answers as captured. */
interface Seed {
  /** GET /markets/{market}: 404 for an address with no market, or never (the loading frame). */
  market?: 'missing' | 'hang'
  /** The game as served, changed (a status set back: test data only). */
  game?: (g: typeof GAME) => typeof GAME
  /** The RPC: as captured, never answering, or refused. */
  rpc?: 'ok' | 'hang' | 'down'
  /** The evidence's bytes; one changed byte is the seeded mismatch. */
  evidence?: string
  /** A play wallet holding this market. */
  wallet?: { address: string; positions: unknown[] }
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function seed(page: Page, s: Seed = {}) {
  const asked: string[] = []
  await page.route(
    (url) =>
      url.pathname.startsWith('/api/v1/') ||
      url.href.startsWith(PUBLIC_RPC) ||
      url.pathname.endsWith('/evidence/nba-401909330/winner'),
    async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.pathname.endsWith('/evidence/nba-401909330/winner')) {
        asked.push(`evidence ${url.host}`)
        return route.fulfill({ contentType: 'application/json', body: s.evidence ?? EVIDENCE })
      }
      if (req.url().startsWith(PUBLIC_RPC)) {
        const body = JSON.parse(req.postData() ?? '{}')
        asked.push(`rpc ${body.method} ${body.params?.[0]}`)
        if (s.rpc === 'hang') return new Promise(() => {})
        if (s.rpc === 'down') return route.abort('connectionrefused')
        const acc = Object.values(ACCOUNTS).find((a) => a.address === body.params?.[0])
        return json(route, {
          jsonrpc: '2.0',
          id: body.id,
          result: {
            context: { slot: 1 },
            value: acc
              ? {
                  data: [acc.data, 'base64'],
                  owner: acc.owner,
                  lamports: 1,
                  executable: false,
                  rentEpoch: 0,
                  space: 0,
                }
              : null,
          },
        })
      }
      const path = url.pathname.replace(/^\/api\/v1/, '')
      asked.push(`api ${path}`)
      if (path === `/markets/${MARKET}`) {
        if (s.market === 'hang') return new Promise(() => {})
        if (s.market === 'missing') {
          return route.fulfill({
            status: 404,
            contentType: 'application/problem+json',
            body: JSON.stringify({
              type: '/docs/errors#NOT_FOUND',
              title: 'Not found',
              status: 404,
              code: 'NOT_FOUND',
              message: 'no market',
            }),
          })
        }
        return json(route, MARKET_STATE)
      }
      if (path === `/games/${GAME.id}`)
        return json(route, s.game ? s.game(structuredClone(GAME)) : GAME)
      if (path === '/nights/2026-11-27')
        return route.fulfill({ contentType: 'application/json', body: NIGHT })
      if (s.wallet && path === `/positions/${s.wallet.address}`) {
        return json(route, {
          wallet: s.wallet.address,
          usdcBalance: '1000',
          positions: s.wallet.positions,
        })
      }
      return json(route, { title: 'Not seeded', status: 503 }, 503)
    },
  )
  return asked
}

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
    // Both hashes in full groups, row by row.
    await expect(page.locator('[data-hash-rows] [data-long-id]')).toHaveCount(2)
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

test('the RPC does not answer: the stale arc, RPC_UNREACHABLE, the field open and focused', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, { rpc: 'down' })
  await page.goto(PATH)
  await expect(page.locator('[data-error-box="RPC_UNREACHABLE"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-stale-arc]')).toBeAttached()
  await expect(page.locator('[data-error-box]')).toContainText('could not reach the chain through')
  await expect(page.locator('[data-raw-record]')).toHaveAttribute('open', '')
  await expect(page.locator('[data-raw-record] input')).toBeFocused()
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
  await expect(page.locator('h1[data-opening]')).toContainText('proposed by hand')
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
  await expect(page.locator('[data-result-context]')).toHaveCount(0)
  await expect(page.locator('[data-entry-marks]')).toBeAttached()
  await expect(page.getByRole('button', { name: /share/i })).toHaveCount(0)
  await expect(page.locator('[data-result-read]')).toHaveAttribute('data-run', 'done', {
    timeout: 30_000,
  })
  await expectAxeClean(page, 'holder', 'done, match, holder')
})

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
