// The first screen's local upstream (first screen v2 S9): API v1 answers from recorded fixtures,
// for the `next start` that the first-screen e2e drives (scripts/lib/serve.mjs --upstream). The
// server's first frames read these over HTTP on the loopback, so `/` renders the hero from the
// real ET 11-27 night (tests/fixtures/nights) with no database and no remote host. Its clock is
// the e2e clock (E2E_NOW, test/e2e/fixed-clock.mjs): Sat, Nov 28, 10:00 AM ET, the morning after.
// Test data only, every body parsed with the SDK's own schema before it is served.
//
// GET /__now answers the upstream's clock, so the browser's runs at the same time.
// Scenarios (POST /__scenario with {"name": …}):
// - `s2`: tonight's slate listed, no market open yet; the next Practice run in 47 min (S2).
// - `open`: tonight's first game on the court with its market open, the second open pre-tip (S4).
// - `slow`: `s2` with every read late: the board 500 ms, /practice 900 ms, /nights 600 ms and
//   /record 800 ms, so the CTA keeps its fallback (past its 400 ms cap) and the hero streams in
//   after the H1, still inside the first frame's 1,500 ms budget.
// - `down`: `s2` with every GET /games read failing (the board and the days before tonight's), so
//   no night is known: the hero keeps its fallback and nothing says "none" (first-screen §10).
// - `nights-down`: `s2` with GET /nights failing: the hero shows the night's strip, once.
// - `late-nights`: `s2` with GET /nights 3 s late, as production's cold reads were (2-5 s): past
//   the first frame's 1,500 ms, inside the hero's own wait, so the kept face still renders.
// - `cold`: `s2` as a cold production instance answers: the board at once, each ET day before
//   tonight's 2 s late and /nights 2.5 s late, so last night and then its story both come after
//   the first frame's 1,500 ms, inside the hero's 6 s: the kept face still renders.
// Each of tonight's games also answers GET /games/{id} (its detail: no trade yet, a resolution
// per market) and GET /games/{id}/history (empty), so a game page renders its face on the server
// (the dial flight e2e, test/e2e/dial-flight.spec.ts).
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GameDetailSchema,
  GameSchema,
  HistorySchema,
  NightSchema,
  PracticeResponseSchema,
  RecordSchema,
} from '@horagon/sdk'
import bs58 from 'bs58'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const fixture = (name) =>
  JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'nights', name), 'utf8'))

/** Sat, Nov 28, 10:00 AM ET: the morning after the ET 11-27 night. */
export const E2E_NOW = '2026-11-28T15:00:00.000Z'
export const LAST_NIGHT = '2026-11-27'

const NIGHT = NightSchema.parse(fixture(`${LAST_NIGHT}.night.json`))
const NIGHT_GAMES = fixture(`${LAST_NIGHT}.json`).games.map((g) => GameSchema.parse(g))

const iso = (secs) => new Date(secs * 1000).toISOString()
/** A well-formed public key from one repeated byte: test ids, never a real account. */
const key = (byte) => bs58.encode(new Uint8Array(32).fill(byte))

/** Tonight's slate (ET 11-28): five games, the first two of them with markets in `open`. */
function tonight(now, open) {
  const pairs = [
    ['MIA', 'NYK', '2026-11-29T00:00:00.000Z', 0.79],
    ['MIL', 'DET', '2026-11-29T00:30:00.000Z', 0.91],
    ['PHI', 'IND', '2026-11-29T01:00:00.000Z', 0.42],
    ['ATL', 'BOS', '2026-11-29T02:00:00.000Z', 0.74],
    ['DAL', 'PHX', '2026-11-29T03:00:00.000Z', 0.7],
  ]
  return pairs.map(([away, home, tip, p], i) => {
    const live = open && i === 0
    const preopen = open && i === 1
    const tipoff = live ? iso(now - 1_800) : preopen ? iso(now + 1_800) : tip
    const tipSecs = Date.parse(tipoff) / 1000
    return GameSchema.parse({
      id: `nba-40191${String(i).padStart(4, '0')}`,
      league: 'NBA',
      home,
      away,
      scheduledTipoff: tipoff,
      status: live ? 'live' : 'scheduled',
      homeScore: live ? 24 : 0,
      awayScore: live ? 19 : 0,
      period: live ? 1 : 0,
      clockSecs: live ? 212 : null,
      featured: i === 0,
      modelProb: p,
      markets:
        live || preopen
          ? [
              {
                pubkey: key(i + 20),
                kind: 'winner',
                status: 'open',
                endTs: tipSecs + 3 * 3_600,
                initialPriceBps: Math.round(p * 10_000),
                seedUsdc: '1000',
                price: live ? 0.83 : p,
                priceTs: now - 20,
                outcome: null,
              },
            ]
          : [],
      updatedAt: iso(now - 5),
    })
  })
}

