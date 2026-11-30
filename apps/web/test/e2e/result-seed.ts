// The result read's seeded answers (first screen v2 §6, S11a), shared by the read's e2e and the
// print e2e (S11b). Every answer is a real capture of the ATL @ BOS winner market of ET 11-27
// (HU3TJDAV…): our API's market, game and night, the GameMarket and Config accounts a devnet RPC
// returned, and the evidence bytes its URI serves. Nothing here reaches the network.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { PUBLIC_RPC } from '../../lib/format'

export const WEB = join(import.meta.dirname, '..', '..')
export const MARKET = 'HU3TJDAVzBngceniuowhSfyPQbDytYbpuFeKMubuF3e5'
export const PATH = `/verify/${MARKET}`
const fixture = (rel: string) => readFileSync(join(WEB, 'test', 'fixtures', 'api', rel), 'utf8')
export const GAME = JSON.parse(fixture('game-nba-401909330.json'))
export const MARKET_STATE = JSON.parse(fixture(`market-${MARKET}.json`))
export const NIGHT = readFileSync(
  join(WEB, '..', '..', 'tests', 'fixtures', 'nights', '2026-11-27.night.json'),
  'utf8',
)
export const EVIDENCE = fixture('evidence-nba-401909330-winner.json')
export const ACCOUNTS = JSON.parse(fixture('accounts-nba-401909330.json')) as Record<
  'gameMarket' | 'config',
  { address: string; owner: string; data: string }
>
export const ORDER = ['owner', 'address', 'market', 'hash', 'canonical', 'evidence', 'proposer']

/** How each state answers; anything left out answers as captured. */
export interface Seed {
  /** GET /markets/{market}: 404 for an address with no market, or never (the loading frame). */
  market?: 'missing' | 'hang'
  /** The game as served, changed (a status set back: test data only). */
  game?: (g: typeof GAME) => typeof GAME
  /** The RPC: as captured, never answering, or refused. */
  rpc?: 'ok' | 'hang' | 'down'
  /** The evidence's bytes; one changed byte is the seeded mismatch. */
  evidence?: string
  /** A play wallet holding this market. */
  wallet?: { address: string; positions: unknown[] }
  /** Holds the wallet's answer until this settles: the portfolio landing after the first paint. */
  walletAfter?: Promise<void>
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

export async function seed(page: Page, s: Seed = {}) {
  const asked: string[] = []
  await page.route(
    (url) =>
      url.pathname.startsWith('/api/v1/') ||
      url.href.startsWith(PUBLIC_RPC) ||
      url.pathname.endsWith('/evidence/nba-401909330/winner'),
    async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.pathname.endsWith('/evidence/nba-401909330/winner')) {
        asked.push(`evidence ${url.host}`)
        return route.fulfill({ contentType: 'application/json', body: s.evidence ?? EVIDENCE })
      }
      if (req.url().startsWith(PUBLIC_RPC)) {
        const body = JSON.parse(req.postData() ?? '{}')
        asked.push(`rpc ${body.method} ${body.params?.[0]}`)
        if (s.rpc === 'hang') return new Promise(() => {})
        if (s.rpc === 'down') return route.abort('connectionrefused')
        const acc = Object.values(ACCOUNTS).find((a) => a.address === body.params?.[0])
        return json(route, {
          jsonrpc: '2.0',
          id: body.id,
          result: {
            context: { slot: 1 },
            value: acc
              ? {
                  data: [acc.data, 'base64'],
                  owner: acc.owner,
                  lamports: 1,
                  executable: false,
                  rentEpoch: 0,
                  space: 0,
                }
              : null,
          },
        })
      }
      const path = url.pathname.replace(/^\/api\/v1/, '')
      asked.push(`api ${path}`)
      if (path === `/markets/${MARKET}`) {
        if (s.market === 'hang') return new Promise(() => {})
        if (s.market === 'missing') {
          return route.fulfill({
            status: 404,
            contentType: 'application/problem+json',
            body: JSON.stringify({
              type: '/docs/errors#NOT_FOUND',
              title: 'Not found',
              status: 404,
              code: 'NOT_FOUND',
              message: 'no market',
            }),
          })
        }
        return json(route, MARKET_STATE)
      }
      if (path === `/games/${GAME.id}`)
        return json(route, s.game ? s.game(structuredClone(GAME)) : GAME)
      if (path === '/nights/2026-11-27')
        return route.fulfill({ contentType: 'application/json', body: NIGHT })
      if (s.wallet && path === `/positions/${s.wallet.address}`) {
        if (s.walletAfter) await s.walletAfter
        return json(route, {
          wallet: s.wallet.address,
          usdcBalance: '1000',
          positions: s.wallet.positions,
        })
      }
      return json(route, { title: 'Not seeded', status: 503 }, 503)
    },
  )
  return asked
}
