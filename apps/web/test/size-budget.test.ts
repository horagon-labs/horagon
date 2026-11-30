// The size gate's counting (first screen v2 §11.1, R6), on a small build tree written here: what
// a route counts, what the r7 tripwire adds, when a gate turns red, and the marker self-check.
// The real numbers come from `pnpm --filter @horagon/web size` on a production build.
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  chunkModules,
  EXPECTED_RED,
  GATES,
  gzipBytes,
  MARKERS,
  measure,
  routeOf,
  SERVER_ONLY,
  splitChunk,
  TRIPWIRE,
} from '../scripts/lib/budget.mjs'
import { moduleScriptSrcs } from '../scripts/lib/html-scripts.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Every marker string once, so the self-check passes unless a test drops one. */
const ALL_MARKERS = MARKERS.flatMap((m) => m.strings)
  .map((s) => `"${s}"`)
  .join(';')

const turbopack = (id: number, body: string) =>
  `(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,${id},e=>{${body}}]);`

interface Tree {
  /** static/chunks/<name> → contents */
  chunks: Record<string, string>
  rootMain: string[]
  polyfill: string[]
  /** route dir under server/app ('' for /) → entryJSFiles */
  routes: Record<string, Record<string, string[]>>
  /** server/chunks/<name> → contents; by default one chunk with every server-only marker. */
  server?: Record<string, string>
}

/** Every server-only marker string once, as a server chunk of the build holds them. */
const ALL_SERVER_ONLY = SERVER_ONLY.flatMap((m) => m.strings)
  .map((s) => `throw Error(${JSON.stringify(s)})`)
  .join(';')

function writeBuild(t: Tree): string {
  const dir = mkdtempSync(join(tmpdir(), 'size-budget-'))
  dirs.push(dir)
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  put('BUILD_ID', 'test-build\n')
  put(
    'build-manifest.json',
    JSON.stringify({ polyfillFiles: t.polyfill, rootMainFiles: t.rootMain }),
  )
  for (const [name, text] of Object.entries(t.chunks)) put(`static/chunks/${name}`, text)
  for (const [name, text] of Object.entries(t.server ?? { 'ssr/qr.js': ALL_SERVER_ONLY })) {
    put(`server/chunks/${name}`, text)
  }
  put('static/test-build/_buildManifest.js', 'self.__BUILD_MANIFEST={}')
  for (const [route, entries] of Object.entries(t.routes)) {
    const key = `/${route ? `${route}/` : ''}page`
    const manifest = {
      clientModules: { '[project]/apps/web/components/x.tsx': { id: 7, chunks: [] } },
      entryJSFiles: Object.fromEntries(
        Object.entries(entries).map(([k, v]) => [`[project]/apps/web/app/${k}`, v]),
      ),
    }
    put(
      `server/app/${route ? `${route}/` : ''}page_client-reference-manifest.js`,
      `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\nglobalThis.__RSC_MANIFEST[${JSON.stringify(key)}] = ${JSON.stringify(manifest)};`,
    )
  }
  // A route handler has a manifest too; it is no page.
  put('server/app/api/v1/route_client-reference-manifest.js', 'globalThis.__RSC_MANIFEST={}')
  return dir
}

/** Text that gzip cannot shrink much: `n` raw bytes of base64 noise. */
const noise = (n: number) => randomBytes(n).toString('base64').slice(0, n)

const small: Tree = {
  chunks: {
    'main.js': `/*main*/${noise(2_000)}`,
    'poly.js': `/*poly*/${noise(1_000)}`,
    'layout.js': `/*layout*/${noise(1_500)}`,
    'page.js': `/*page*/${noise(500)}`,
    'game.js': `/*game*/${noise(800)}`,
    'lazy.js': `/*lazy*/${ALL_MARKERS}`,
  },
  rootMain: ['static/chunks/main.js'],
  polyfill: ['static/chunks/poly.js'],
  routes: {
    '': {
      layout: ['static/chunks/layout.js'],
      page: ['static/chunks/layout.js', 'static/chunks/page.js'],
    },
    'game/[id]': {
      layout: ['static/chunks/layout.js'],
      'game/[id]/page': ['static/chunks/game.js'],
    },
  },
}

const gz = (dir: string, name: string) => measure(dir).read(`static/chunks/${name}`).gzip

describe('routeOf', () => {
  it('names a page route by its manifest path', () => {
    expect(routeOf('server/app/page_client-reference-manifest.js')).toBe('/')
    expect(routeOf('server/app/game/[id]/page_client-reference-manifest.js')).toBe('/game/[id]')
    expect(routeOf('server\\app\\verify\\[market]\\page_client-reference-manifest.js')).toBe(
      '/verify/[market]',
    )
    expect(routeOf('server/app/api/v1/route_client-reference-manifest.js')).toBeNull()
  })
})

