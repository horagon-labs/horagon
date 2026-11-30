// The screenshot matrix (first screen v2 §12.1) from the production build: `/` and every seeded
// /game state at each width, in normal and reduced motion, light only. Runs only when E2E_SHOTS
// names a folder: `E2E_SHOTS=<dir> pnpm --filter @horagon/web e2e shots`. Shots are looked at,
// not asserted; the placement and axe specs hold the gates.
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { SEED_STATES, seedApi, seedGame } from './seed'

const SHOTS = process.env.E2E_SHOTS
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]
const MOTION = ['no-preference', 'reduce'] as const

test.skip(!SHOTS, 'set E2E_SHOTS to a folder to take the shots')

const nowSecs = () => Math.floor(Date.now() / 1000)

for (const vp of WIDTHS) {
  for (const motion of MOTION) {
    test(`shots at ${vp.width}×${vp.height}, ${motion}`, async ({ page }) => {
      await page.setViewportSize(vp)
      await page.emulateMedia({ reducedMotion: motion })
      const tag = `${vp.width}x${vp.height}-${motion === 'reduce' ? 'reduced' : 'motion'}`
      const now = nowSecs()
      for (const state of SEED_STATES) {
        const game = seedGame(state, now)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await seedApi(page, [game], now)
        await page.goto(`/game/${game.id}`)
        await expect(page.locator('[data-block="crown"]')).toBeAttached()
        await page.screenshot({
          path: join(SHOTS ?? '', `game-${state}-${tag}.png`),
          fullPage: true,
        })
      }
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await seedApi(page, [seedGame('live', now)], now)
      await page.goto('/')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.screenshot({ path: join(SHOTS ?? '', `home-live-${tag}.png`), fullPage: true })
    })
  }
}
