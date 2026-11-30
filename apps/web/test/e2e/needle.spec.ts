// "The needle tells who moved it" (M4), in the real browser on the production build, seeded API
// answers only (test/e2e/seed.ts):
// - one tick per seeded move on the Tape, shaped by who sent it, none on the dial, and the same
//   counts in words;
// - a price change swings the needle on the CSS spring: transform only, about the hub, past the
//   price and back by the size of the move (A2), finished in 650 ms, with no layout shift;
// - reduced motion: no swing, the old and new needle crossfade in 120 ms by opacity, every tick
//   and word stays;
// - the closing pulse runs only in the last minutes, only with no reduced-motion wish, faster in
//   the last minute.
// With M4_SHOTS naming a folder outside the repo, it also saves the shots looked at for review.
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { FEEL_KEY } from '../../lib/chrono/feel'
import { observeLayoutShifts } from './layout-shift'
import { seedApi, seedGame } from './seed'

const SHOTS = process.env.M4_SHOTS
const nowSecs = () => Math.floor(Date.now() / 1000)
/** The scale: 270° for the whole price (lib/chrono/geometry.ts). */
const SWEEP = 270

async function open(page: Page, state: 'live' | 'closing', over?: (now: number) => number) {
  const now = nowSecs()
  const game = seedGame(state, now)
  const m = game.markets[0]
  if (m && over) m.endTs = over(now)
  await seedApi(page, [game], now)
  await page.goto(`/game/${game.id}`)
  await expect(page.locator('[data-needle="price"]').first()).toBeAttached()
  return game
}

/** A new price on the next poll of the game (every 3 s). */
function movePrice(game: ReturnType<typeof seedGame>, price: number) {
  const m = game.markets[0]
  if (!m) throw new Error('seeded game has a market')
  m.price = price
  m.priceTs = nowSecs()
}

test('/game live: a tick per move on the Tape, shaped by who moved it, counted in words', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const game = await open(page, 'live')
  const moves = game.activity.moves ?? []
  const want = (by: string) => moves.filter((m) => m.by === by).length
  const tape = page.locator('[data-tape]')
  await expect(tape.locator('[data-tape-move="agent"]')).toHaveCount(want('agent'))
  await expect(tape.locator('[data-tape-move="fan"]')).toHaveCount(want('fan'))
  await expect(tape.locator('[data-tape-move="other"]')).toHaveCount(0)
  // The dial keeps no who-moved mark (v2 §2.1, §2.2).
  await expect(page.locator('.dial [data-move], .dial [data-tape-move]')).toHaveCount(0)
  // The counts are the API's tallies, in plain words under the dial.
  expect(want('agent')).toBe(game.activity.agent.swaps)
  expect(want('fan')).toBe(game.activity.fans.swaps)
  const tally = page.locator('[data-who-moved] p').nth(1)
  await expect(tally).toContainText(`our bot ${game.activity.agent.swaps}`)
  await expect(tally).toContainText(`fans ${game.activity.fans.swaps}`)
  await expect(tally.locator('[data-move-glyph]')).toHaveCount(0)
  // The Tape's legend names the shapes it draws: no other wallet moved this price.
  await expect(tape.locator('[data-tape-legend] [data-move-glyph]')).toHaveCount(2)
  await expect(tape.locator('[data-tape-legend]')).toHaveText('Our bot · Fans')
  // The newest seeded move is the agent's, and the sentence after the price names it.
  await expect(page.locator('[data-who-moved] p').first()).toHaveText(
    'Our disclosed bot moved this price last. Fans trade it too.',
  )
  // Shape, not colour: a hollow ink bar for our bot, a filled ink bar for a fan.
  const look = await page.evaluate(() => {
    const css = (sel: string) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const s = getComputedStyle(el)
      return [s.width, s.height, s.backgroundColor, s.borderTopWidth, s.borderTopColor]
    }
    return { agent: css('[data-tape-move="agent"]'), fan: css('[data-tape-move="fan"]') }
  })
  expect(look.agent).toEqual(['4px', '8px', 'rgb(255, 255, 255)', '1px', 'rgb(23, 25, 29)'])
  expect(look.fan?.slice(0, 4)).toEqual(['4px', '8px', 'rgb(23, 25, 29)', '0px'])
  // No pulse while the market is far from its close.
  await expect(page.locator('.deadline-pulse')).toHaveCount(0)
})

