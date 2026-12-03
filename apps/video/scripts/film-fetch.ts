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
// Every night's markets as the API serves them now: each one's seed and whether it has a halt
// transaction (the S3 seed and halt captions: /proof counts 41 halts for 53 creates, because the
// markets of ET 11-24 and 11-25 predate the halt).
if (!only || only === 'markets') {
  const proofNow = await api('/proof')
  const { first, last } = (proofNow.body as { nights: { first: string; last: string } }).nights
  const nights = []
  for (let d = new Date(`${first}T12:00:00Z`); d <= new Date(`${last}T12:00:00Z`); ) {
    const date = d.toISOString().slice(0, 10)
    const list = await api(`/games?date=${date}`)
    const games = (list.body as { games: Array<{ id: string }> }).games
    const markets = []
    for (const g of games) {
      const one = await api(`/games/${g.id}`)
      const body = one.body as {
        markets: Array<{ seedUsdc: string }>
        resolutions?: Array<{ haltSig?: string | null }>
      }
      if (!body.markets?.length) continue
      markets.push({
        id: g.id,
        seedUsdc: body.markets[0]?.seedUsdc ?? null,
        haltSig: body.resolutions?.find((r) => r.haltSig)?.haltSig ?? null,
      })
    }
    if (markets.length > 0) nights.push({ date, url: list.url, markets })
    d = new Date(d.getTime() + 86_400_000)
  }
  await save('api/markets-by-night.json', {
    fetchedAt: new Date().toISOString(),
    proof: { url: proofNow.url, txs: (proofNow.body as { txs: unknown }).txs },
    nights,
  })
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
// The technical film's code shots: every file at the code commit (main, the deployed version),
// the wallets file as the fleet listing committed it, and the fan count's role list as the
// pre-registration commit froze it.
const TECH_CODE: Array<[string, string]> = [
  ...[
    'README.md',
    'programs/horagon/src/lib.rs',
    'packages/sdk/src/math/rescale.ts',
    'packages/sdk/src/math/quote.ts',
    'packages/sdk/test/math/quote-s1.test.ts',
    'apps/keeper/src/tick.ts',
    'apps/keeper/src/planner.ts',
    'apps/web/lib/verify.ts',
    'skills/horagon/SKILL.md',
    'packages/mcp/README.md',
    'packages/mcp/src/tools/trade.ts',
    'packages/api/src/sponsor/validate.ts',
    'apps/web/lib/chrono/call-words.ts',
    'apps/keeper/src/agent/decide.ts',
    'apps/keeper/src/agent/pace.ts',
    'packages/agent-kit/README.md',
    '.github/workflows/program.yml',
    'docs/metrics-wallets.json',
    'docs/clutch-window.md',
    'packages/sdk/src/clutch.ts',
    'apps/keeper/src/clutch/detector.ts',
    'apps/keeper/src/clutch/halt-bundle.ts',
    'apps/keeper/src/clutch/service.ts',
    'apps/keeper/src/main.ts',
    'apps/keeper/src/agent/config.ts',
    'packages/sdk/src/pm-amm/constants.ts',
    'scripts/count-fans.mjs',
  ].map((p): [string, string] => ['afc48a6', p]),
  ['829d22d', 'docs/metrics-wallets.json'],
  ['d09f50b', 'scripts/count-fans.mjs'],
]
const codeList = only === 'techcode' ? TECH_CODE : CODE
if (!only || only === 'code' || only === 'techcode') {
  for (const [commit, path] of codeList) {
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

// The technical film's reads (technical-script-v3.md revision 3.2), kept apart from the pitch's so
// a re-read never moves a rendered pitch: production's proof, agents, flags and version now; the
// fleet wallets' SOL; the OKC @ MIL halt and recycle; every counted market's recycle (the seeds'
// return, T4-05); and the evidence of OKC @ MIL with the sha256 of its bytes.
if (only === 'tech') {
  const { readFileSync, readdirSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  await save('tech/health.json', await api('/health'))
  await save('tech/proof.json', await api('/proof'))
  const agents = await api('/agents')
  await save('tech/agents.json', agents)
  await save('tech/flags.json', await api('/flags'))
  const wallets = (agents.body as { fleetWallets?: string[] }).fleetWallets ?? []
  const balances = []
  for (const w of wallets) {
    const r = (await rpc('getBalance', [w])).result as { context: { slot: number }; value: number }
    balances.push({ wallet: w, lamports: r.value, slot: r.context.slot })
  }
  await save('tech/fleet-balances.json', { fetchedAt: new Date().toISOString(), balances })
  const evidenceUrl = `${API_BASE}/evidence/nba-401910049/winner`
  const res = await fetch(evidenceUrl, { headers: HEADERS })
  const bytes = Buffer.from(await res.arrayBuffer())
  await save('tech/evidence-nba-401910049.json', {
    url: evidenceUrl,
    fetchedAt: new Date().toISOString(),
    status: res.status,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    text: bytes.toString('utf8'),
  })
  const sigs: string[] = []
  for (const date of ['2026-11-27', '2026-11-28', '2026-11-29']) {
    const dir = join(pkg, 'data', date, 'game')
    for (const f of readdirSync(dir).sort()) {
      const b = JSON.parse(readFileSync(join(dir, f), 'utf8')).body
      const r = b.resolutions?.[0] ?? {}
      if (b.id === 'nba-401910049' && r.haltSig) sigs.push(r.haltSig)
      if (r.recycleSig) sigs.push(r.recycleSig)
    }
  }
  for (const sig of sigs) await save(`chain/${sig}.json`, await tx(sig))
}

// The seeds' return (T4-05), derived from the saved recycle reads above: per counted market, the
// Authority's mUSDC delta in its recycle transaction. test/technical.test.ts recomputes it from
// the raw reads.
if (only === 'tech' || only === 'seeds') {
  const { readFileSync, readdirSync } = await import('node:fs')
  const { seedReturns } = await import('../src/films/technical/seed-math')
  const markets = []
  for (const date of ['2026-11-27', '2026-11-28', '2026-11-29']) {
    const dir = join(pkg, 'data', date, 'game')
    for (const f of readdirSync(dir).sort())
      markets.push(JSON.parse(readFileSync(join(dir, f), 'utf8')).body)
  }
  const txOf = (sig: string) => JSON.parse(readFileSync(join(out, 'chain', `${sig}.json`), 'utf8'))
  await save('tech/seed-returns.json', seedReturns(markets, txOf))
}

// The first counted night's markets as the API serves them now (with the cap fields the night
// snapshot predates): the technical film's "capped in 7 of 11".
if (only === 'capnight') {
  const { readdirSync } = await import('node:fs')
  for (const f of readdirSync(join(pkg, 'data', '2026-11-27', 'game')).sort()) {
    await save(`tech/games/${f}`, await api(`/games/${f.replace(/\.json$/, '')}`))
  }
}

// The CI runs the technical film quotes, read with the GitHub CLI (read-only): the program
// suite (program.yml) and the main gate (ci.yml) at the code commit.
if (only === 'ci') {
  const commit = flagOf(args, '--commit') ?? 'afc48a6'
  const gh = (a: string[]) => {
    const r = spawnSync('gh', a, { cwd: repo, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`gh ${a.join(' ')} failed: ${r.stderr.slice(0, 300)}`)
    return JSON.parse(r.stdout)
  }
  const full = spawnSync('git', ['rev-parse', commit], {
    cwd: repo,
    encoding: 'utf8',
  }).stdout.trim()
  for (const wf of ['program.yml', 'ci.yml']) {
    const runs = gh([
      'run',
      'list',
      '--workflow',
      wf,
      '--branch',
      'main',
      '--limit',
      '20',
      '--json',
      'databaseId,headSha,conclusion,status,createdAt,updatedAt,event',
    ]) as Array<{ databaseId: number; headSha: string }>
    const run = runs.find((r) => r.headSha === full)
    if (!run) throw new Error(`${wf}: no run on main at ${commit}`)
    const jobs = gh([
      'run',
      'view',
      String(run.databaseId),
      '--json',
      'jobs,conclusion,url,createdAt,updatedAt,headSha',
    ])
    await save(`tech/ci-${wf.replace('.yml', '')}-${commit}.json`, {
      fetchedAt: new Date().toISOString(),
      workflow: wf,
      commit,
      run: jobs,
    })
  }
}

// The pitch's S6 as of 2026-12-03 (draft 6): the Clutch Window's first real events (ORL @ DAL and
// MIN @ LAC, ET 12-02, each game's `clutch` block), every game of that night with its clutch
// state, production's proof, agents and flags now, the fleet wallets' SOL, and the README at the
// docs commit that states when the flag and the fleet went live. Kept apart from the earlier
// reads, so S1 to S5 keep the numbers they were cut to.
if (only === 'clutch') {
  const tag = flagOf(args, '--tag') ?? '1203'
  const night = flagOf(args, '--night') ?? '2026-12-02'
  const docs = flagOf(args, '--docs') ?? '795d552'
  for (const id of ['nba-401910079', 'nba-401910084'])
    await save(`api/${id}.json`, await api(`/games/${id}`))
  const list = await api(`/games?date=${night}`)
  const games = []
  for (const g of (list.body as { games: Array<{ id: string }> }).games) {
    const one = await api(`/games/${g.id}`)
    const b = one.body as {
      id: string
      away: string
      home: string
      status: string
      clutch?: { state: string; skipReason: string | null } | null
    }
    games.push({
      id: b.id,
      away: b.away,
      home: b.home,
      status: b.status,
      clutch: b.clutch ? { state: b.clutch.state, skipReason: b.clutch.skipReason } : null,
      url: one.url,
      fetchedAt: one.fetchedAt,
    })
  }
  await save(`api/night-${night}-clutch.json`, {
    url: list.url,
    fetchedAt: list.fetchedAt,
    status: list.status,
    games,
  })
  await save(`api/proof-${tag}.json`, await api('/proof'))
  const agents = await api('/agents')
  await save(`api/agents-${tag}.json`, agents)
  await save(`api/flags-${tag}.json`, await api('/flags'))
  const wallets = (agents.body as { fleetWallets?: string[] }).fleetWallets ?? []
  const balances = []
  for (const w of wallets) {
    const r = (await rpc('getBalance', [w])).result as { context: { slot: number }; value: number }
    balances.push({ wallet: w, lamports: r.value, slot: r.context.slot })
  }
  await save(`chain/fleet-balances-${tag}.json`, { fetchedAt: new Date().toISOString(), balances })
  const git = (a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' }).stdout
  await save(`code/${docs}-README_md.json`, {
    commit: docs,
    full: git(['rev-parse', docs]).trim(),
    committedAt: git(['show', '-s', '--format=%cI', docs]).trim(),
    path: 'README.md',
    lines: git(['show', `${docs}:README.md`]).split('\n'),
  })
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
