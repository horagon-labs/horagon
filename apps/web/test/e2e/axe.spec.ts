// One axe run per seeded page (first screen v2 §11.1, S2), light only, at 390×844. Each run's
// summary is saved under test/e2e/.out (or E2E_OUT) and the violations are printed; the full
// matrix of every state comes with G. A violation fails the run.
import { expect, test } from '@playwright/test'
import { runAxe } from './axe'
import { seedApi, seedGame } from './seed'

const nowSecs = () => Math.floor(Date.now() / 1000)

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
})

test('axe: / with one live market', async ({ page }) => {
  const now = nowSecs()
  await seedApi(page, [seedGame('live', now)], now)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // The board's poll answered with the seeded game.
  await expect(page.locator('main a[href="/game/nba-e2e0001"]').first()).toBeVisible()
  const r = await runAxe(page, 'axe-home-live-390', 'S3: one market open (seeded)')
  console.log(JSON.stringify(r.violations, null, 2))
  expect(r.violations).toEqual([])
})

test('axe: /game live', async ({ page }) => {
  const now = nowSecs()
  const game = seedGame('live', now)
  await seedApi(page, [game], now)
  await page.goto(`/game/${game.id}`)
  await expect(page.locator('[data-block="crown"]')).toBeAttached()
  const r = await runAxe(page, 'axe-game-live-390', 'live (seeded)')
  console.log(JSON.stringify(r.violations, null, 2))
  expect(r.violations).toEqual([])
})
