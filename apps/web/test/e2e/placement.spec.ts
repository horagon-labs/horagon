// The crown's placement on /game (first screen v2 §3.7, R9), asserted against the banner's top.
// Below 1024 px the Pusher must end at least 8 px above the PlayMoneyBanner at 390×844 and
// 375×812; from 1024 px the inline HoldButton must end at or above the fold (y 763 at 1280×800)
// with the 18+ box shown. On today's layout the Pusher comes after AgentLine and the Tape, so
// these are red until S4 reorders GameScreen; each failure prints the measured numbers.
import { expect, test } from '@playwright/test'
import { SEED_STATES, type SeedState, seedApi, seedGame, seedWallet } from './seed'
import { bannerOf, inFirstViewport } from './viewport'

const NARROW = [
  { width: 390, height: 844, fold: 807 },
  { width: 375, height: 812, fold: 775 },
] as const

const nowSecs = () => Math.floor(Date.now() / 1000)

async function openGame(page: import('@playwright/test').Page, state: SeedState, wallet?: string) {
  const now = nowSecs()
  const game = seedGame(state, now)
  const api = await seedApi(page, [game], now, { wallet })
  await page.goto(`/game/${game.id}`)
  // The seeded poll answered: the game's crown block is on the page.
  await expect(page.locator('[data-block="crown"]')).toBeAttached()
  return { game, api }
}

for (const state of SEED_STATES) {
  for (const vp of NARROW) {
    test(`/game ${state} at ${vp.width}×${vp.height}: the Pusher ends 8 px above the banner`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await openGame(page, state)
      // The Pusher is the crown block's first child: its two buttons, or its one line.
      const pusher = page.locator('[data-block="crown"] > *').first()
      await expect(pusher).toBeVisible()
      const banner = bannerOf(page)
      const p = await inFirstViewport(pusher, { banner, margin: 8 })
      // The fold is the banner's top: one legal line, or two when it wraps (20 px lower).
      expect([vp.fold, vp.fold - 20]).toContain(Math.round(p.fold))
      expect(
        p.inside,
        `Pusher bottom y ${Math.round(p.bottom)}, banner top y ${Math.round(p.fold)}: ${Math.round(p.clearance)} px clear, 8 needed`,
      ).toBe(true)
    })
  }

  test(`/game ${state} at 1280×800: the inline HoldButton ends at or above y 763 with the 18+ box`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    // A funded play wallet, so the send button is the HoldButton; its device never ticked the
    // 18+ box, so the crown asks inline above it.
    await openGame(page, state, await seedWallet(page))
    await expect(page.getByText('I am 18 or older')).toBeVisible()
    const hold = page.locator('[data-block="crown"] button:has([data-progress])')
    await expect(hold).toBeVisible()
    const p = await inFirstViewport(hold, { banner: bannerOf(page) })
    expect(Math.round(p.fold)).toBe(763)
    expect(
      p.inside,
      `HoldButton bottom y ${Math.round(p.bottom)}, banner top y ${Math.round(p.fold)}: ${Math.round(p.clearance)} px clear`,
    ).toBe(true)
  })
}