describe('measure', () => {
  it('counts the root main files and every entry chunk once, gzip -9, polyfill out', () => {
    const dir = writeBuild(small)
    const r = measure(dir)
    expect(r.routes.map((x) => x.route)).toEqual(['/', '/game/[id]'])
    const home = r.routes.find((x) => x.route === '/')
    expect(home?.files.map((f) => f.file).sort()).toEqual([
      'static/chunks/layout.js',
      'static/chunks/main.js',
      'static/chunks/page.js',
    ])
    const expected = gz(dir, 'main.js') + gz(dir, 'layout.js') + gz(dir, 'page.js')
    expect(home?.bytes).toBe(expected)
    // r7 adds the noModule polyfill, and only there.
    expect(home?.r7).toBe(expected + gz(dir, 'poly.js'))
    expect(home?.files.find((f) => f.file.endsWith('layout.js'))?.entries).toEqual([
      'layout',
      'page',
    ])
    expect(r.pass).toBe(true)
  })

  it('gzips at level 9', () => {
    const text = Buffer.from('a'.repeat(10_000) + noise(5_000))
    const dir = writeBuild({ ...small, chunks: { ...small.chunks, 'page.js': text.toString() } })
    expect(gz(dir, 'page.js')).toBe(gzipBytes(text))
  })

  it('turns / red over 200,000 B and keeps the number', () => {
    const dir = writeBuild({ ...small, chunks: { ...small.chunks, 'page.js': noise(290_000) } })
    const r = measure(dir)
    const home = r.routes.find((x) => x.route === '/')
    expect(GATES.home).toBe(200_000)
    expect(home?.bytes).toBeGreaterThan(GATES.home)
    expect(home?.pass).toBe(false)
    expect(r.pass).toBe(false)
  })

  it('gates every other route at 240,000 B', () => {
    const dir = writeBuild({ ...small, chunks: { ...small.chunks, 'game.js': noise(320_000) } })
    const game = measure(dir).routes.find((x) => x.route === '/game/[id]')
    expect(GATES.route).toBe(240_000)
    expect(game?.bytes).toBeGreaterThan(240_000)
    expect(game?.pass).toBe(false)
  })

  it('holds the r7 tripwire at 255 KiB with the polyfill', () => {
    expect(TRIPWIRE).toEqual({ route: '/', bytes: 261_120 })
    // Under the home gate without the polyfill, over the tripwire with it.
    const dir = writeBuild({
      ...small,
      chunks: { ...small.chunks, 'page.js': noise(250_000), 'poly.js': noise(110_000) },
    })
    const r = measure(dir)
    expect(r.tripwire.limit).toBe(261_120)
    expect(r.tripwire.bytes).toBeGreaterThan(261_120)
    expect(r.tripwire.pass).toBe(false)
  })

  it('sums the whole site over static/chunks only', () => {
    const dir = writeBuild(small)
    const r = measure(dir)
    expect(r.site.files).toBe(Object.keys(small.chunks).length)
    expect(r.site.bytes).toBe(Object.keys(small.chunks).reduce((s, name) => s + gz(dir, name), 0))
  })

  it('fails the self-check when a marker is in no chunk, whatever the sizes', () => {
    const dir = writeBuild({
      ...small,
      chunks: { ...small.chunks, 'lazy.js': ALL_MARKERS.replace('"ZodError"', '') },
    })
    const r = measure(dir)
    expect(r.routes.every((x) => x.pass)).toBe(true)
    expect(r.selfCheck.find((c) => c.string === 'ZodError')).toMatchObject({ ok: false, where: [] })
    expect(r.pass).toBe(false)
  })

  it('finds each marker where it is', () => {
    const dir = writeBuild(small)
    const r = measure(dir)
    expect(r.selfCheck.every((c) => c.ok && c.where.join() === 'static/chunks/lazy.js')).toBe(true)
  })

  it('fails when web3.js is in a first load', () => {
    const dir = writeBuild({
      ...small,
      chunks: { ...small.chunks, 'page.js': '"Transaction too large"' },
    })
    const r = measure(dir)
    expect(r.forbidden).toEqual([{ route: '/', marker: 'web3.js' }])
    expect(r.pass).toBe(false)
  })

  it('fails when zod is in the first load of / (S3) or /game/[id] (S5), and only there', () => {
    const dir = writeBuild({ ...small, chunks: { ...small.chunks, 'page.js': '"ZodError"' } })
    const r = measure(dir)
    expect(r.forbidden).toEqual([{ route: '/', marker: 'zod' }])
    expect(r.pending.find((p) => p.marker === 'zod')).toBeUndefined()
    expect(r.pass).toBe(false)
    // The game page's own chunk: S5's lean reads keep zod off it.
    const game = writeBuild({ ...small, chunks: { ...small.chunks, 'game.js': '"ZodError"' } })
    expect(measure(game).forbidden).toEqual([{ route: '/game/[id]', marker: 'zod' }])
    expect(measure(game).pass).toBe(false)
    // On another route zod is allowed: /me and /verify still parse with it.
    const me = writeBuild({
      ...small,
      chunks: { ...small.chunks, 'me.js': '"ZodError"' },
      routes: {
        ...small.routes,
        me: { layout: ['static/chunks/layout.js'], 'me/page': ['static/chunks/me.js'] },
      },
    })
    expect(measure(me).forbidden).toEqual([])
    expect(measure(me).pass).toBe(true)
  })

  it('enforces every gate: no route is expected red since S4', () => {
    expect(EXPECTED_RED).toEqual({})
  })

  it('fails when the tape or the crown is in the first load of /game/[id] (S4)', () => {
    for (const [marker, text] of [
      ['lightweight-charts', '"tv-lightweight-charts"'],
      ['CrownPanel', '"Worst case (price moves"'],
    ] as const) {
      const dir = writeBuild({ ...small, chunks: { ...small.chunks, 'game.js': text } })
      const r = measure(dir)
      expect(r.forbidden).toEqual([{ route: '/game/[id]', marker }])
      expect(r.pending).toEqual([])
      expect(r.pass).toBe(false)
    }
    // The ban is scoped to /game/[id]: the same marker on / is not a hit of this rule.
    const home = writeBuild({
      ...small,
      chunks: { ...small.chunks, 'page.js': '"tv-lightweight-charts"' },
    })
    expect(measure(home).forbidden).toEqual([])
  })
})

