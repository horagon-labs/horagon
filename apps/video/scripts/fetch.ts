// Snapshots the real API answers a render reads, so every frame is deterministic:
//   pnpm --filter @horagon/video run fetch -- 2026-11-27 2026-11-28
//   pnpm --filter @horagon/video run fetch -- --tx-only 2026-11-27   (adds the transaction reads
//   to the chain files already saved, and changes nothing else)
// For each ET date: /nights/{date}, /games?date={date}, and per NBA game /games/{id},
// /games/{id}/history and /evidence/{id}/winner. Each file keeps the URL, the fetch time and the
// HTTP status beside the body. For every proposed result it also runs the web's own /verify
// checks (apps/web/lib/verify.ts) against a public devnet RPC and records every account and byte
// read, so `derive` can replay the same checks offline. /record is saved once per run.
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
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

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One JSON-RPC call, retried with a growing pause while the public RPC rate-limits (429). */
async function rpcRetry(method: string, params: unknown[]): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null
    if (res.ok && body && !body.error) return body
    if (attempt >= 8)
      throw new Error(`${method}: HTTP ${res.status} ${JSON.stringify(body?.error)}`)
    await pause(1500 * attempt)
  }
}

/**
 * Each signature's transaction, read from the same RPC: its slot, its block time, its error and
 * every account key it carried (static keys and loaded addresses), so `derive` can show that the
 * proposal and the finalize really touched this GameMarket, not only that they exist.
 */
async function transactions(sigs: string[]) {
  const value = []
  for (const sig of sigs) {
    const body = (await rpcRetry('getTransaction', [
      sig,
      { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
    ])) as {
      result?: {
        slot: number
        blockTime: number | null
        meta: { err: unknown; loadedAddresses?: { writable: string[]; readonly: string[] } } | null
        transaction: { message: { accountKeys: string[] } }
      } | null
    }
    const r = body.result
    value.push(
      r
        ? {
            sig,
            slot: r.slot,
            blockTime: r.blockTime,
            err: r.meta?.err ?? null,
            accountKeys: [
              ...r.transaction.message.accountKeys,
              ...(r.meta?.loadedAddresses?.writable ?? []),
              ...(r.meta?.loadedAddresses?.readonly ?? []),
            ],
          }
        : { sig, slot: null, blockTime: null, err: null, accountKeys: null },
    )
  }
  return { rpc: RPC_URL, checkedAt: new Date().toISOString(), value }
}

/** Adds the transaction reads to the chain files of a date already snapshotted. */
async function addTransactions(date: string): Promise<void> {
  const dir = join(root, date, 'chain')
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.json')).sort()) {
    const chain = JSON.parse(await readFile(join(dir, f), 'utf8')) as {
      input: { gameMarket: string }
      signatures: { sigs: string[] }
    }
    const tx = await transactions(chain.signatures.sigs)
    await save(`${date}/chain/${f}`, { ...chain, transactions: tx })
    await pause(400)
    const touched = tx.value.map((t) => t.accountKeys?.includes(chain.input.gameMarket) ?? false)
    console.log(`${date} ${f}: GameMarket in each transaction: ${touched.join(', ')}`)
  }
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
      transactions: await transactions(sigs),
    })
    console.log(`${date} ${item.id} ${item.status}: ${verify.result.verdict.text}`)
  }
}

const argv = process.argv.slice(2).filter((a) => a !== '--')
const txOnly = argv.includes('--tx-only')
const dates = argv.filter((a) => a !== '--tx-only')
if (dates.length === 0) throw new Error('usage: fetch -- [--tx-only] <ET date YYYY-MM-DD> [...]')
if (txOnly) {
  for (const date of dates) await addTransactions(date)
} else {
  for (const date of dates) await snapshotDate(date)
  await save('record.json', await getJson('/record'))
}
