// The trust parts in the real browser (first screen v2 §5.1, §5.2, §5.6, S10), on `next start` with
// no database (scripts/lib/serve.mjs), so GET /record is down and every route must show the cold
// proof line without waiting for it. Each footer fact is shown here: no request to another origin,
// no Set-Cookie on any route and an empty document.cookie, fonts from /_next/static/media, and no
// request that carries the stored play key. Seeded API answers only (test/e2e/seed.ts).
import { HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import { expect, type Page, test } from '@playwright/test'
import { PUBLIC_RPC } from '../../lib/format'
import { BURNER_KEY } from '../../lib/key-store'
import { GAME_ID, seedApi, seedGame, seedWallet, testKey } from './seed'

const nowSecs = () => Math.floor(Date.now() / 1000)

const ROUTES = [
  '/',
  `/game/${GAME_ID}`,
  '/practice',
  '/study',
  '/agent',
  '/me',
  '/limits',
  `/verify/${testKey(11)}`,
  '/no-such-page',
]

/** Every request and response of the page, kept for the checks after it settles. */
function record(page: Page) {
  const requests: {
    url: string
    body: string | null
    type: string
    method: string
    from: string
  }[] = []
  const cookies: string[] = []
  const csp: string[] = []
  page.on('request', (req) =>
    requests.push({
      url: req.url(),
      body: req.postData(),
      type: req.resourceType(),
      method: req.method(),
      from: page.url(),
    }),
  )
  page.on('response', async (res) => {
    for (const h of await res.headersArray()) {
      if (h.name.toLowerCase() === 'set-cookie') cookies.push(`${res.url()}: ${h.value}`)
    }
  })
  page.on('console', (msg) => {
    if (/Content Security Policy|Refused to/i.test(msg.text())) csp.push(msg.text())
  })
  return { requests, cookies, csp }
}

test.describe('the proof line and the footer facts on every route (§5.1, §5.6)', () => {
  for (const width of [375, 1280]) {
    test(`every route at ${width}: the cold proof line, the facts, no cookie, no other origin`, async ({
      page,
      baseURL,
    }) => {
      test.setTimeout(180_000)
      await page.setViewportSize({ width, height: 812 })
      const now = nowSecs()
      const wallet = await seedWallet(page)
      await seedApi(page, [seedGame('live', now)], now, { wallet })
      // /verify checks in this browser against a Solana RPC (its one stated exception, R33):
      // answered here, so the test reaches no network, and asserted apart below.
      await page.route(`${PUBLIC_RPC}/**`, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: null } }),
        }),
      )
      const seen = record(page)
      for (const path of ROUTES) {
        await page.goto(path)
        const line = page.locator('aside[aria-label="Proof"]')
        await expect(line, path).toBeVisible()
        // No database here: GET /record is down, so the line is the cold invitation.
        await expect(line, path).toHaveAttribute('data-proof-line', 'cold')
        const narrow = line.locator('[data-variant="narrow"]')
        const wide = line.locator('[data-variant="wide"]')
        if (width < 768) {
          await expect(narrow, path).toBeVisible()
          await expect(wide, path).toBeHidden()
          expect((await narrow.innerText()).trim().length, path).toBeLessThanOrEqual(36)
        } else {
          await expect(wide, path).toBeVisible()
          await expect(narrow, path).toBeHidden()
        }
        expect(await line.innerText(), path).not.toMatch(/\bof\b/)
        // Above the sticky header, so it scrolls away.
        const header = await page.locator('header.sticky').first().boundingBox()
        const box = await line.boundingBox()
        expect((box?.y ?? 0) + (box?.height ?? 0), path).toBeLessThanOrEqual((header?.y ?? 0) + 1)
        await expect(page.locator('[data-footer-facts]'), path).toBeVisible()
        await expect(page.locator('[data-footer-facts] li'), path).toHaveCount(5)
        // Nothing scrolls sideways.
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        expect(sideways, path).toBeLessThanOrEqual(0)
        expect(await page.evaluate(() => document.cookie), path).toBe('')
      }
      await page.waitForLoadState('networkidle')
      const origin = new URL(baseURL as string).origin
      const away = seen.requests.filter((r) => new URL(r.url).origin !== origin)
      // Only the /verify page's own check, a JSON-RPC read of the public RPC; nothing else.
      for (const r of away) {
        expect(new URL(r.from).pathname, r.url).toMatch(/^\/verify\//)
        expect(new URL(r.url).origin, r.url).toBe(new URL(PUBLIC_RPC).origin)
        expect(r.method, r.url).toBe('POST')
        expect(JSON.parse(r.body ?? '{}').method, r.url).toBe('getAccountInfo')
      }
      expect(away.filter((r) => !new URL(r.from).pathname.startsWith('/verify/'))).toEqual([])
      expect(seen.cookies).toEqual([])
      expect(seen.csp).toEqual([])
      // Fonts from this site's build only.
      const fonts = seen.requests.filter((r) => r.type === 'font')
      expect(fonts.length).toBeGreaterThan(0)
      for (const f of fonts) expect(new URL(f.url).pathname).toMatch(/^\/_next\/static\/media\//)
      // The play key stays in this browser: no request URL or body carries it.
      const secret = await page.evaluate((k) => localStorage.getItem(k), BURNER_KEY)
      expect(secret?.length ?? 0).toBeGreaterThan(40)
      for (const r of seen.requests) {
        expect(r.url.includes(secret as string), r.url).toBe(false)
        expect((r.body ?? '').includes(secret as string), r.url).toBe(false)
      }
    })
  }
})