test('/game live: a new price swings the needle on the CSS spring, about the hub', async ({
  page,
}) => {
  await observeLayoutShifts(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const game = await open(page, 'live')
  const before = game.markets[0]?.price ?? 0
  // Watch for the swing before the price moves, so the first frame is caught.
  await page.evaluate(() => {
    const w = window as unknown as { __swing?: Promise<unknown> }
    w.__swing = new Promise((resolve) => {
      const begin = (el: Element) => {
        const t0 = performance.now()
        const anims = el.getAnimations()
        const anim = anims[0]
        const keys = (anim?.effect as KeyframeEffect | undefined)?.getKeyframes() ?? []
        const skip = ['offset', 'computedOffset', 'easing', 'composite']
        const props = [
          ...new Set(keys.flatMap((k) => Object.keys(k).filter((p) => !skip.includes(p)))),
        ]
        const angle = () => {
          const m = new DOMMatrix(getComputedStyle(el).transform)
          return (Math.atan2(m.b, m.a) * 180) / Math.PI
        }
        const samples = [angle()]
        const step = () => {
          samples.push(angle())
          if (performance.now() - t0 < 900) {
            requestAnimationFrame(step)
            return
          }
          resolve({
            count: anims.length,
            duration: anim?.effect?.getComputedTiming().duration,
            easing: getComputedStyle(el).animationTimingFunction,
            props,
            first: samples[0] ?? 0,
            min: Math.min(...samples),
            last: samples.at(-1) ?? 99,
            frames: samples.length,
            bounce: el.getAttribute('data-bounce'),
            finished: el.getAnimations().every((a) => a.playState === 'finished'),
          })
        }
        requestAnimationFrame(step)
      }
      const obs = new MutationObserver(() => {
        const el = document.querySelector('[data-needle="price"] [data-swing]')
        if (!el) return
        obs.disconnect()
        begin(el)
      })
      obs.observe(document.body, { subtree: true, childList: true })
    })
  })
  movePrice(game, 0.4)
  const run = (await page.evaluate(
    () => (window as unknown as { __swing: Promise<unknown> }).__swing,
  )) as {
    count: number
    duration: number
    easing: string
    props: string[]
    first: number
    min: number
    last: number
    frames: number
    bounce: string | null
    finished: boolean
  }
  const moved = (before - 0.4) * SWEEP
  expect(run.count).toBe(1)
  expect(run.duration).toBe(650)
  expect(run.easing).toMatch(/^linear\(/)
  // A move of about 20 points takes the biggest bounce (A2: clutch.ts springBounce).
  expect(run.bounce).toBe('3')
  expect(run.props).toEqual(['transform'])
  // It starts at (or just past) the old angle, swings past the new price and back, and stops on it.
  expect(run.first).toBeLessThanOrEqual(moved + 0.01)
  expect(run.first).toBeGreaterThan(moved * 0.6)
  expect(run.min).toBeLessThan(-0.01 * moved)
  expect(run.min).toBeGreaterThan(-0.05 * moved)
  expect(Math.abs(run.last)).toBeLessThan(0.01)
  expect(run.finished).toBe(true)
  // The needle itself points at the new price.
  await expect(page.locator('[data-needle="price"]')).toHaveAttribute(
    'transform',
    `rotate(${Math.round((-135 + 0.4 * SWEEP) * 100) / 100} 100 100)`,
  )

  // Pivot: with a second swing paused at 120 ms, the needle line still runs through the hub.
  movePrice(game, 0.7)
  const pivot = await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-needle="price"] [data-swing]')
      const anim = el?.getAnimations()[0]
      const at = el?.closest('[data-needle]')?.getAttribute('transform') ?? ''
      if (!el || !anim || !at.startsWith('rotate(54')) return null
      anim.pause()
      anim.currentTime = 120
      const line = el.querySelector('line')
      const hub = el.closest('svg')?.querySelector('circle[r="5"]')
      if (!line || !hub) return null
      const h = hub.getBoundingClientRect()
      const l = line.getBoundingClientRect()
      const hx = h.x + h.width / 2
      const hy = h.y + h.height / 2
      // The line runs from 8 behind the hub to 72 ahead: its box holds the hub.
      return {
        inside:
          hx >= l.left - 0.5 && hx <= l.right + 0.5 && hy >= l.top - 0.5 && hy <= l.bottom + 0.5,
        box: [l.left, l.top, l.right, l.bottom].map((n) => Math.round(n)),
        hub: [Math.round(hx), Math.round(hy)],
      }
    },
    null,
    { timeout: 10_000 },
  )
  const p = (await pivot.jsonValue()) as { inside: boolean; box: number[]; hub: number[] }
  expect(p.inside, JSON.stringify(p)).toBe(true)
  // A swing moves nothing else on the page.
  const shifts = await page.evaluate(() => window.__shifts ?? [])
  expect(shifts.filter((s) => s.startTime > 3_000)).toEqual([])
})

