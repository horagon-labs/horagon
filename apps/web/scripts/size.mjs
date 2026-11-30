// The JS size gate (first screen v2 §11, R6): `pnpm --filter @horagon/web size` after
// `next build`. Prints every route's first-load module scripts in real bytes (gzip -9, noModule
// excluded), the r7 tripwire for `/`, the whole site, the marker self-check, the first-load
// bans, then a per-chunk report and a per-module split. Exits 1 on any red gate. A gate is never
// raised to pass: a red one is printed with its number and the slice that turns it green.
//
//   node scripts/size.mjs                    the gates and the per-chunk report of `/`
//   node scripts/size.mjs --chunks           the per-chunk report of every route
//   node scripts/size.mjs --modules /game/[id]  the per-module split of one route
//   node scripts/size.mjs --html             also count the scripts in `next start` HTML
//   node scripts/size.mjs --json out.json    also write the numbers as JSON
//   node scripts/size.mjs --next <dir>       another build directory
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { EXPECTED_RED, FORBIDDEN, GATES, measure, splitChunk } from './lib/budget.mjs'
import { htmlScripts } from './lib/html-scripts.mjs'
import { startServer, WEB_DIR } from './lib/serve.mjs'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const value = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const nextDir = resolve(value('--next') ?? join(WEB_DIR, '.next'))
const B = (n) => `${n.toLocaleString('en-US')} B`
const pad = (s, n) => String(s).padEnd(n)
const lpad = (s, n) => String(s).padStart(n)
const mark = (ok) => (ok ? 'ok  ' : 'FAIL')

const report = measure(nextDir)
const lines = []
const out = (s = '') => lines.push(s)

out(`Build ${report.buildId}: first-load module scripts, gzip -9, noModule excluded (R6)`)
out()
out('Marker self-check (each marker must be in this build, or an absence proves nothing)')
for (const c of report.selfCheck) {
  out(
    `  ${mark(c.ok)} ${pad(c.marker, 19)} ${pad(JSON.stringify(c.string), 34)} ${c.where.join(' ') || 'not found'}`,
  )
}
out()
out(`Routes (gate: / ≤ ${B(GATES.home)}, every other route ≤ ${B(GATES.route)})`)
const width = Math.max(...report.routes.map((r) => r.route.length))
for (const r of report.routes) {
  if (r.unserved) {
    out(
      `  n/a  ${pad(r.route, width)} ${lpad(B(r.bytes), 11)}  ${lpad(r.files.length, 2)} files  not gated: ${r.unserved}`,
    )
    continue
  }
  const over = r.pass ? `${B(r.gate - r.bytes)} to spare` : `over by ${B(r.bytes - r.gate)}`
  const expected =
    !r.pass && EXPECTED_RED[r.route]
      ? ` (red as expected; ${EXPECTED_RED[r.route]} turns it green)`
      : ''
  out(
    `  ${mark(r.pass)} ${pad(r.route, width)} ${lpad(B(r.bytes), 11)}  ${lpad(r.files.length, 2)} files  ${over}${expected}`,
  )
}
out()
const poly = report.polyfills
  .map((p) => `${p.file.replace('static/chunks/', '')} ${B(p.gzip)}`)
  .join(', ')
const t = report.tripwire
out(`r7 tripwire on / (with the noModule polyfill: ${poly || 'none'})`)
out(
  `  ${mark(t.pass)} ${t.bytes === null ? 'no / route' : B(t.bytes)} ≤ ${B(t.limit)} (255 KiB)${t.bytes !== null ? `, ${t.pass ? `${B(t.limit - t.bytes)} to spare` : `over by ${B(t.bytes - t.limit)}`}` : ''}`,
)
out()
out(`Whole site (every .js under .next/static/chunks; gate ${B(GATES.site)})`)
out(`  ${mark(report.site.pass)} ${B(report.site.bytes)} over ${report.site.files} files`)
out()
out('First-load bans')
for (const ban of FORBIDDEN) {
  const where = ban.routes === '*' ? 'any route' : ban.routes.join(', ')
  const hits = report.forbidden.filter((f) => f.marker === ban.marker)
  if (hits.length === 0) out(`  ok   ${ban.marker} is in no first load of ${where}`)
  for (const f of hits) out(`  FAIL ${f.marker} is in the first load of ${f.route}`)
}
out()
out('Server only (in the server output of this build, in no browser chunk)')
for (const c of report.serverOnly) {
  const where = c.client.length
    ? `in ${c.client.join(' ')}`
    : c.server.length
      ? `server: ${c.server.join(' ')}`
      : 'not found in the server output: the check proves nothing'
  out(
    `  ${mark(c.ok)} ${pad(c.marker, 19)} ${pad(JSON.stringify(c.string).slice(0, 34), 34)} ${where}`,
  )
}
for (const p of report.pending) {
  out(
    `  ${p.present ? 'pending' : 'ok     '} ${p.marker} ${p.present ? 'is still' : 'is not'} in the first load of ${p.route} (${p.slice} bans it)`,
  )
}

