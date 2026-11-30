// A self-contained Playwright harness for the game page (first-screen v2 S4). It runs a
// production build with `next start`, answers the browser's API v1 calls from the unit-test
// fixtures (lib/chrono/fixtures.ts), and never reaches a real API, RPC or database: with no
// server environment the first HTML holds the loading dial, and the page draws the game from
// the mocked poll. Playwright is not a dependency of this package: PLAYWRIGHT_CORE names a local
// playwright-core folder (its Chromium in the shared ms-playwright cache), else the package is
// resolved normally. AXE_SOURCE names a local axe.min.js for the accessibility runs.
import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import bs58 from 'bs58'

export const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The fixtures the unit tests use, so the e2e draws the same games (types are erased). */
export const fixtures = await import(pathToFileURL(join(WEB, 'lib', 'chrono', 'fixtures.ts')).href)

export async function loadPlaywright() {
  const dir = process.env.PLAYWRIGHT_CORE
  return dir ? import(pathToFileURL(join(dir, 'index.mjs')).href) : import('playwright-core')
}

/** `next start` on `port`, from this package's own build; resolves once it answers. */
export async function startServer(port) {
  const next = join(WEB, 'node_modules', 'next', 'dist', 'bin', 'next')
  const child = spawn(process.execPath, [next, 'start', '-p', String(port)], {
    cwd: WEB,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production' },
  })
  const base = `http://localhost:${port}`
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${base}/icon.svg`)
      if (res.ok) return { base, stop: () => child.kill() }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  child.kill()
  throw new Error('next start did not answer within 60 s')
}

/**
 * A throwaway devnet play wallet for this run only, as the page stores it (lib/key-store.ts):
 * base58 of the 32-byte seed and the 32-byte public key. Never funded, never sent anywhere.
 */
export function testBurner() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url')
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')
  return { secret: bs58.encode(Buffer.concat([seed, pub])), address: bs58.encode(pub) }
}

const json = (body, status = 200) => ({
  status,
  contentType: status < 400 ? 'application/json' : 'application/problem+json',
  body: JSON.stringify(body),
})

const problem = (status, code) =>
  json({ type: `/docs/errors#${code}`, title: code, status, code, message: code }, status)

/**
 * Answers /api/v1 from a scenario: `game` (a GameDetail), `history`, `startTs`, `quote`,
 * `balance`. With `failAfter`, the game poll fails after that many answers (the Reconnecting
 * line). Any other call is a 404, logged in `unmocked`.
 */
export async function mockApi(context, s) {
  const f = fixtures
  const log = { unmocked: [], gameCalls: 0 }
  const m = s.game.markets[0]
  await context.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/api\/v1/, '')
    if (path === `/games/${s.game.id}`) {
      log.gameCalls++
      if (s.failAfter !== undefined && log.gameCalls > s.failAfter) {
        return route.fulfill(problem(503, 'UPSTREAM_UNAVAILABLE'))
      }
      return route.fulfill(json(s.game))
    }
    if (path === `/games/${s.game.id}/history`) return route.fulfill(json(s.history ?? f.history()))
    if (m && path === `/markets/${m.pubkey}`) {
      return route.fulfill(
        json({
          pubkey: m.pubkey,
          gameId: s.game.id,
          kind: 'winner',
          status: m.status,
          authority: f.WALLET,
          collateralMint: f.WALLET,
          yesMint: m.pubkey,
          noMint: m.pubkey,
          startTs: s.startTs,
          endTs: m.endTs,
          now: f.NOW,
          price: m.price ?? 0.5,
          liquidityUsdc: '1000',
          resolved: false,
          winningSide: null,
          externalLp: false,
        }),
      )
    }
    if (path === '/quote') return route.fulfill(json(s.quote ?? f.quote()))
    const positions = /^\/positions\/([1-9A-HJ-NP-Za-km-z]+)$/.exec(path)
    if (positions) {
      return route.fulfill(
        json({ wallet: positions[1], usdcBalance: s.balance ?? '493.74', positions: [] }),
      )
    }
    log.unmocked.push(path)
    return route.fulfill(problem(404, 'NOT_FOUND'))
  })
  return log
}

/** Stores the play wallet (and the 18+ answer, unless `ageNeeded`) before any page script. */
export async function seedStorage(context, burner, { ageNeeded }) {
  await context.addInitScript(
    ([secret, age]) => {
      localStorage.setItem('horagon.burner.v1', secret)
      if (!age) localStorage.setItem('horagon.age18.v1', JSON.stringify({ affirmedAt: 1 }))
      else localStorage.removeItem('horagon.age18.v1')
    },
    [burner.secret, ageNeeded],
  )
}

/** The PlayMoneyBanner's top: the page's fold (spec 3.7), never the viewport bottom. */
export async function bannerTop(page) {
  return page.evaluate(() => {
    const el = [...document.querySelectorAll('[role="note"]')].find((n) => !n.closest('dialog'))
    const box = el?.getBoundingClientRect()
    return box ? { top: box.top, height: box.height } : null
  })
}

/**
 * Where a locator sits against the fold, at the current scroll: its box and the room left above
 * the banner's top (`room` < 0: below the fold).
 */
export async function inFirstViewport(locator, { banner }) {
  const box = await locator.boundingBox()
  if (!box) return { found: false }
  const bottom = box.y + box.height
  return { found: true, top: box.y, bottom, fold: banner, room: banner - bottom }
}

/** Starts summing layout shifts from now on; `read()` returns both sums and the entries. */
export async function watchShifts(page) {
  await page.evaluate(() => {
    const w = window
    w.__shifts = []
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        w.__shifts.push({
          value: e.value,
          hadRecentInput: e.hadRecentInput,
          at: e.startTime,
          sources: (e.sources ?? []).map((s) => ({
            node: s.node?.outerHTML?.slice(0, 80) ?? '(removed)',
            from: [s.previousRect.y, s.previousRect.height],
            to: [s.currentRect.y, s.currentRect.height],
          })),
        })
      }
    }).observe({ type: 'layout-shift', buffered: false })
  })
  return {
    read: () =>
      page.evaluate(() => {
        const all = window.__shifts
        const sum = (xs) => xs.reduce((a, e) => a + e.value, 0)
        return { raw: sum(all), cls: sum(all.filter((e) => !e.hadRecentInput)), entries: all }
      }),
  }
}

/** axe-core in the page, by evaluating its source (the nonce CSP blocks an added script tag). */
export async function axe(page, include) {
  const src = process.env.AXE_SOURCE
  if (!src) return null
  const has = await page.evaluate(() => typeof window.axe === 'object')
  if (!has) await page.evaluate(readFileSync(src, 'utf8'))
  return page.evaluate(async (sel) => {
    const r = await window.axe.run(sel ? document.querySelector(sel) : document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    })
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
    }))
  }, include ?? null)
}
