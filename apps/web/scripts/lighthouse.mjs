// Lighthouse mobile on the key routes (first screen v2 §11.1, skill §7): 3 runs per route, the
// median by Performance, BenchmarkIndex logged, a missing metric fails, and FORBIDDEN_REQUESTS
// checked by a marker inside each requested script. Run it alone on an idle machine: a loaded one
// returns NO_NAVSTART or an inflated TBT, logged as "load-flaky" with its numbers, never passed.
//
//   node scripts/lighthouse.mjs                     the local production build (`next start`)
//   node scripts/lighthouse.mjs --game <id>         the Practice game to measure
//   node scripts/lighthouse.mjs --routes /,/limits  some routes only
//   node scripts/lighthouse.mjs --base <url>        a deployed host (pages are only read)
//
// Lighthouse runs as its pinned CLI through `npx --yes lighthouse@<LIGHTHOUSE_VERSION>`, not as a
// dependency: its tree (@sentry/node, @opentelemetry/api) would re-resolve the peers of next,
// vitest and drizzle-orm in the lockfile. (`pnpm dlx` 10.10 fails to find the package it just
// installed on Windows.) Chrome is Playwright's chromium (the pinned playwright devDependency).
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { fileReader, MARKERS, markerSelfCheck, staticJsFiles } from './lib/budget.mjs'
import {
  FORBIDDEN_REQUESTS,
  forbiddenHits,
  gateFailures,
  LIGHTHOUSE_VERSION,
  medianRun,
  missingMetrics,
  runNumbers,
  scriptRequests,
} from './lib/lighthouse-score.mjs'
import { startServer, WEB_DIR } from './lib/serve.mjs'

const args = process.argv.slice(2)
const value = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const runs = Number(value('--runs') ?? 3)
const game = value('--game') ?? 'nba-e2e0002'
const outDir = resolve(value('--out') ?? join(WEB_DIR, 'test', 'e2e', '.out', 'lighthouse'))

/** The four routes of §11.1, each with its FORBIDDEN_REQUESTS rule. */
const ALL_ROUTES = [
  { path: '/', rule: '/' },
  { path: `/game/${game}`, rule: 'game' },
  { path: '/verify/HU3TJDAVzBngceniuowhSfyPQbDytYbpuFeKMubuF3e5', rule: 'verify' },
  { path: '/limits', rule: 'limits' },
]
const only = value('--routes')?.split(',')
/** `--routes /,/game`: `/` names the home page only; any other entry is a path prefix. */
const picked = (path) => only?.some((o) => (o === '/' ? path === '/' : path.startsWith(o))) ?? true
const routes = ALL_ROUTES.filter((r) => picked(r.path))

// The self-check first: every marker is in this build, or an absence proves nothing.
const nextDir = join(WEB_DIR, '.next')
const read = fileReader(nextDir)
const self = markerSelfCheck(staticJsFiles(nextDir), read)
for (const c of self)
  console.log(`self-check ${c.ok ? 'ok  ' : 'FAIL'} ${c.marker} ${JSON.stringify(c.string)}`)
if (!self.every((c) => c.ok)) {
  console.log('Result: FAIL (marker self-check)')
  process.exit(1)
}

const base = value('--base')
const server = base ? null : await startServer()
const origin = (base ?? server?.url ?? '').replace(/\/$/, '')

/** One Lighthouse run of `url`, its report as an object. */
function lighthouse(url, file) {
  const quote = (s) => `"${s.replaceAll('"', '\\"')}"`
  const cmd = [
    'npx',
    '--yes',
    `lighthouse@${LIGHTHOUSE_VERSION}`,
    quote(url),
    '--output=json',
    `--output-path=${quote(file)}`,
    '--only-categories=performance,accessibility,best-practices,seo',
    `--chrome-path=${quote(chromium.executablePath())}`,
    quote('--chrome-flags=--headless=new --no-first-run'),
    '--quiet',
  ].join(' ')
  return new Promise((done, fail) => {
    const child = spawn(cmd, { shell: true, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('exit', (code) => {
      try {
        done(JSON.parse(readFileSync(file, 'utf8')))
      } catch {
        fail(new Error(`lighthouse exited with ${code} and no report`))
      }
    })
  })
}

mkdirSync(outDir, { recursive: true })
let failed = false
const summary = []
try {
  for (const r of routes) {
    const url = `${origin}${r.path}`
    const head = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (head.status === 404) {
      console.log(`${r.path}: absent (HTTP 404), not measured`)
      summary.push({ path: r.path, absent: true })
      continue
    }
    const lhrs = []
    for (let i = 0; i < runs; i++) {
      const slug = r.path === '/' ? 'home' : r.path.replace(/[^a-z0-9]+/gi, '_').replace(/^_/, '')
      lhrs.push(await lighthouse(url, join(outDir, `${slug}-${i + 1}.json`)))
    }
    const missing = lhrs.map(missingMetrics)
    const med = medianRun(lhrs)
    const n = runNumbers(med)
    const gates = gateFailures(med)
    const urls = [...new Set(lhrs.flatMap(scriptRequests))]
    const bodies = new Map()
    for (const u of urls) {
      const res = await fetch(u, { signal: AbortSignal.timeout(30_000) })
      bodies.set(u, await res.text())
    }
    const hits = forbiddenHits(urls, bodies, FORBIDDEN_REQUESTS[r.rule], MARKERS)
    const runMissing = missing.some((m) => m.length > 0)
    const ok = !runMissing && gates.length === 0 && hits.enforced.length === 0
    failed ||= !ok
    console.log(
      `${ok ? 'ok  ' : 'FAIL'} ${r.path}: Performance ${n.performance}, A11y ${n.accessibility}, BP ${n.bestPractices}, SEO ${n.seo}; LCP ${Math.round(n.lcpMs ?? -1)} ms, TBT ${Math.round(n.tbtMs ?? -1)} ms, CLS ${n.cls}; BenchmarkIndex ${n.benchmarkIndex}`,
    )
    console.log(
      `     each run's Performance: ${lhrs.map((l) => l?.categories?.performance?.score).join(', ')}; LCP element: ${n.lcpElement ?? 'unknown'}`,
    )
    if (runMissing)
      console.log(
        `     missing metric (load-flaky until rerun alone): ${missing.map((m) => m.join(', ') || 'none').join(' | ')}`,
      )
    if (gates.length) console.log(`     red: ${gates.join(', ')}`)
    for (const h of hits.enforced)
      console.log(`     forbidden request: ${h.marker} in ${h.urls.join(' ')}`)
    for (const h of hits.pending)
      console.log(`     pending: ${h.marker} still requested (${h.slice} bans it)`)
    summary.push({ path: r.path, ok, numbers: n, missing, gates, hits })
  }
} finally {
  await server?.stop()
}
writeFileSync(join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
console.log(failed ? 'Result: FAIL' : 'Result: every measured route green')
process.exitCode = failed ? 1 : 0