/** A game of tonight's slate as GET /games/{id} answers it: no trade yet, a resolution per market. */
function detail(game) {
  const none = { swaps: 0, wallets: 0, volumeUsdc: '0' }
  return GameDetailSchema.parse({
    ...game,
    rules: [],
    resolutions: game.markets.map((m) => ({
      market: m.pubkey,
      kind: m.kind,
      status: m.status,
      outcome: null,
      evidenceHash: null,
      evidenceUrl: null,
      createSig: null,
      haltSig: null,
      proposeSig: null,
      finalizeSig: null,
      recycleSig: null,
      externalLp: false,
      gameMarket: key(60),
      proposedAt: null,
      challengeEndsAt: null,
    })),
    activity: {
      agent: { ...none, wallet: key(61), cappedAt: null, capKind: null },
      fans: none,
      others: none,
      lastFanTradeTs: null,
      lastAgentTradeTs: null,
    },
  })
}

const SCENARIOS = {
  s2: { open: false, delay: {} },
  open: { open: true, delay: {} },
  slow: { open: false, delay: { games: 500, practice: 900, nights: 600, record: 800 } },
  down: { open: false, delay: {}, fail: ['games'] },
  'nights-down': { open: false, delay: {}, fail: ['nights'] },
  'late-nights': { open: false, delay: { nights: 3_000 } },
  cold: { open: false, delay: { days: 2_000, nights: 2_500 } },
}

/** A failed read, as the API answers one. */
const FAILED = {
  status: 500,
  body: { title: 'INTERNAL', status: 500, code: 'INTERNAL', message: 'e2e failure' },
}

/** The upstream's own clock: E2E_NOW at start, then running. */
function clock(nowIso = E2E_NOW) {
  const offset = Date.parse(nowIso) - Date.now()
  return () => Math.floor((Date.now() + offset) / 1000)
}

export function answer(path, search, scenario, now) {
  const s = SCENARIOS[scenario] ?? SCENARIOS.s2
  const fails = s.fail ?? []
  if (path === '/games' && fails.includes('games')) return FAILED
  if (path.startsWith('/nights/') && fails.includes('nights')) return FAILED
  if (path === '/games') {
    const date = search.get('date')
    // One ET day's games (last night's search, the look-ahead): `days`, else the board's delay.
    const days = s.delay.days ?? s.delay.games
    if (date === LAST_NIGHT) return { body: { games: NIGHT_GAMES }, delay: days }
    if (date) return { body: { games: [] }, delay: days }
    return { body: { games: tonight(now, s.open) }, delay: s.delay.games }
  }
  const one = /^\/games\/([^/]+)(\/history)?$/.exec(path)
  if (one) {
    const game = tonight(now, s.open).find((g) => g.id === one[1])
    if (!game) return null
    const body = one[2]
      ? HistorySchema.parse({ gameId: game.id, snapshots: [], prices: [] })
      : detail(game)
    return { body, delay: s.delay.games }
  }
  if (path === `/nights/${LAST_NIGHT}`) return { body: NIGHT, delay: s.delay.nights }
  if (path === '/practice') {
    return {
      body: PracticeResponseSchema.parse({
        current: null,
        nextAt: now + 47 * 60,
        counterparty: 'none',
      }),
      delay: s.delay.practice,
    }
  }
  if (path === '/record') {
    const final = NIGHT.games.filter((g) =>
      ['finalized', 'recycled'].includes(g.resolution.status),
    ).length
    return {
      body: RecordSchema.parse({ markets: NIGHT.games.length, final }),
      delay: s.delay.record,
    }
  }
  return null
}

/** Starts the upstream on 127.0.0.1:`port`; `stop()` closes it. */
export async function startUpstream({ port, now = E2E_NOW }) {
  const at = clock(now)
  let scenario = 's2'
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'POST' && url.pathname === '/__scenario') {
      let body = ''
      for await (const chunk of req) body += chunk
      scenario = JSON.parse(body).name
      res.writeHead(204).end()
      return
    }
    if (url.pathname === '/__now') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ now: at() }))
      return
    }
    const path = url.pathname.replace(/^\/api\/v1/, '')
    let got = null
    try {
      got = req.method === 'GET' ? answer(path, url.searchParams, scenario, at()) : null
    } catch (err) {
      // A fixture that fails its schema answers 500 and says why; the server keeps running.
      res.writeHead(500, { 'content-type': 'text/plain' }).end(String(err))
      return
    }
    if (!got) {
      res.writeHead(404, { 'content-type': 'application/problem+json' })
      res.end(JSON.stringify({ title: 'NOT_FOUND', status: 404, code: 'NOT_FOUND', message: path }))
      return
    }
    if (got.delay) await new Promise((r) => setTimeout(r, got.delay))
    const status = got.status ?? 200
    res.writeHead(status, {
      'content-type': status === 200 ? 'application/json' : 'application/problem+json',
    })
    res.end(JSON.stringify(got.body))
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${port}`, stop: () => new Promise((r) => server.close(r)) }
}
