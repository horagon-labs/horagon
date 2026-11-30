// The Tape's still drawing against the chart that replaces it (spec 3.2, 11.3), in the real
// browser at 390×844 and 1280×800: the still plot fills the chart's plot box exactly (not a strip
// at the viewBox's ratio), the swap moves no box, and every vertex of the still market line sits
// on the line the chart then paints. Seeded API answers only (test/e2e/seed.ts).
import { expect, type Page, test } from '@playwright/test'
import { seedApi, seedGame } from './seed'

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
] as const

/** How far, in CSS px, a still edge or vertex may sit from the chart's. */
const TOLERANCE = 2

const nowSecs = () => Math.floor(Date.now() / 1000)

type Box = { x: number; y: number; width: number; height: number }

const boxOf = (page: Page, selector: string): Promise<Box> =>
  page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })

const near = (a: Box, b: Box) =>
  Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height),
  )

for (const vp of WIDTHS) {
  test(`/game live at ${vp.width}×${vp.height}: the still tape is the chart's plot, line for line`, async ({
    page,
  }) => {
    await page.setViewportSize(vp)
    const now = nowSecs()
    const game = seedGame('live', now)
    await seedApi(page, [game], now)
    await page.goto(`/game/${game.id}`)
    await expect(page.locator('[data-tape="still"] polyline.stroke-live')).toBeAttached()
    await page.locator('[data-tape]').scrollIntoViewIfNeeded()

    const frame = await boxOf(page, '[data-tape] > div')
    const plot = await boxOf(page, '[data-tape-plot]')
    const lines = await boxOf(page, '[data-tape-still] svg')
    // The plot is the box less the price scale (52 px) and the time axis (28 px), and the lines
    // fill its height: the failure this guards drew them in a strip about 66 px tall.
    // Layout rounds to 1/64 px, so "equal" is within half a pixel.
    expect(frame.height).toBe(224)
    const want = { x: frame.x, y: frame.y, width: frame.width - 52, height: frame.height - 28 }
    expect(near(plot, want), JSON.stringify({ plot, want })).toBeLessThanOrEqual(0.5)
    const fill = { x: plot.x, y: plot.y, width: plot.width - 40, height: plot.height }
    expect(near(lines, fill), JSON.stringify({ lines, fill })).toBeLessThanOrEqual(0.5)

    // Each still vertex of the market line, in page px.
    const vertices = await page.locator('[data-tape-still] polyline.stroke-live').evaluate(
      (el, box) =>
        (el.getAttribute('points') ?? '')
          .trim()
          .split(/\s+/)
          .map((p) => p.split(',').map(Number))
          .map(([x = 0, y = 0]) => ({
            x: box.x + (x / 1000) * box.width,
            y: box.y + (y / 100) * box.height,
          })),
      lines,
    )
    expect(vertices.length).toBeGreaterThan(1)

    // The chart loads on a press inside the Tape (intent), into the same box.
    await page.locator('[data-tape]').dispatchEvent('pointerdown')
    await expect(page.locator('[data-tape="chart"] canvas').first()).toBeAttached()
    // The chart's pane: the widest cell of its first row (the price scales are the others).
    const pane = page.locator('[data-tape-chart] table tr:first-child td').filter({
      has: page.locator('canvas'),
    })
    await expect
      .poll(async () => {
        const cells = await pane.evaluateAll((tds) =>
          tds.map((td) => {
            const r = td.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height }
          }),
        )
        const widest = cells.sort((a, b) => b.width - a.width)[0]
        return widest ? near(widest, plot) : Number.POSITIVE_INFINITY
      })
      .toBeLessThanOrEqual(TOLERANCE)
    expect(await boxOf(page, '[data-tape] > div')).toEqual(frame)

    // The live line the chart paints passes through every still vertex, within 2 px.
    const live = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--color-live').trim(),
    )
    await expect
      .poll(async () =>
        page.evaluate(
          ({ points, color, tolerance }) => {
            const hex = color.replace('#', '')
            const rgb = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
            const canvases = [...document.querySelectorAll('[data-tape-chart] canvas')].filter(
              (c): c is HTMLCanvasElement => c instanceof HTMLCanvasElement,
            )
            const misses: string[] = []
            for (const p of points) {
              let best = Number.POSITIVE_INFINITY
              for (const c of canvases) {
                const r = c.getBoundingClientRect()
                if (p.x < r.left || p.x >= r.right || p.y < r.top || p.y >= r.bottom) continue
                const sx = c.width / r.width
                const sy = c.height / r.height
                const ctx = c.getContext('2d')
                if (!ctx) continue
                // The columns either side too: the last vertex is where the line ends.
                const mid = Math.round((p.x - r.left) * sx)
                for (const col of [mid - 1, mid, mid + 1]) {
                  if (col < 0 || col >= c.width) continue
                  const data = ctx.getImageData(col, 0, 1, c.height).data
                  for (let row = 0; row < c.height; row++) {
                    const px = (k: number) => data[row * 4 + k] ?? 0
                    const d = [0, 1, 2].reduce((sum, k) => sum + Math.abs(px(k) - (rgb[k] ?? 0)), 0)
                    if (px(3) > 200 && d < 60)
                      best = Math.min(best, Math.abs(r.top + row / sy - p.y))
                  }
                }
              }
              if (best > tolerance) misses.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}: ${best}`)
            }
            return misses
          },
          { points: vertices, color: live, tolerance: TOLERANCE },
        ),
      )
      .toEqual([])
  })
}
