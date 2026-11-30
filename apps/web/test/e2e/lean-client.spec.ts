// The lean browser client in the real browser (first screen v2 S3, S5): `/` loads no zod and
// still reads its board and its wallet through lib/api-lean.ts (Practice needs the server's first
// read, so test/api-lean.test.ts covers it); `/game` loads no zod either and reads its game, its
// history, its market and its quote through lib/api-lean-game.ts. Where zod does load (a send on
// /game, test/e2e/hold.spec.ts), it logs no CSP violation, because `jitless` was set before its
// first parse (instrumentation-client.ts). Seeded API answers only (test/e2e/seed.ts).
import { expect, type Page, test } from '@playwright/test'
import { seedApi, seedGame, seedWallet } from './seed'

const nowSecs = () => Math.floor(Date.now() / 1000)

/** Every script the page loads, with its body, and every console line about the CSP. */
function watch(page: Page) {
  const scripts = new Map<string, Promise<string>>()
  const csp: string[] = []
  page.on('response', (res) => {
    if (res.request().resourceType() === 'script') scripts.set(res.url(), res.text())
  })
  page.on('console', (msg) => {
    if (/Content Security Policy|unsafe-eval|EvalError/i.test(msg.text())) csp.push(msg.text())
  })
  page.on('pageerror', (err) => {
    if (/Content Security Policy|unsafe-eval|EvalError/i.test(err.message)) csp.push(err.message)
  })
  return {
    csp,
    /** The loaded scripts whose body holds `marker`. */
    withMarker: async (marker: string) => {
      const out: string[] = []
      for (const [url, body] of scripts) if ((await body).includes(marker)) out.push(url)
      return { out, count: scripts.size }
    },
  }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
})

test('/ loads no zod, and its board and wallet read through the lean client', async ({ page }) => {
  const now = nowSecs()
  const wallet = await seedWallet(page)
  const api = await seedApi(page, [seedGame('live', now)], now, { wallet })
  const seen: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.startsWith('/api/v1/')) seen.push(path)
  })
  const w = watch(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // The board's poll answered with the seeded live game, through leanApi.games().
  await expect(page.locator('main a[href="/game/nba-e2e0001"]').first()).toBeVisible()
  // The header's wallet read its balance through leanApi.portfolio().
  await expect(page.getByRole('button', { name: /mUSDC/ })).not.toHaveText(/^–/)
  await page.waitForLoadState('networkidle')
  expect(seen).toContain('/api/v1/games')
  expect(seen).toContain(`/api/v1/positions/${wallet}`)
  expect(api.unanswered).toEqual([])
  const zod = await w.withMarker('ZodError')
  expect(zod.count).toBeGreaterThan(5)
  expect(zod.out, 'scripts with zod on /').toEqual([])
  expect(w.csp).toEqual([])
})

test('/game loads no zod, and reads its game, history and market through the lean client', async ({
  page,
}) => {
  const now = nowSecs()
  const game = seedGame('live', now)
  const api = await seedApi(page, [game], now)
  const seen: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.startsWith('/api/v1/')) seen.push(path)
  })
  const w = watch(page)
  await page.goto(`/game/${game.id}`)
  await expect(page.locator('[data-block="crown"]')).toBeAttached()
  // The seeded poll answered: the Pusher names the seeded price.
  await expect(page.getByRole('button', { name: /^Back BOS · 62%$/ })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(seen).toContain(`/api/v1/games/${game.id}`)
  expect(seen).toContain(`/api/v1/games/${game.id}/history`)
  expect(seen).toContain(`/api/v1/markets/${game.markets[0]?.pubkey}`)
  expect(api.unanswered).toEqual([])
  const zod = await w.withMarker('ZodError')
  expect(zod.count).toBeGreaterThan(5)
  expect(zod.out, 'scripts with zod on /game').toEqual([])
  expect(w.csp).toEqual([])
})
