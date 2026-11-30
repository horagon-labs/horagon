// The JS budget of a production build (first screen v2 §11.1, R6), read from `.next` alone: no
// server, no network. A route's first load is what its HTML loads as module scripts: the root
// main files plus every `entryJSFiles` chunk of the route's client-reference manifest, each file
// once, gzip -9. `polyfillFiles` is a `noModule` script, so it is left out of the gate and kept
// only in the r7 count, the tripwire (255 KiB with the polyfill) that holds until `/` is green.
// Gates are never raised to pass: a red gate is printed with its real number.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'

/** kB as the skill counts them (1 kB = 1,000 B). */
export const GATES = { home: 200_000, route: 240_000, site: 900_000 }

/** R6: the r7 stop, 255 KiB = 261,120 B, counted with the polyfill, on `/`. */
export const TRIPWIRE = { route: '/', bytes: 255 * 1024 }

/**
 * Code a route must not load before it is used, found by a string inside the minified file, never
 * by a chunk name (names change with content). `createChart` and `VersionedTransaction` are not
 * in the minified build, so they are not markers: an absence of them proves nothing (§11.4).
 */
export const MARKERS = [
  { name: 'zod', strings: ['ZodError'] },
  { name: 'motion', strings: ['MotionConfig'] },
  { name: 'lightweight-charts', strings: ['tv-lightweight-charts', 'Charting by TradingView'] },
  { name: 'web3.js', strings: ['Transaction too large', 'Signature verification failed'] },
  { name: 'CrownPanel', strings: ['Worst case (price moves'] },
]

/**
 * First-load bans that hold today: a hit fails the gate. web3.js loads with the first wallet
 * action on every route (R5c, test/first-load-graph.test.ts). zod leaves `/` with the lean client
 * (S3, lib/api-lean.ts) and `/game/[id]` with its lean reads (S5, lib/api-lean-game.ts): there
 * it loads with the signer, and /me and /verify still parse with it. The tape
 * (lightweight-charts) and the crown (CrownPanel) leave `/game/[id]`'s first load with S4 (§11.3,
 * §11.5): the tape loads on intent, the crown on Pusher intent or on idle.
 */
export const FORBIDDEN = [
  { marker: 'web3.js', routes: '*' },
  { marker: 'zod', routes: ['/', '/game/[id]'] },
  { marker: 'lightweight-charts', routes: ['/game/[id]'] },
  { marker: 'CrownPanel', routes: ['/game/[id]'] },
]

/**
 * Code that runs on the server only, never in any browser chunk (not just a first load): the
 * printed result's QR encoder (S11b, §6 "Print"), so the code is drawn as a server path. Each
 * marker must be found in the server's own output of this build, or its absence from the client
 * files would prove nothing.
 */
export const SERVER_ONLY = [
  {
    name: 'uqr',
    strings: ['String contains unencodable characters in alphanumeric mode'],
  },
]

/**
 * First-load bans a later slice turns on (§13): printed as "pending" while the marker is still
 * there, so the number is logged, and never counted as a pass. None is pending since S4.
 */
export const PENDING = []

/**
 * Page routes the production server never serves: measured and printed, not gated. `--html`
 * checks that each one answers 404, or the gate fails.
 */
export const UNSERVED = {
  '/dev/chrono': 'notFound() in production (app/dev/chrono/page.tsx)',
  '/dev/face': 'notFound() in production (app/dev/face/page.tsx)',
}

/**
 * Gates spec §11.1 expects red on today's build, with the slice that turns each green. `/` went
 * green with S3 (221,231 → 185,650 B) and `/game/[id]` with S4: every gate is enforced.
 */
export const EXPECTED_RED = {}

export const gzipBytes = (buf) => gzipSync(buf, { level: 9 }).length

/** `server/app/game/[id]/page_client-reference-manifest.js` → `/game/[id]`. */
export function routeOf(manifestRel) {
  // Either separator: a path from relative() uses the host's, and a recorded one may use the other.
  const path = manifestRel.split(sep).join('/').replaceAll('\\', '/')
  const m = /^server\/app\/(.*?)\/?page_client-reference-manifest\.js$/.exec(path)
  if (!m) return null
  const segs = (m[1] ?? '').split('/').filter(Boolean)
  return `/${segs.join('/')}`
}

/** Every page route of the build, with its manifest's path. Route handlers are not pages. */
export function pageManifests(nextDir) {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name === 'page_client-reference-manifest.js') {
        const route = routeOf(relative(nextDir, full))
        if (route) out.push({ route, file: full })
      }
    }
  }
  walk(join(nextDir, 'server', 'app'))
  return out.sort((a, b) => a.route.localeCompare(b.route))
}

