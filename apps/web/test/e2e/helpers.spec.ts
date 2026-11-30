// The harness's own checks: inFirstViewport measures against the banner's top, never the
// viewport's bottom, and the layout-shift observer sees a real shift and none on a still page.
// Plain pages from setContent: no server data is involved.
import { expect, test } from '@playwright/test'
import { layoutShifts, observeLayoutShifts } from './layout-shift'
import { bannerOf, inFirstViewport } from './viewport'

/** A page with a 37 px fixed banner (1 px border, 8 px padding twice, a 20 px line). */
const page37 = (blockTop: number, blockHeight: number) => `<!doctype html>
<style>body{margin:0;font:16px/20px sans-serif}
.band{position:fixed;left:0;right:0;bottom:0;border-top:1px solid;padding:8px 16px;line-height:20px}
#x{position:absolute;left:0;width:100px;top:${blockTop}px;height:${blockHeight}px}</style>
<div id="x"></div><div class="band" role="note">Play money</div>`

test('the fold is the banner top: y 775 at 375×812', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.setContent(page37(700, 67))
  const p = await inFirstViewport(page.locator('#x'), { banner: bannerOf(page), margin: 8 })
  expect(p.fold).toBe(775)
  expect(p.bottom).toBe(767)
  expect(p.clearance).toBe(8)
  expect(p.inside).toBe(true)
})

test('an element below the banner top is outside, though inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.setContent(page37(700, 80))
  const p = await inFirstViewport(page.locator('#x'), { banner: bannerOf(page), margin: 8 })
  // Ends at 780, under the 812 viewport bottom, but 5 px under the banner's top.
  expect(p.bottom).toBe(780)
  expect(p.clearance).toBe(-5)
  expect(p.inside).toBe(false)
})

test('measures at scroll 0, whatever the page scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.setContent(`${page37(1_400, 40)}<div style="height:3000px"></div>`)
  await page.evaluate(() => window.scrollTo(0, 1_000))
  const p = await inFirstViewport(page.locator('#x'), { banner: bannerOf(page) })
  expect(p.bottom).toBe(1_440)
  expect(p.inside).toBe(false)
})

test('the observer reports CLS 0 on a still page', async ({ page }) => {
  await observeLayoutShifts(page)
  await page.goto('data:text/html,<p style="margin:40px">still</p>')
  const { cls, shifts } = await layoutShifts(page)
  expect(shifts).toEqual([])
  expect(cls).toBe(0)
})

test('the observer reports a shift a late block causes', async ({ page }) => {
  await observeLayoutShifts(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(
    'data:text/html,<div id="slot"></div><p id="t" style="margin:0;height:200px;background:%23ccc">text</p>',
  )
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        setTimeout(() => {
          const slot = document.getElementById('slot')
          if (slot) slot.style.height = '120px'
          done()
        }, 300),
      ),
  )
  const { cls, shifts } = await layoutShifts(page)
  expect(shifts.length).toBeGreaterThan(0)
  expect(cls).toBeGreaterThan(0)
  expect(shifts[0]?.sources[0]?.node).toContain('p#t')
})