test('the metric-adjusted fallback faces are served beside the fonts (§8.2)', async ({ page }) => {
  await page.goto('/limits')
  const faces = await page.evaluate(() => {
    const out: string[] = []
    for (const sheet of Array.from(document.styleSheets)) {
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule instanceof CSSFontFaceRule) out.push(rule.cssText)
      }
    }
    return out
  })
  expect(faces.some((f) => /size-adjust: 110\.84%/.test(f) && /local\("Arial"\)/.test(f))).toBe(
    true,
  )
  // JetBrains Mono's stand-in is a monospace face of the font's width (test/fonts.test.ts).
  expect(
    faces.some(
      (f) =>
        /Horagon Mono Fallback/.test(f) &&
        /size-adjust: 99\.98%/.test(f) &&
        /local\("Courier New"\)/.test(f),
    ),
  ).toBe(true)
  expect(faces.some((f) => /size-adjust: 131\.49%/.test(f))).toBe(false)
})

test('the glyphs draw from the same-origin sprite, under the CSP (§8.3)', async ({ page }) => {
  const seen = record(page)
  await page.goto('/limits')
  const glyph = page.locator('svg.glyph use').first()
  await expect
    .poll(() => glyph.evaluate((u) => (u as SVGGraphicsElement).getBBox().width))
    .toBeGreaterThan(0)
  expect(seen.requests.some((r) => new URL(r.url).pathname === '/glyphs.svg')).toBe(true)
  expect(seen.csp).toEqual([])
})

test('/limits shows both program ids in full, each fact with its source (§5.2)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/limits')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'What we keep, and what we cannot vouch for',
  )
  for (const id of [HORAGON_PROGRAM_ID.toBase58(), PM_AMM_PROGRAM_ID.toBase58()]) {
    const block = page.locator(`[data-long-id="${id}"]`)
    await expect(block).toBeVisible()
    expect((await block.locator('[data-groups]').innerText()).replace(/\s/g, '')).toBe(id)
    // 8 groups a row in the column (§8.4): 44 characters are 11 groups, 8 then 3.
    const rows = await block.locator('[data-groups]').evaluate((p) => {
      const at = new Map<number, number>()
      for (const g of p.querySelectorAll('span')) {
        const y = Math.round(g.getBoundingClientRect().top)
        at.set(y, (at.get(y) ?? 0) + 1)
      }
      return [...at.values()]
    })
    expect(rows[0]).toBe(8)
    expect(rows.reduce((a, b) => a + b, 0)).toBe(Math.ceil(id.length / 4))
  }
  const facts = page.locator('[data-fact]')
  const n = await facts.count()
  expect(n).toBeGreaterThanOrEqual(10)
  await expect(page.locator('[data-fact] [data-source]')).toHaveCount(n)
})

test('GET /verify answers 307, to /limits#check while no night is told', async ({ request }) => {
  const res = await request.get('/verify', { maxRedirects: 0 })
  expect(res.status()).toBe(307)
  expect(res.headers().location).toBe('/limits#check')
  expect(res.headers()['set-cookie']).toBeUndefined()
})