/** The manifest object a `*_client-reference-manifest.js` file assigns, read without Next. */
export function readClientManifest(file) {
  const sandbox = { globalThis: {} }
  sandbox.globalThis = sandbox
  sandbox.self = sandbox
  runInNewContext(readFileSync(file, 'utf8'), sandbox, { timeout: 2_000 })
  const all = sandbox.__RSC_MANIFEST ?? {}
  const first = Object.values(all)[0]
  if (!first) throw new Error(`no client-reference manifest in ${file}`)
  return first
}

/**
 * The entry of each first-load file: `rootMain`, or the app entries that list it (`layout`,
 * `page`, `apple-icon--metadata`, …), from the manifest's `entryJSFiles` keys.
 */
export function routeFiles(buildManifest, clientManifest) {
  const files = new Map()
  const add = (f, entry) => {
    const e = files.get(f) ?? []
    if (!e.includes(entry)) e.push(entry)
    files.set(f, e)
  }
  for (const f of buildManifest.rootMainFiles ?? []) add(f, 'rootMain')
  for (const [key, list] of Object.entries(clientManifest.entryJSFiles ?? {})) {
    const entry = key.replace(/^\[project\]\/apps\/web\/app\//, '') || key
    for (const f of list) add(f, entry)
  }
  return files
}

/** Marker names found in `text`, by any of each marker's strings. */
export function markersIn(text, markers = MARKERS) {
  return markers.filter((m) => m.strings.some((s) => text.includes(s))).map((m) => m.name)
}

/**
 * Every `.js` chunk under `.next/static/chunks`, as `static/chunks/...` paths: the site's client
 * JS. The build-id folder's `_buildManifest.js` and its kin are left out: the App Router never
 * loads them.
 */
export function staticJsFiles(nextDir) {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name.endsWith('.js')) out.push(relative(nextDir, full).split(sep).join('/'))
    }
  }
  walk(join(nextDir, 'static', 'chunks'))
  return out.sort()
}

/** A reader of build files that gzips each file once. */
export function fileReader(nextDir) {
  const cache = new Map()
  return (rel) => {
    let hit = cache.get(rel)
    if (!hit) {
      const buf = readFileSync(join(nextDir, rel))
      hit = { raw: buf.length, gzip: gzipBytes(buf), text: buf.toString('utf8') }
      cache.set(rel, hit)
    }
    return hit
  }
}

/**
 * The self-check (§11.4): each marker string must be found in at least one client file of this
 * build, or an absence anywhere would pass vacuously and the gate fails.
 */
export function markerSelfCheck(files, read, markers = MARKERS) {
  return markers.flatMap((m) =>
    m.strings.map((s) => {
      const where = files.filter((f) => read(f).text.includes(s))
      return { marker: m.name, string: s, where, ok: where.length > 0 }
    }),
  )
}

/** Every `.js` file of the server's output (`.next/server`), as `server/...` paths. */
export function serverJsFiles(nextDir) {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name.endsWith('.js')) out.push(relative(nextDir, full).split(sep).join('/'))
    }
  }
  walk(join(nextDir, 'server'))
  return out.sort()
}

/**
 * The server-only check: each SERVER_ONLY marker is in at least one server file of this build
 * (the self-check) and in no client file (every chunk under `.next/static/chunks`, which holds
 * every route's first load and every chunk loaded later).
 */
export function serverOnlyCheck(clientFiles, serverFiles, read, markers = SERVER_ONLY) {
  return markers.flatMap((m) =>
    m.strings.map((s) => {
      const server = serverFiles.filter((f) => read(f).text.includes(s))
      const client = clientFiles.filter((f) => read(f).text.includes(s))
      return {
        marker: m.name,
        string: s,
        server,
        client,
        ok: server.length > 0 && client.length === 0,
      }
    }),
  )
}

