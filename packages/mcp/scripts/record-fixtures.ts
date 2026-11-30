// Records the real exchanges behind each tool call, so the tests replay real API responses and
// real RPC answers: every HTTP request the tool made (API, evidence, JSON-RPC) and its answer,
// with the time it was fetched. Reads only; nothing is signed or sent.
//
//   pnpm --filter @horagon/mcp record            (HORAGON_API_URL / HORAGON_RPC_URL as usual)
//
// Writes test/fixtures/<name>.json.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeConfig, deriveConfig, REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { loadConfig } from '../src/config'
import { createDeps } from '../src/deps'
import { getMarket } from '../src/tools/get-market'
import { listGames } from '../src/tools/list-games'
import { getNight } from '../src/tools/night'
import { prepareCall } from '../src/tools/trade'
import { verifyResolution } from '../src/tools/verify'
import { whyDidPriceMove } from '../src/tools/why-moved'

export interface Exchange {
  fetchedAt: string
  method: string
  url: string
  /** JSON-RPC calls: [method, params] of each call in the body. */
  rpc?: Array<[string, unknown]>
  status: number
  headers: Record<string, string>
  body: string
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures')
mkdirSync(out, { recursive: true })
const config = loadConfig()

async function record(
  name: string,
  run: (deps: ReturnType<typeof createDeps>) => Promise<unknown>,
) {
  const exchanges: Exchange[] = []
  const recorder: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    let rpc: Exchange['rpc']
    if (typeof init?.body === 'string') {
      const parsed = JSON.parse(init.body) as
        | { method: string; params?: unknown }
        | Array<{ method: string; params?: unknown }>
      rpc = (Array.isArray(parsed) ? parsed : [parsed]).map((c) => [c.method, c.params ?? null])
    }
    const res = await fetch(input, init)
    const body = await res.text()
    const headers: Record<string, string> = {}
    for (const h of ['content-type', 'x-evidence-sha256']) {
      const v = res.headers.get(h)
      if (v !== null) headers[h] = v
    }
    exchanges.push({
      fetchedAt: new Date().toISOString(),
      method,
      url,
      ...(rpc ? { rpc } : {}),
      status: res.status,
      headers,
      body,
    })
    return new Response(body, { status: res.status, headers })
  }
  const now = Math.floor(Date.now() / 1000)
  const deps = createDeps(config, { fetch: recorder, now: () => now })
  const started = new Date().toISOString()
  const result = await run(deps)
  writeFileSync(
    join(out, `${name}.json`),
    JSON.stringify({
      name,
      recordedAt: started,
      apiUrl: config.apiUrl,
      rpcUrl: config.rpcUrl,
      now,
      exchanges,
    }),
  )
  const text = (result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? ''
  process.stdout.write(`${name}: ${exchanges.length} exchanges\n${text}\n\n`)
}

const only = process.argv.slice(2)
const want = (n: string) => only.length === 0 || only.includes(n)
const ORL_WAS = 'nba-401910046'

if (want('list-games')) await record('list-games', (d) => listGames(d, { date: '2026-11-28' }))
if (want('get-market')) await record('get-market', (d) => getMarket(d, { gameId: ORL_WAS }))
if (want('verify')) await record('verify', (d) => verifyResolution(d, { gameId: ORL_WAS }))
if (want('why-moved')) await record('why-moved', (d) => whyDidPriceMove(d, { gameId: ORL_WAS }))
if (want('night')) await record('night', (d) => getNight(d, { date: '2026-11-28' }))
if (want('prepare-closed'))
  await record('prepare-closed', (d) =>
    prepareCall(d, {
      gameId: ORL_WAS,
      side: 'away',
      amountUsdc: '5',
      wallet: REFERENCE_AGENT_WALLET,
    }),
  )
// An open market, simulated as the reference agent's public key (funded on devnet): a pubkey
// only, so nothing can be signed, and simulateTransaction never lands.
const open = process.env.RECORD_OPEN_GAME
if (open && want('prepare-open'))
  await record('prepare-open', (d) =>
    prepareCall(d, { gameId: open, side: 'home', amountUsdc: '5', wallet: REFERENCE_AGENT_WALLET }),
  )
// A market with no result on chain yet (halted or open): verify_resolution must say so, not fail.
const pending = process.env.RECORD_PENDING_GAME
if (pending && want('verify-pending'))
  await record('verify-pending', (d) => verifyResolution(d, { gameId: pending }))
// The Config account alone: its dispute window gives a proposed result's challenge end.
if (want('config'))
  await record('config', async (d) => {
    const info = await d.rpc.getAccountInfo(deriveConfig(), 'confirmed')
    const window = info ? decodeConfig(info).disputeWindowSecs : null
    return {
      content: [{ text: `Config ${deriveConfig().toBase58()}: dispute window ${window} s` }],
    }
  })