describe('server only (S11b: the QR encoder)', () => {
  it('passes when the encoder is in the server output and in no browser chunk', () => {
    const r = measure(writeBuild(small))
    expect(r.serverOnly.map((c) => c.marker)).toEqual(['uqr'])
    expect(r.serverOnly.every((c) => c.ok)).toBe(true)
    expect(r.serverOnly[0]?.server).toEqual(['server/chunks/ssr/qr.js'])
    expect(r.pass).toBe(true)
  })

  it('fails when a browser chunk holds the encoder, even one no first load names', () => {
    const r = measure(
      writeBuild({ ...small, chunks: { ...small.chunks, 'later.js': ALL_SERVER_ONLY } }),
    )
    expect(r.serverOnly[0]?.client).toEqual(['static/chunks/later.js'])
    expect(r.serverOnly[0]?.ok).toBe(false)
    expect(r.pass).toBe(false)
  })

  it('fails when the server output does not hold it: an absence would prove nothing', () => {
    const r = measure(writeBuild({ ...small, server: { 'ssr/other.js': 'module.exports={}' } }))
    expect(r.serverOnly[0]?.server).toEqual([])
    expect(r.serverOnly[0]?.ok).toBe(false)
    expect(r.pass).toBe(false)
  })
})

describe('chunkModules', () => {
  it('splits a Turbopack chunk by module without running one', () => {
    const text = `(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,11,e=>{globalThis.ran=1;"ZodError"},22,e=>{globalThis.ran=2}]);`
    const mods = chunkModules(text)
    expect(mods.map((m) => m.id)).toEqual(['11', '22'])
    expect((globalThis as { ran?: number }).ran).toBeUndefined()
    const split = splitChunk(text, new Map([['22', '[project]/apps/web/components/x.tsx']]))
    expect(split.find((m) => m.id === '11')?.markers).toEqual(['zod'])
    expect(split.find((m) => m.id === '22')?.name).toBe('apps/web/components/x.tsx')
  })

  it('keeps a chunk of another shape whole', () => {
    expect(chunkModules('(()=>{var runtime=1})()')).toEqual([
      { id: null, source: '(()=>{var runtime=1})()' },
    ])
    expect(chunkModules(turbopack(5, 'return 1'))).toHaveLength(1)
  })
})

describe('moduleScriptSrcs', () => {
  it('counts module scripts with a src and leaves noModule and inline ones out', () => {
    const html = [
      '<script src="/_next/static/chunks/a.js" async="" nonce="n"></script>',
      '<script src="/_next/static/chunks/poly.js" noModule="" nonce="n"></script>',
      '<script nonce="n">self.__next_f.push([1,""])</script>',
      '<script src="/_next/static/chunks/a.js" async=""></script>',
      '<script src="https://example.invalid/x.js"></script>',
    ].join('')
    expect(moduleScriptSrcs(html)).toEqual(['static/chunks/a.js'])
  })
})
