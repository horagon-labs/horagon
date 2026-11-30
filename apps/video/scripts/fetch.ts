// Snapshots the real API answers a render reads, so every frame is deterministic:
//   pnpm --filter @horagon/video fetch -- 2026-11-27 2026-11-28
// For each ET date: /nights/{date}, /games?date={date}, and per NBA game /games/{id},
// /games/{id}/history and /evidence/{id}/winner. Each file keeps the URL, the fetch time and the
// HTTP status beside the body. For every proposed result it also runs the web's own /verify
// checks (apps/web/lib/verify.ts) against a public devnet RPC and records every account and byte
// read, so `derive` can replay the same checks offline. /record is saved once per run.
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type RawAccount, rpcAccount, verifyMarket } from '../../web/lib/verify'
import { API_BASE, DATA_DIR_NAME, RPC_URL } from '../src/data/sources'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', DATA_DIR_NAME)
const HEADERS = { 'user-agent': 'horagon-video-snapshot', accept: 'application/json' }

interface Saved<T> {
  url: string
  fetchedAt: string
  status: number
  body: T
}

async function getJson<T>(path: string): Promise<Saved<T>> {
  const url = `${API_BASE}${path}`
  const res = await fetch(url, { headers: HEADERS })
  const fetchedAt = new Date().toISOString()
  const body = (await res.json()) as T
  return { url, fetchedAt, status: res.status, body }
}

async function save(file: string, value: unknown): Promise<void> {
  const path = join(root, file)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

interface GameListItem {
  id: string
  league: string
  status: string
}

interface GameBody {
  id: string
  status: string
  resolutions: Array<{
    kind: string
    market: string
    gameMarket: string
    evidenceHash: string | null
    evidenceUrl: string | null
    proposeSig: string | null
    finalizeSig: string | null
  }>
}

/** Runs the web's /verify checks live and records each read, for an offline replay. */
async function recordVerify(input: { market: string; gameMarket: string; evidenceUrl: string }) {
  const accounts: Record<string, { owner: string; data: string } | null> = {}
  const bytes: Record<string, { fetchedAt: string; status: number; data: string }> = {}
  const result = await verifyMarket(
    {
      account: async (address: string): Promise<RawAccount | null> => {
        const raw = await rpcAccount(fetch, RPC_URL, address)
        accounts[address] = raw ? { owner: raw.owner, data: b64(raw.data) } : null
        return raw
      },
      fetchBytes: async (url: string) => {
        const res = await fetch(url, { headers: { 'user-agent': HEADERS['user-agent'] } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = new Uint8Array(await res.arrayBuffer())
        bytes[url] = { fetchedAt: new Date().toISOString(), status: res.status, data: b64(data) }
        return data
      },
    },
    input,
  )
  return { rpc: RPC_URL, checkedAt: new Date().toISOString(), input, accounts, bytes, result }
}

/** The signature statuses of the proposal and finalize transactions, read from the same RPC. */
async function signatureStatuses(sigs: string[]) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getSignatureStatuses',
      params: [sigs, { searchTransactionHistory: true }],
    }),
  })
  const body = (await res.json()) as { result?: { value: unknown[] } }
  return { rpc: RPC_URL, checkedAt: new Date().toISOString(), sigs, value: body.result?.value }
}

async function snapshotDate(date: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`not an ET date: ${date}`)
  const night = await getJson(`/nights/${date}`)
  await save(`${date}/night.json`, night)
  const list = await getJson<{ games: GameListItem[] }>(`/games?date=${date}`)
  await save(`${date}/games.json`, list)
  const nba = list.body.games.filter((g) => g.league === 'NBA')
  for (const item of nba) {
    const game = await getJson<GameBody>(`/games/${item.id}`)
    await save(`${date}/game/${item.id}.json`, game)
    const history = await getJson(`/games/${item.id}/history`)
    await save(`${date}/history/${item.id}.json`, history)
    const res = game.body.resolutions.find((r) => r.kind === 'winner')
    if (!res?.evidenceHash) {
      console.log(`${date} ${item.id} ${item.status}: no result on chain yet`)
      continue
    }
    const url = `${API_BASE}/evidence/${item.id}/winner`
    const evRes = await fetch(url, { headers: HEADERS })
    const raw = new Uint8Array(await evRes.arrayBuffer())
    await save(`${date}/evidence/${item.id}.json`, {
      url,
      fetchedAt: new Date().toISOString(),
      status: evRes.status,
      sha256: createHash('sha256').update(raw).digest('hex'),
      raw: Buffer.from(raw).toString('utf8'),
    })
    const verify = await recordVerify({
      market: res.market,
      gameMarket: res.gameMarket,
      evidenceUrl: res.evidenceUrl ?? url,
    })
    const sigs = [res.proposeSig, res.finalizeSig].filter((s): s is string => s !== null)
    await save(`${date}/chain/${item.id}.json`, {
      ...verify,
      signatures: await signatureStatuses(sigs),
    })
    console.log(`${date} ${item.id} ${item.status}: ${verify.result.verdict.text}`)
  }
}

const dates = process.argv.slice(2).filter((a) => a !== '--')
if (dates.length === 0) throw new Error('usage: fetch -- <ET date YYYY-MM-DD> [...]')
for (const date of dates) await snapshotDate(date)
await save('record.json', await getJson('/record'))
