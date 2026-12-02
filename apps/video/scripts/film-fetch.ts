// Saves the reads the films need beyond the night snapshots, each with its URL and read time, to
// apps/video/data/films/ (committed, so a render is deterministic):
//   pnpm --filter @horagon/video run film:fetch [-- --live <game id>] [--tx <signature>,…]
// Everything here is read-only: GETs to the public API, and getTransaction or getAccountInfo
// calls to the public devnet RPC. No key, no transaction, no signing. The scripts the films
// quote as their source (scripts/count-fans.mjs, ops/check-upgrade-authority.mjs) run as
// themselves, and their stdout is saved with the run time.
import { spawnSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { API_BASE, RPC_URL } from '../src/data/sources'
import { flagOf, pkg, repo } from './media'

const args = process.argv.slice(2).filter((a) => a !== '--')
const out = join(pkg, 'data', 'films')
const HEADERS = { 'user-agent': 'horagon-video-snapshot', accept: 'application/json' }

async function save(file: string, value: unknown): Promise<void> {
  const path = join(out, file)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
  console.log(`saved ${file}`)
}

async function api(path: string) {
  const url = `${API_BASE}${path}`
  const res = await fetch(url, { headers: HEADERS })
  return { url, fetchedAt: new Date().toISOString(), status: res.status, body: await res.json() }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One JSON-RPC call to the public devnet RPC, retried with a growing pause (it rate-limits). */
async function rpc(method: string, params: unknown[]) {
  for (let i = 0; ; i++) {
    const res = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    if (res.status === 429 && i < 6) {
      await pause(1500 * (i + 1))
      continue
    }
    const body = (await res.json()) as { result?: unknown; error?: unknown }
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`)
    return {
      url: RPC_URL,
      method,
      params,
      fetchedAt: new Date().toISOString(),
      result: body.result,
    }
  }
}

const tx = (sig: string) =>
  rpc('getTransaction', [
    sig,
    { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' },
  ])

function script(cmd: string[]): { ranAt: string; command: string; exit: number; stdout: string } {
  const ranAt = new Date().toISOString()
  const r = spawnSync(process.execPath, cmd, { cwd: repo, encoding: 'utf8' })
  return { ranAt, command: `node ${cmd.join(' ')}`, exit: r.status ?? -1, stdout: r.stdout }
}

// The games whose cap fields the films quote (ATL @ BOS, and the five of ET 11-28, saved before
// the API served cappedAt and capKind).
const CAP_GAMES = [
  'nba-401909330',
  'nba-401910046',
  'nba-401910047',
  'nba-401910048',
  'nba-401910049',
  'nba-401910050',
]
// The first fan call on a counted market (MIA @ NYK, ET 2026-11-27).
const FAN_TX =
  '33GtXxTFVS5f9xjCguAjxSUYFezLDyHvesh32VfedeLGLh8MKabquVygmSpxkG9zZHSMHpUzuDcKB4rAMF8U2JqB'

const only = flagOf(args, '--only')
const live = flagOf(args, '--live')
const extraTx = flagOf(args, '--tx')?.split(',') ?? []

if (!only || only === 'api') {
  for (const id of CAP_GAMES) await save(`api/${id}.json`, await api(`/games/${id}`))
}
if (!only || only === 'chain') {
  for (const sig of [FAN_TX, ...extraTx]) await save(`chain/${sig}.json`, await tx(sig))
}
// What was built during the hackathon, as production reads it now: the proof strip's counts, the
// agents board, the runtime flags (the Clutch Window's FLAG_CLUTCH), and each fleet wallet's SOL.
if (!only || only === 'proof') {
  await save('api/proof.json', await api('/proof'))
  const agents = await api('/agents')
  await save('api/agents.json', agents)
  await save('api/flags.json', await api('/flags'))
  const wallets = (agents.body as { fleetWallets?: string[] }).fleetWallets ?? []
  const balances = []
  for (const w of wallets) {
    const r = (await rpc('getBalance', [w])).result as { context: { slot: number }; value: number }
    balances.push({ wallet: w, lamports: r.value, slot: r.context.slot })
  }
  await save('chain/fleet-balances.json', { fetchedAt: new Date().toISOString(), balances })
}
if (live) {
  // A live game a clip was recorded on: its answer, its history and its halt transaction, for
  // the halt latency (devnet blockTime of the halt minus the first Final frame in /history).
  const game = await api(`/games/${live}`)
  await save(`api/${live}.json`, game)
  await save(`api/${live}-history.json`, await api(`/games/${live}/history`))
  const halt = (game.body as { resolutions?: Array<{ haltSig?: string | null }> }).resolutions?.[0]
    ?.haltSig
  if (halt) await save(`chain/${halt}.json`, await tx(halt))
}
// The code and docs the films quote, as they stand at a named commit (git show), with the
// commit time. A code shot draws these lines; it never types them.
const CODE: Array<[string, string]> = [
  ['b70f44f', 'README.md'],
  ['d09f50b', 'docs/metrics.md'],
  ['b70f44f', 'packages/agent-kit/README.md'],
  ['b70f44f', 'programs/horagon/src/lib.rs'],
  ['b70f44f', 'apps/keeper/src/planner.ts'],
  ['b70f44f', 'apps/web/lib/chrono/hold.ts'],
]
if (!only || only === 'code') {
  for (const [commit, path] of CODE) {
    const git = (a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' }).stdout
    const full = git(['rev-parse', commit]).trim()
    const committedAt = git(['show', '-s', '--format=%cI', commit]).trim()
    const text = git(['show', `${commit}:${path}`])
    await save(`code/${commit}-${path.replace(/[/.]/g, '_')}.json`, {
      commit,
      full,
      committedAt,
      path,
      lines: text.split('\n'),
    })
  }
}
if (!only || only === 'scripts') {
  await save('count-fans.json', script(['scripts/count-fans.mjs', '--json']))
  await save('upgrade-authority.json', script(['ops/check-upgrade-authority.mjs']))
}

// The counted markets of the three nights, in one file the films read: each one's end, its
// proposal, its cap and its LP, with the answer each value came from. The cap fields of ET 11-28
// come from the fresh reads above (the night snapshot predates them).
if (!only || only === 'games') {
  const { readFileSync, readdirSync, existsSync } = await import('node:fs')
  const games = []
  for (const date of ['2026-11-27', '2026-11-28', '2026-11-29']) {
    const dir = join(pkg, 'data', date, 'game')
    for (const f of readdirSync(dir).sort()) {
      const fresh = join(out, 'api', f)
      const file = existsSync(fresh) ? fresh : join(dir, f)
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      const b = saved.body
      const r = b.resolutions?.[0] ?? {}
      games.push({
        id: b.id,
        date,
        away: b.away,
        home: b.home,
        endTs: b.markets[0].endTs,
        proposedAt: r.proposedAt ?? null,
        cappedAt:
          b.activity.agent.cappedAt === undefined ? 'not served' : b.activity.agent.cappedAt,
        externalLp: r.externalLp ?? null,
        url: saved.url,
        fetchedAt: saved.fetchedAt,
      })
    }
  }
  await save('games.json', games)
}

// The real MCP sessions the films draw, as saved by the capture run (<media>/mcp): the stdout
// byte for byte, split into lines, beside the run record.
if (!only || only === 'mcp') {
  const { readFileSync, copyFileSync, existsSync } = await import('node:fs')
  const { mediaDir } = await import('./media')
  for (const id of ['P5-04', 'T1-04', 'T7-02', 'T7-03']) {
    const txt = join(mediaDir(), 'mcp', `${id}.txt`)
    if (!existsSync(txt)) continue
    await save(`mcp/${id}-stdout.json`, { lines: readFileSync(txt, 'utf8').split('\n') })
    copyFileSync(join(mediaDir(), 'mcp', `${id}.json`), join(out, 'mcp', `${id}.json`))
  }
}