test('/game live, reduced motion: the needle jumps and crossfades in 120 ms, ticks and words stay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const game = await open(page, 'live')
  movePrice(game, 0.4)
  await page.locator('[data-needle-was="price"]').waitFor({ state: 'attached', timeout: 10_000 })
  const run = await page.evaluate(() => {
    const swing = document.querySelectorAll('[data-swing]').length
    const all = document.getAnimations().map((a) => {
      const keys = (a.effect as KeyframeEffect | null)?.getKeyframes() ?? []
      const target = (a.effect as KeyframeEffect | null)?.target as Element | null
      return {
        on:
          target?.getAttribute('data-needle') ??
          target?.getAttribute('data-needle-was') ??
          target?.tagName,
        duration: a.effect?.getComputedTiming().duration,
        props: [
          ...new Set(
            keys.flatMap((k) =>
              Object.keys(k).filter(
                (p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p),
              ),
            ),
          ),
        ],
      }
    })
    return { swing, all }
  })
  expect(run.swing).toBe(0)
  // Nothing on the page moves: no animation of transform anywhere.
  for (const a of run.all) expect(a.props, JSON.stringify(a)).not.toContain('transform')
  // The needle's crossfade: opacity only, 120 ms, the old needle out and the new one in.
  const needle = run.all.filter((a) => a.on === 'price')
  expect(needle.length).toBe(2)
  for (const a of needle) {
    expect(a.props).toEqual(['opacity'])
    expect(a.duration).toBeLessThanOrEqual(120)
  }
  await expect(page.locator('[data-needle="price"]')).toHaveAttribute(
    'transform',
    `rotate(${Math.round((-135 + 0.4 * SWEEP) * 100) / 100} 100 100)`,
  )
  await expect(page.locator('[data-tape-move]')).toHaveCount(game.activity.moves?.length ?? -1)
  await expect(page.locator('[data-who-moved]')).toContainText(
    `our bot ${game.activity.agent.swaps}`,
  )
})

test('/game closing: the pulse runs once a second, twice in the last minute, transform and opacity only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open(page, 'closing')
  const pulse = page.locator('.deadline-pulse')
  await expect(pulse).toHaveAttribute('data-deadline', 'near')
  const read = () =>
    pulse.evaluate((el) =>
      el.getAnimations().map((a) => ({
        duration: a.effect?.getComputedTiming().duration,
        iterations: a.effect?.getComputedTiming().iterations,
        props: [
          ...new Set(
            ((a.effect as KeyframeEffect | null)?.getKeyframes() ?? []).flatMap((k) =>
              Object.keys(k).filter(
                (p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p),
              ),
            ),
          ),
        ].sort(),
      })),
    )
  expect(await read()).toEqual([
    { duration: 1000, iterations: Number.POSITIVE_INFINITY, props: ['opacity', 'transform'] },
  ])
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await open(page, 'closing', (now) => now + 45)
  await expect(pulse).toHaveAttribute('data-deadline', 'last')
  expect((await read())[0]?.duration).toBe(500)
})

test('/game closing, reduced motion: no pulse, even with the app switch set to full motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, 'closing')
  const pulse = page.locator('.deadline-pulse')
  await expect(pulse).toBeAttached()
  const still = () =>
    pulse.evaluate((el) => ({
      running: el.getAnimations().length,
      opacity: getComputedStyle(el).opacity,
    }))
  expect(await still()).toEqual({ running: 0, opacity: '0' })
  // The words still say it, and every tick stays.
  await expect(page.locator('.dial[data-state="closing"]')).toHaveAttribute(
    'aria-label',
    /closes in/,
  )
  await expect(page.locator('[data-tape-move]')).toHaveCount(12)
  // The app's own switch asks for full motion: the pulse still waits for no-preference.
  await page.addInitScript(
    ([key]) => {
      try {
        localStorage.setItem(key, JSON.stringify({ reducedMotion: false }))
      } catch {}
    },
    [FEEL_KEY] as const,
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'full')
  await expect(pulse).toBeAttached()
  expect(await still()).toEqual({ running: 0, opacity: '0' })
})

const SHOT_SIZES = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]

for (const vp of SHOT_SIZES) {
  test(`M4 shots at ${vp.width}×${vp.height}`, async ({ page }) => {
    test.skip(!SHOTS, 'set M4_SHOTS to a folder outside the repo to take the shots')
    await page.setViewportSize(vp)
    for (const state of ['live', 'closing'] as const) {
      for (const motion of ['no-preference', 'reduce'] as const) {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.emulateMedia({ reducedMotion: motion })
        await open(page, state)
        await expect(page.locator('[data-tape-move]').first()).toBeAttached()
        const tag = `${state}-${vp.width}x${vp.height}-${motion === 'reduce' ? 'reduced' : 'motion'}`
        await page.screenshot({ path: join(SHOTS ?? '', `m4-${tag}.png`) })
        await page
          .locator('.dial')
          .first()
          .screenshot({ path: join(SHOTS ?? '', `m4-dial-${tag}.png`) })
        await page
          .locator('[data-tape]')
          .screenshot({ path: join(SHOTS ?? '', `m4-tape-${tag}.png`) })
        if (state === 'live' && motion === 'no-preference') {
          // The chart, loaded by a press in its region, draws the same ticks on its canvas.
          await page.locator('[data-tape]').dispatchEvent('pointerdown')
          await expect(page.locator('[data-tape="chart"] canvas').first()).toBeAttached()
          await page.waitForTimeout(500)
          await page
            .locator('[data-tape]')
            .screenshot({ path: join(SHOTS ?? '', `m4-tape-chart-${tag}.png`) })
        }
      }
    }
  })
}
