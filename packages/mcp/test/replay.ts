// Replays a recorded fixture (scripts/record-fixtures.ts): every API, evidence and JSON-RPC
// request a tool makes is answered with the real response recorded for it. A request that was
// not recorded fails loudly, so a test also proves which calls a tool makes.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createDeps, type Deps } from '../src/deps'
import { createServer } from '../src/server'

export interface Exchange {
  fetchedAt: string
  method: string
  url: string
  rpc?: Array<[string, unknown]>
  status: number
  headers: Record<string, string>
  body: string
}

export interface Fixture {
  name: string
  recordedAt: string
  apiUrl: string
  rpcUrl: string
  now: number
  exchanges: Exchange[]
}

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')

export function loadFixture(name: string): Fixture {
  return JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as Fixture
}

const rpcKey = (method: string, params: unknown) => `${method} ${JSON.stringify(params ?? null)}`

export interface Replay {
  fetch: typeof fetch
  /** Every request made, as "GET <url>" or the JSON-RPC method name. */
  calls: string[]
}

export function replayFetch(...fixtures: Fixture[]): Replay {
  const exchanges = fixtures.flatMap((f) => f.exchanges)
  const calls: string[] = []
  const f: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    if (typeof init?.body === 'string') {
      const req = JSON.parse(init.body) as { id: unknown; method: string; params?: unknown }
      calls.push(req.method)
      const key = rpcKey(req.method, req.params)
      // A recording may hold a 429 before the answer that came after the wait: replay the answer.
      const hit = exchanges.find(
        (e) =>
          e.url === url &&
          e.status < 400 &&
          e.rpc?.length === 1 &&
          rpcKey(...(e.rpc[0] as [string, unknown])) === key,
      )
      if (!hit) throw new Error(`no recorded JSON-RPC answer for ${req.method}`)
      const body = JSON.parse(hit.body) as Record<string, unknown>
      return new Response(JSON.stringify({ ...body, id: req.id }), {
        status: hit.status,
        headers: hit.headers,
      })
    }
    calls.push(`${method} ${url}`)
    const hit = exchanges.find((e) => e.url === url && e.method === method && !e.rpc)
    if (!hit) throw new Error(`no recorded answer for ${method} ${url}`)
    return new Response(hit.body, { status: hit.status, headers: hit.headers })
  }
  return { fetch: f, calls }
}

/** Deps that read only the recorded exchanges, at the fixture's own clock. */
export function replayDeps(
  fixture: Fixture,
  opts: { extra?: Fixture[]; allowSend?: boolean } = {},
) {
  const replay = replayFetch(fixture, ...(opts.extra ?? []))
  const deps: Deps = {
    ...createDeps(
      {
        apiUrl: fixture.apiUrl,
        rpcUrl: fixture.rpcUrl,
        allowSend: opts.allowSend ?? false,
        keypairPath: undefined,
      },
      { fetch: replay.fetch, now: () => fixture.now },
    ),
    chainPace: { paceMs: 0, waitsMs: [] },
  }
  return { deps, replay }
}

/** A real MCP client connected to the server in memory. */
export async function connect(deps: Deps): Promise<Client> {
  const server = createServer(deps)
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'horagon-test', version: '0.0.0' })
  await client.connect(clientSide)
  return client
}

export interface ToolAnswer {
  isError: boolean
  summary: string
  json: Record<string, unknown>
  structured: Record<string, unknown> | undefined
}

export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolAnswer> {
  const r = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean
    content: Array<{ type: string; text: string }>
    structuredContent?: Record<string, unknown>
  }
  return {
    isError: r.isError === true,
    summary: r.content[0]?.text ?? '',
    json: r.content[1] ? (JSON.parse(r.content[1].text) as Record<string, unknown>) : {},
    structured: r.structuredContent,
  }
}