const routeByName = (name) => report.routes.find((r) => r.route === name)
const chunkRoutes = flag('--chunks') ? report.routes : [routeByName('/')].filter(Boolean)
for (const r of chunkRoutes) {
  out()
  out(`Per chunk: ${r.route} (${B(r.bytes)})`)
  for (const f of [...r.files].sort((a, b) => b.gzip - a.gzip)) {
    const name = f.file.replace('static/chunks/', '')
    const markers = f.markers.length ? `  [${f.markers.join(', ')}]` : ''
    out(`  ${lpad(B(f.gzip), 10)}  ${pad(name, 28)} ${f.entries.join(', ')}${markers}`)
  }
}

const modulesOf = value('--modules')
if (modulesOf !== undefined) {
  const r = routeByName(modulesOf)
  if (!r) {
    out()
    out(`No route ${modulesOf}`)
  } else {
    out()
    out(`Per module: ${r.route} (raw bytes; gzip -9 of each module alone, so the sum runs higher)`)
    for (const f of [...r.files].sort((a, b) => b.gzip - a.gzip)) {
      const mods = splitChunk(report.read(f.file).text, report.clientModules)
      out(`  ${f.file.replace('static/chunks/', '')} ${B(f.gzip)}, ${mods.length} modules`)
      for (const m of mods.slice(0, 12)) {
        const markers = m.markers.length ? `  [${m.markers.join(', ')}]` : ''
        const hint = m.name.startsWith('#') && m.hint ? `  "${m.hint}"` : ''
        out(`    ${lpad(B(m.gzip), 10)} ${lpad(B(m.raw), 11)} raw  ${m.name}${hint}${markers}`)
      }
      if (mods.length > 12) out(`    … ${mods.length - 12} smaller modules`)
    }
  }
}

let htmlReport = null
if (flag('--html')) {
  const server = await startServer()
  try {
    htmlReport = await htmlScripts(server.url, report)
  } finally {
    await server.stop()
  }
  out()
  out('Served HTML (`next start`): module scripts with a src, noModule excluded')
  for (const h of htmlReport) {
    const diff = [
      ...h.extra.map((f) => `+${f.replace('static/chunks/', '')}`),
      ...h.missing.map((f) => `-${f.replace('static/chunks/', '')}`),
    ]
    out(
      `  ${pad(h.path, 28)} HTTP ${h.status}  ${lpad(B(h.bytes), 11)}  ${lpad(h.files.length, 2)} files; manifest count ${B(h.manifestBytes)}${diff.length ? `; HTML vs manifest: ${diff.join(' ')}` : ', same files'}`,
    )
  }
}

const jsonOut = value('--json')
if (jsonOut) {
  const { read: _r, clientModules: _c, ...plain } = report
  writeFileSync(resolve(jsonOut), `${JSON.stringify({ ...plain, html: htmlReport }, null, 2)}\n`)
}

const unservedServed = (htmlReport ?? []).filter(
  (h) => report.routes.find((r) => r.route === h.route)?.unserved && h.status !== 404,
)
for (const h of unservedServed) out(`  FAIL ${h.path} answered HTTP ${h.status}, not 404: gate it`)
const pass = report.pass && unservedServed.length === 0
const red = report.routes.filter((r) => !r.pass).map((r) => r.route)
const failures = [
  ...(report.selfCheck.every((c) => c.ok) ? [] : ['marker self-check']),
  ...red,
  ...(report.tripwire.pass ? [] : ['r7 tripwire']),
  ...(report.site.pass ? [] : ['site']),
  ...report.forbidden.map((f) => `${f.marker} on ${f.route}`),
  ...report.serverOnly.filter((c) => !c.ok).map((c) => `${c.marker} not server-only`),
  ...unservedServed.map((h) => `${h.path} served`),
]
out()
out(pass ? 'Result: every gate green' : `Result: FAIL (${failures.join(', ')})`)
console.log(lines.join('\n'))
process.exitCode = pass ? 0 : 1