/** The whole report of one build: routes, the site, markers and every gate's verdict. */
export function measure(nextDir) {
  const buildManifest = JSON.parse(readFileSync(join(nextDir, 'build-manifest.json'), 'utf8'))
  const buildId = readFileSync(join(nextDir, 'BUILD_ID'), 'utf8').trim()
  const read = fileReader(nextDir)
  const polyfills = buildManifest.polyfillFiles ?? []
  const polyfillBytes = polyfills.reduce((s, f) => s + read(f).gzip, 0)
  const clientModules = new Map()
  const routes = pageManifests(nextDir).map(({ route, file }) => {
    const cm = readClientManifest(file)
    for (const [path, mod] of Object.entries(cm.clientModules ?? {})) {
      clientModules.set(String(mod.id), path)
    }
    const files = [...routeFiles(buildManifest, cm)].map(([f, entries]) => {
      const r = read(f)
      return { file: f, entries, raw: r.raw, gzip: r.gzip, markers: markersIn(r.text) }
    })
    const bytes = files.reduce((s, f) => s + f.gzip, 0)
    const gate = route === '/' ? GATES.home : GATES.route
    const markers = [...new Set(files.flatMap((f) => f.markers))]
    const unserved = UNSERVED[route] ?? null
    const pass = unserved !== null || bytes <= gate
    return { route, files, bytes, r7: bytes + polyfillBytes, gate, pass, unserved, markers }
  })
  const siteFiles = staticJsFiles(nextDir)
  const site = siteFiles.reduce((s, f) => s + read(f).gzip, 0)
  const selfCheck = markerSelfCheck(siteFiles, read)
  const serverOnly = serverOnlyCheck(siteFiles, serverJsFiles(nextDir), read)
  const home = routes.find((r) => r.route === TRIPWIRE.route)
  const tripwire = home
    ? { bytes: home.r7, limit: TRIPWIRE.bytes, pass: home.r7 <= TRIPWIRE.bytes }
    : { bytes: null, limit: TRIPWIRE.bytes, pass: false }
  const forbidden = routes
    .filter((r) => r.unserved === null)
    .flatMap((r) =>
      FORBIDDEN.filter((f) => f.routes === '*' || f.routes.includes(r.route))
        .filter((f) => r.markers.includes(f.marker))
        .map((f) => ({ route: r.route, marker: f.marker })),
    )
  const pending = PENDING.map((p) => {
    const r = routes.find((x) => x.route === p.route)
    return { ...p, present: r ? r.markers.includes(p.marker) : false }
  })
  const selfOk = selfCheck.every((c) => c.ok)
  const pass =
    selfOk &&
    routes.every((r) => r.pass) &&
    site <= GATES.site &&
    tripwire.pass &&
    forbidden.length === 0 &&
    serverOnly.every((c) => c.ok)
  return {
    buildId,
    polyfills: polyfills.map((f) => ({ file: f, gzip: read(f).gzip })),
    routes,
    site: { bytes: site, files: siteFiles.length, gate: GATES.site, pass: site <= GATES.site },
    tripwire,
    selfCheck,
    forbidden,
    serverOnly,
    pending,
    clientModules,
    read,
    pass,
  }
}

/**
 * The modules of one Turbopack chunk: `TURBOPACK.push([script, id, factory, id, factory, …])`.
 * The factories are captured, never called. A chunk of another shape (the runtime) is one module.
 */
export function chunkModules(text) {
  const pushed = []
  const sandbox = { TURBOPACK: { push: (args) => pushed.push(args) } }
  sandbox.globalThis = sandbox
  if (!text.startsWith('(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(')) {
    return [{ id: null, source: text }]
  }
  try {
    runInNewContext(text, sandbox, { timeout: 2_000 })
  } catch {
    return [{ id: null, source: text }]
  }
  const mods = []
  for (const args of pushed) {
    for (let i = 1; i + 1 < args.length; i += 2) {
      if (typeof args[i + 1] === 'function') {
        mods.push({ id: String(args[i]), source: String(args[i + 1]) })
      }
    }
  }
  return mods.length > 0 ? mods : [{ id: null, source: text }]
}

/** A module's name: its client-reference path when it is a client boundary, else its id. */
export function moduleName(id, clientModules) {
  if (id === null) return '(runtime)'
  const path = clientModules.get(id)
  if (!path) return `#${id}`
  return path
    .replace(/^\[project\]\//, '')
    .replace(/node_modules\/\.pnpm\/[^/]+\/node_modules\//, '')
}

/** The first readable string literal of a module, to tell an unnamed one by its words. */
export function moduleHint(source) {
  for (const m of source.matchAll(/"([^"\\\n]{8,48})"/g)) {
    const s = m[1] ?? ''
    if (/[a-z]{3,} [a-z]{2,}/i.test(s) && !/^use (strict|client)$/.test(s)) return s
  }
  return null
}

/** Each module of a chunk with its raw bytes, its gzip -9 bytes alone and its markers. */
export function splitChunk(text, clientModules) {
  return chunkModules(text)
    .map((m) => ({
      id: m.id,
      name: moduleName(m.id, clientModules),
      raw: Buffer.byteLength(m.source),
      gzip: gzipBytes(Buffer.from(m.source)),
      markers: markersIn(m.source),
      hint: moduleHint(m.source),
    }))
    .sort((a, b) => b.gzip - a.gzip)
}
