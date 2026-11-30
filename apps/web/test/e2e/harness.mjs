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
  try {
    return await (dir
      ? import(pathToFileURL(join(dir, 'index.mjs')).href)
      : import('playwright-core'))
  } catch (e) {
    throw new Error(
      `playwright-core not found (${dir ?? 'not installed here'}): set PLAYWRIGHT_CORE to a local playwright-core folder`,
      { cause: e },
    )
  }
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
 * A NETWORK problem as the API's own problemBody (packages/api/src/problem.ts) writes it, with
 * the API's words: what a reader really sees when the chain or the faucet does not answer.
 */
const network = (detail, hint) =>
  json(
    { type: '/docs/errors#NETWORK', title: 'NETWORK', status: 502, detail, code: 'NETWORK', hint },
    502,
  )
/** A quote's pool read failing in the API's rpc() wrap (packages/api/src/chain.ts). */
const QUOTE_DOWN = [
  'RPC call failed: getAccountInfo',
  'The server could not reach Solana; retry in a few seconds.',
]
/** A 503 page from in front of the API: the SDK says what it asked, as its own words. */
const EDGE_503 = '<!doctype html><title>503 Service Unavailable</title>'
/** The faucet not answering (packages/api/src/faucet.ts), with NETWORK's default hint. */
const FAUCET_DOWN = [
  'The pm-AMM faucet did not answer',
  'Check your connection and RPC URL, then retry.',
]

/**
 * Answers /api/v1 from a scenario: `game` (a GameDetail), `history`, `startTs`, `quote`,
 * `balance`, `counterparty` (GET /practice, which a Practice game page reads in the browser when
 * the server's first frame has none: here, always). With `failAfter`, the game poll fails after
 * that many answers (the Reconnecting line); with `quoteFails` every quote, and with `faucetFails`
 * every faucet request, is the API's NETWORK problem (`quoteFails: 'edge'`: a 503 page instead).
 * `practiceDelay` holds GET /practice back that many ms, so its answer lands after the first
 * paint, as on a slow read; `practiceFails` answers it 503 UPSTREAM_UNAVAILABLE, every time
 * (the browser's read fails as well as the server's). Any other call is a 404, logged in `unmocked`.
 */
export async function mockApi(context, s) {
  const f = fixtures
  const log = { unmocked: [], gameCalls: 0 }
  const m = s.game.markets[0]
  await context.route('**/api/v1/**', async (route) => {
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
    if (path === '/quote') {
      // 'edge': a 503 page from in front of the API (a proxy, a cold start), not a problem body.
      if (s.quoteFails === 'edge') {
        return route.fulfill({ status: 503, contentType: 'text/html', body: EDGE_503 })
      }
      if (s.quoteFails) return route.fulfill(network(...QUOTE_DOWN))
      return route.fulfill(json(s.quote ?? f.quote()))
    }
    if (path === '/faucet' && s.faucetFails) return route.fulfill(network(...FAUCET_DOWN))
    if (path === '/practice') {
      if (s.practiceDelay) await new Promise((r) => setTimeout(r, s.practiceDelay))
      if (s.practiceFails) return route.fulfill(problem(503, 'UPSTREAM_UNAVAILABLE'))
      return route.fulfill(
        json({ current: null, nextAt: null, counterparty: s.counterparty ?? 'none' }),
      )
    }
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

/**
 * Sums layout shifts from the page's first script on (`buffered: true`), registered before any
 * page script runs, so nothing that lands early is missed. `read()` counts only the entries after
 * the game screen's first paint: two frames after its Pusher is in the DOM. Before that, the
 * harness's server has no data and draws the loading dial (production's first HTML holds the
 * game), so that swap is an artifact of the harness, not of the page.
 */
export async function watchShifts(context) {
  await context.addInitScript(() => {
    const w = window
    w.__shifts = []
    w.__gameAt = null
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        w.__shifts.push({
          value: e.value,
          hadRecentInput: e.hadRecentInput,
          at: e.startTime,
          sources: (e.sources ?? []).map((s) => ({
            node: s.node?.outerHTML?.slice(0, 80) ?? '(removed)',
            // The site header (the wallet button), apart from the game screen.
            header: s.node?.closest?.('header.sticky') != null,
            from: [s.previousRect.y, s.previousRect.height],
            to: [s.currentRect.y, s.currentRect.height],
          })),
        })
      }
    }).observe({ type: 'layout-shift', buffered: true })
    const seen = () => {
      if (w.__gameAt !== null || !document.querySelector('[data-pusher]')) return false
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          w.__gameAt = performance.now()
        }),
      )
      return true
    }
    const mo = new MutationObserver(() => {
      if (seen()) mo.disconnect()
    })
    mo.observe(document, { childList: true, subtree: true })
  })
  return {
    read: (page) =>
      page.evaluate(() => {
        const at = window.__gameAt
        const all = window.__shifts.filter((e) => at !== null && e.at > at)
        const sum = (xs) => xs.reduce((a, e) => a + e.value, 0)
        const headerOnly = (e) => e.sources.length > 0 && e.sources.every((s) => s.header)
        const screen = all.filter((e) => !headerOnly(e))
        return {
          gameAt: at === null ? null : Math.round(at),
          before: window.__shifts.length - all.length,
          raw: sum(all),
          cls: sum(all.filter((e) => !e.hadRecentInput)),
          // The game screen's own shifts, and the site header's apart (it predates S4).
          screenRaw: sum(screen),
          headerRaw: sum(all.filter(headerOnly)),
          count: all.length,
          entries: all,
        }
      }),
  }
}

/**
 * Holds back each script chunk whose body holds one of `markers` by `ms`, so a lazy part (the
 * crown panel, the tape's chart) lands while a shift observer is already running. `landed`
 * records when each held chunk was let through (Date.now()).
 */
export async function delayChunks(context, markers, ms) {
  const landed = []
  await context.route('**/_next/static/chunks/**', async (route) => {
    const res = await route.fetch()
    const body = await res.text()
    const hit = markers.find((m) => body.includes(m))
    if (hit) {
      await new Promise((r) => setTimeout(r, ms))
      landed.push({ marker: hit, at: Date.now() })
    }
    // The body is decoded text now: drop the encoding headers that described the wire form.
    const headers = { ...res.headers() }
    delete headers['content-encoding']
    delete headers['content-length']
    return route.fulfill({ status: res.status(), headers, body })
  })
  return landed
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
