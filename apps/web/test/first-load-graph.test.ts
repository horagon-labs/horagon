// What a page load ships to the browser (R5c): every module the client bundle of `/` and
// `/game/[id]` reaches by a static import, from the app's own sources. A 'use client' module and
// everything it imports run in the browser; a dynamic import() is a chunk of its own, loaded on
// use. None of them may load web3.js: its signing code comes with the first wallet action.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const WEB = resolve(import.meta.dirname, '..')
const PACKAGES = resolve(WEB, '..', '..', 'packages')
const SDK = join(PACKAGES, 'sdk')

/**
 * The SDK's entries by import path, with their sources, read from packages/sdk/tsup.config.ts so
 * a new entry is walked too: `index: 'src/index.ts'` is '@horagon/sdk'.
 */
const SDK_ENTRIES: Record<string, string> = Object.fromEntries(
  [
    ...readFileSync(join(SDK, 'tsup.config.ts'), 'utf8').matchAll(
      /^\s*'?([\w-]+)'?: '(src\/[^']+)'/gm,
    ),
  ].map(([, entry, src]) => [
    entry === 'index' ? '@horagon/sdk' : `@horagon/sdk/${entry}`,
    src as string,
  ]),
)

const ENTRIES = [
  'app/layout.tsx',
  'app/page.tsx',
  'app/game/[id]/page.tsx',
  'app/me/page.tsx',
  // R6 part B: /verify's checks pull in web3.js, so they load only once its view runs.
  'app/verify/[market]/page.tsx',
  // Every route's tree also holds the error boundary and the 404 (light branding review §4.12).
  'app/error.tsx',
  'app/not-found.tsx',
  'app/global-error.tsx',
].map((f) => join(WEB, f))

interface Parsed {
  useClient: boolean
  /** Static imports and re-exports that are not `import type` / `export type`. */
  values: string[]
}

function parse(file: string): Parsed {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const first = src.statements[0]
  const useClient =
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === 'use client'
  const values: string[] = []
  for (const s of src.statements) {
    // `import { type A } from 'x'` still counts: verbatimModuleSyntax keeps it as `import {}`.
    if (ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly) {
      values.push((s.moduleSpecifier as ts.StringLiteral).text)
    }
    if (ts.isExportDeclaration(s) && !s.isTypeOnly && s.moduleSpecifier) {
      values.push((s.moduleSpecifier as ts.StringLiteral).text)
    }
  }
  return { useClient, values }
}

/** `base` as a source file: itself, with .ts or .tsx, or its index.ts. */
function sourceFile(base: string): string | null {
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (/\.tsx?$/.test(c) && existsSync(c)) return c
  }
  return null
}

/**
 * The file a workspace package exports for `spec` ('@horagon/api', '@horagon/sdk/client'), as
 * its package.json says (the ESM import), or null when it exports no such path.
 */
function workspaceExport(spec: string): string | null {
  const m = /^@horagon\/([^/]+)(\/.+)?$/.exec(spec)
  const dir = m ? join(PACKAGES, m[1] as string) : null
  if (!m || !dir || !existsSync(join(dir, 'package.json'))) return null
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const target = pkg.exports?.[m[2] ? `.${m[2]}` : '.']
  const file = typeof target === 'string' ? target : target?.import?.default
  return typeof file === 'string' ? join(dir, file) : null
}

/**
 * A source file to walk for `spec`: a relative path, the `@/*` alias of tsconfig.json, an SDK
 * entry (its source, SDK_ENTRIES), or another workspace package that exports its source. Null
 * otherwise: a bare package (react, zod), or a `@/` or `@horagon/` path that does not resolve,
 * which the graph lists as unresolved so the test fails rather than skip it.
 */
function resolveLocal(from: string, spec: string): string | null {
  if (spec.startsWith('.')) return sourceFile(resolve(dirname(from), spec.replace(/\.js$/, '')))
  if (spec.startsWith('@/')) return sourceFile(resolve(WEB, spec.slice(2).replace(/\.js$/, '')))
  if (spec === '@horagon/sdk' || spec.startsWith('@horagon/sdk/')) {
    const entry = SDK_ENTRIES[spec]
    return entry ? join(SDK, entry) : null
  }
  const exported = spec.startsWith('@horagon/') ? workspaceExport(spec) : null
  return exported && /\.tsx?$/.test(exported) ? exported : null
}

/** A specifier the walk must follow: the app's alias and the workspace packages. */
const mustResolve = (spec: string) => spec.startsWith('@/') || spec.startsWith('@horagon/')

/** Every client module under `entries`, with the bare specifiers it imports by value. */
function clientGraph(entries: readonly string[] = ENTRIES) {
  const client = new Map<string, string[]>()
  const unresolved: string[] = []
  const seen = new Set<string>()
  const visit = (file: string, parentClient: boolean) => {
    const parsed = parse(file)
    const isClient = parentClient || parsed.useClient
    const key = `${file}:${isClient}`
    if (seen.has(key) || (!isClient && seen.has(`${file}:true`))) return
    seen.add(key)
    if (isClient) client.set(file, parsed.values)
    for (const spec of parsed.values) {
      const next = resolveLocal(file, spec)
      if (next) visit(next, isClient)
      // A stylesheet loads no script, and a JSON file imports nothing (packages/api reads
      // docs/metrics-wallets.json so); any other miss would be a module the walk skipped.
      else if ((spec.startsWith('.') && !/\.(css|json)$/.test(spec)) || mustResolve(spec)) {
        unresolved.push(`${file}: ${spec}`)
      }
    }
  }
  for (const e of entries) visit(e, false)
  return { client, unresolved }
}

const { client: graph, unresolved } = clientGraph()
const name = (file: string) => relative(resolve(WEB, '..', '..'), file).replaceAll('\\', '/')
const importers = (spec: string) =>
  [...graph].filter(([, values]) => values.includes(spec)).map(([file]) => name(file))

describe('the first load of / and /game/[id] has no web3.js (R5c)', () => {
  it('resolves every relative, @/ and @horagon/ import it meets, so none is skipped (R5c refix)', () => {
    expect(unresolved).toEqual([])
    // The resolver itself: the alias, an SDK entry, a workspace package's source, and the misses.
    const from = join(WEB, 'app', 'page.tsx')
    expect(resolveLocal(from, '@/lib/burner')).toBe(join(WEB, 'lib', 'burner.ts'))
    expect(resolveLocal(from, '@/components/wallet')).toBe(join(WEB, 'components', 'wallet.tsx'))
    expect(resolveLocal(from, '@horagon/sdk/client')).toBe(join(SDK, 'src/client/index.ts'))
    expect(resolveLocal(from, '@horagon/api')).toBe(join(PACKAGES, 'api', 'src', 'index.ts'))
    expect(resolveLocal(from, '@/lib/no-such-module')).toBeNull()
    expect(resolveLocal(from, '@horagon/sdk/no-such-entry')).toBeNull()
    expect(resolveLocal(from, '@horagon/no-such-package')).toBeNull()
    // SDK_ENTRIES (from tsup.config.ts) has every entry, each a real export of the SDK.
    expect(Object.keys(SDK_ENTRIES)).toEqual(
      expect.arrayContaining([
        '@horagon/sdk',
        '@horagon/sdk/client',
        '@horagon/sdk/notice',
        '@horagon/sdk/et',
      ]),
    )
    for (const spec of Object.keys(SDK_ENTRIES)) {
      expect(workspaceExport(spec), spec).toMatch(/dist[\\/][\w-]+\.js$/)
    }
  })

  it('walks the real client graph: the wallet provider, its light store and the lazy client', () => {
    const files = [...graph.keys()].map(name)
    for (const f of [
      'apps/web/components/wallet.tsx',
      'apps/web/lib/wallet-loader.ts',
      'apps/web/lib/key-store.ts',
      'apps/web/components/tonight-board.tsx',
      'apps/web/components/game-view.tsx',
      'apps/web/lib/api-lazy.ts',
    ]) {
      expect(files, f).toContain(f)
    }
  })

  it('no client module imports web3.js by value, in the app or in the SDK entries it uses', () => {
    expect(importers('@solana/web3.js')).toEqual([])
  })

  it('no client module imports the SDK index, which builds PublicKeys when it loads', () => {
    expect(importers('@horagon/sdk')).toEqual([])
  })

  it('the key code and the signer are reached only by a dynamic import()', () => {
    const files = [...graph.keys()].map(name)
    for (const lazy of ['burner.ts', 'wallet-core.ts', 'age-gate.ts', 'trade.ts', 'faucet.ts']) {
      expect(files, lazy).not.toContain(`apps/web/lib/${lazy}`)
    }
    const read = (f: string) => readFileSync(join(WEB, f), 'utf8')
    expect(read('lib/wallet-loader.ts')).toContain("import('./wallet-core')")
    expect(read('lib/use-trade.ts')).toContain("import('./trade')")
    expect(read('components/wallet.tsx')).toContain("import('../lib/trade')")
    expect(read('components/wallet.tsx')).toContain("import('../lib/faucet')")
  })

  it('/verify reaches its checks only by a dynamic import(), and / never reaches it (R6 part B)', () => {
    const files = [...graph.keys()].map(name)
    expect(files).toContain('apps/web/components/verify-run.tsx')
    expect(files).not.toContain('apps/web/lib/verify.ts')
    const island = readFileSync(join(WEB, 'components/verify-run.tsx'), 'utf8')
    expect(island).toContain("import('../lib/verify')")
    // The server parts (KeptFace and the face engine) reach the browser only when the server
    // could not read our record: by a dynamic import(), never on the first load (S11a).
    expect(files).not.toContain('apps/web/components/result-read.tsx')
    expect(island).toContain("import('./result-read')")
    const home = new Set<string>()
    const walk = (file: string) => {
      if (home.has(file)) return
      home.add(file)
      for (const spec of parse(file).values) {
        const next = resolveLocal(file, spec)
        if (next) walk(next)
      }
    }
    walk(join(WEB, 'app/page.tsx'))
    walk(join(WEB, 'app/layout.tsx'))
    const reached = [...home].map(name)
    expect(reached).not.toContain('apps/web/components/verify-run.tsx')
    expect(reached).not.toContain('apps/web/lib/verify.ts')
  })

  it('the printed sheet’s QR encoder stays on the server, even on demand (S11b)', () => {
    // No client module imports uqr or its one importer, statically.
    expect(importers('uqr')).toEqual([])
    const files = [...graph.keys()].map(name)
    expect(files).not.toContain('apps/web/lib/server/qr.ts')
    expect(files).not.toContain('apps/web/components/result-qr.tsx')
    // Nor does any module the island loads on demand: the server parts it may draw itself.
    const lazy = new Set<string>()
    const walk = (file: string) => {
      if (lazy.has(file)) return
      lazy.add(file)
      const src = readFileSync(file, 'utf8')
      const dynamic = [...src.matchAll(/import\(\s*'([^']+)'\s*\)/g)].map((m) => m[1] ?? '')
      for (const spec of [...parse(file).values, ...dynamic]) {
        expect(spec, name(file)).not.toBe('uqr')
        const next = resolveLocal(file, spec)
        if (next) walk(next)
      }
    }
    walk(join(WEB, 'components/verify-run.tsx'))
    const reached = [...lazy].map(name)
    expect(reached).toContain('apps/web/components/result-read.tsx')
    expect(reached).not.toContain('apps/web/lib/server/qr.ts')
    // The page (a server component) is its one importer, and hands the island the markup.
    const page = readFileSync(join(WEB, 'app/verify/[market]/page.tsx'), 'utf8')
    expect(page).toContain("from '../../../components/result-qr'")
    expect(parse(join(WEB, 'app/verify/[market]/page.tsx')).useClient).toBe(false)
  })

  it('motion’s animation features load after the first render, not with it (R5c refix)', () => {
    expect([...graph.keys()].map(name)).not.toContain('apps/web/lib/chrono/motion-features.ts')
    const motion = readFileSync(join(WEB, 'components', 'chrono', 'motion.tsx'), 'utf8')
    expect(motion).toContain("import('../../lib/chrono/motion-features')")
    expect(motion).not.toMatch(/\bdomAnimation\b/)
    const importers = [...graph].filter(([, values]) => values.includes('motion/react'))
    expect(importers.length).toBeGreaterThan(0)
    for (const [file] of importers) {
      expect(readFileSync(file, 'utf8'), name(file)).not.toMatch(/\bdom(Animation|Max)\b/)
    }
  })

  it('the server KeptFace ships no client chunk: nothing it reaches is a client module (v2 S7)', () => {
    const root = join(WEB, 'components', 'chrono', 'kept-face.tsx')
    const reached = new Set<string>()
    const walk = (file: string) => {
      if (reached.has(file)) return
      reached.add(file)
      for (const spec of parse(file).values) {
        const next = resolveLocal(file, spec)
        if (next) walk(next)
      }
    }
    walk(root)
    const names = [...reached].map(name)
    // The engine itself is reached, and every file on the way is a server module.
    expect(names).toEqual(
      expect.arrayContaining([
        'apps/web/components/chrono/kept-face.tsx',
        'apps/web/lib/chrono/face.ts',
        'apps/web/components/chrono/dial-look.ts',
      ]),
    )
    expect([...reached].filter((f) => parse(f).useClient).map(name)).toEqual([])
    // Its bare imports are React's JSX runtime at most: no motion, no hooks package.
    const bare = [...reached].flatMap((f) => parse(f).values.filter((s) => !resolveLocal(f, s)))
    expect(bare.filter((s) => !s.startsWith('.') && !s.startsWith('@horagon/'))).toEqual([])
    // And no client module of the first load imports it (it renders on the server only).
    expect([...graph.keys()].map(name)).not.toContain('apps/web/components/chrono/kept-face.tsx')
    expect([...graph.keys()].map(name)).not.toContain('apps/web/lib/chrono/face.ts')
  })

  it('the built workspace entries the pages use load no web3.js, chunks included', () => {
    const used = new Set([...graph.values()].flat().filter((s) => s.startsWith('@horagon/')))
    expect(used.size).toBeGreaterThan(0)
    for (const spec of used) {
      // What the bundler loads: the package's own export, built (the SDK's dist) or source.
      const start = workspaceExport(spec)
      expect(start, spec).not.toBeNull()
      // A source export is part of the walk above, with every check there.
      if (start === null || /\.tsx?$/.test(start)) continue
      const files = [start]
      for (let i = 0; i < files.length; i++) {
        const text = readFileSync(files[i] as string, 'utf8')
        expect(text, `${spec}: ${name(files[i] as string)}`).not.toMatch(
          /['"]@solana\/web3\.js['"]/,
        )
        for (const m of text.matchAll(/(?:from|import)\s*["'](\.\/[^"']+)["']/g)) {
          const next = join(dirname(files[i] as string), m[1] as string)
          if (!files.includes(next)) files.push(next)
        }
      }
    }
  })
})

/** The built files a workspace entry loads: its dist file and every chunk it imports, in turn. */
function builtFiles(spec: string): string[] {
  const start = workspaceExport(spec)
  if (start === null || /\.tsx?$/.test(start)) return []
  const files = [start]
  for (let i = 0; i < files.length; i++) {
    const text = readFileSync(files[i] as string, 'utf8')
    for (const m of text.matchAll(/(?:from|import)\s*["'](\.\/[^"']+)["']/g)) {
      const next = join(dirname(files[i] as string), m[1] as string)
      if (!files.includes(next)) files.push(next)
    }
  }
  return files
}

// S3 (first screen v2 §11.2): `/` reads its three browser calls through lib/api-lean.ts, with
// typed guards, so its first load carries no zod: zod v4 was 26,970 B of the layout chunk and
// zod/v4/core 5,407 B of rootMain (instrumentation-client.ts). The size script bans the ZodError
// marker on `/` in the build itself; this walk names the import that would bring it back.
describe('the first load of / reaches no zod (S3)', () => {
  const HOME = [
    'app/layout.tsx',
    'app/page.tsx',
    'app/error.tsx',
    'app/not-found.tsx',
    'app/global-error.tsx',
  ].map((f) => join(WEB, f))
  const { client: home, unresolved: missed } = clientGraph(HOME)
  const files = [...home.keys()].map(name)
  const isZod = (spec: string) => spec === 'zod' || spec.startsWith('zod/')

  it('walks the client modules of /, the three lean calls among them', () => {
    expect(missed).toEqual([])
    for (const f of [
      'apps/web/components/wallet.tsx',
      'apps/web/components/tonight-board.tsx',
      'apps/web/components/chrono/practice-live.tsx',
      'apps/web/lib/api-lean.ts',
      'apps/web/lib/trade-shared.ts',
    ]) {
      expect(files, f).toContain(f)
    }
  })

  it('no client module of / imports zod, the full client or the SDK client', () => {
    expect([...home].filter(([, v]) => v.some(isZod)).map(([f]) => name(f))).toEqual([])
    expect(files).not.toContain('apps/web/lib/api.ts')
    expect(files).not.toContain('packages/sdk/src/schemas.ts')
    expect(files.filter((f) => f.startsWith('packages/sdk/src/client/'))).toEqual([])
    expect([...home].filter(([, v]) => v.includes('@horagon/sdk/client'))).toEqual([])
  })

  it('the ping switch ships its first-load half only; the push client loads with import()', () => {
    // docs/clutch-window.md 11.1, 11.4: the switch, its state machine and its words are on `/`,
    // with no @horagon/sdk value; the client (key, worker, routes) is a chunk of its own.
    for (const f of ['ping-toggle.tsx', 'push/state.ts', 'push/copy.ts']) {
      expect(
        files.some((x) => x.endsWith(f)),
        f,
      ).toBe(true)
    }
    expect(files).not.toContain('apps/web/lib/push/client.ts')
    const push = [...home].filter(([f]) => /ping-toggle|[\\/]push[\\/]/.test(f))
    expect(push.length).toBe(3)
    for (const [f, values] of push) {
      expect(
        values.filter((v) => v.startsWith('@horagon/')),
        name(f),
      ).toEqual([])
    }
    expect(readFileSync(join(WEB, 'components/chrono/ping-toggle.tsx'), 'utf8')).toContain(
      "import('../../lib/push/client')",
    )
  })

  it('the built SDK entries / uses import no zod, chunks included', () => {
    const used = new Set([...home.values()].flat().filter((s) => s.startsWith('@horagon/sdk')))
    expect(used.size).toBeGreaterThan(0)
    for (const spec of used) {
      for (const file of builtFiles(spec)) {
        expect(readFileSync(file, 'utf8'), `${spec}: ${name(file)}`).not.toMatch(
          /(?:from|import)\s*["']zod(?:\/[^"']*)?["']/,
        )
      }
    }
  })

  it('the full client loads on demand on every route: no first load reaches zod (v2 S10)', () => {
    // /game, /me and /verify still read through HoragonClient (lib/api.ts) and its zod checks,
    // reached by lib/api-lazy.ts with an import() beside the first paint (first screen v2 §11).
    const files = [...graph.keys()].map(name)
    expect(files).not.toContain('apps/web/lib/api.ts')
    expect(files).not.toContain('apps/web/lib/chrono/evidence.ts')
    expect(files).not.toContain('packages/sdk/src/schemas.ts')
    expect([...graph].filter(([, v]) => v.some(isZod)).map(([f]) => name(f))).toEqual([])
    expect([...graph].filter(([, v]) => v.includes('@horagon/sdk/client'))).toEqual([])
    expect([...graph].filter(([, v]) => v.includes('@horagon/sdk/evidence'))).toEqual([])
    expect(readFileSync(join(WEB, 'lib/api-lazy.ts'), 'utf8')).toContain("import('./api')")
    for (const f of ['components/me-view.tsx', 'lib/use-trade.ts']) {
      expect(readFileSync(join(WEB, f), 'utf8'), f).toContain('fullApi()')
    }
    const view = readFileSync(join(WEB, 'components/game-view.tsx'), 'utf8')
    expect(view).toContain('leanGameApi.game(id)')
    expect(view).not.toContain('fullApi')
    const wallet = readFileSync(join(WEB, 'components/wallet.tsx'), 'utf8')
    expect(wallet).not.toMatch(/^import [^\n]*'\.\.\/lib\/api'/m)
    expect(wallet.match(/import\('\.\.\/lib\/api'\)/g)).toHaveLength(2)
  })

  it('instrumentation-client.ts, the first script of every route, imports nothing', () => {
    expect(parse(join(WEB, 'instrumentation-client.ts')).values).toEqual([])
  })
})

// S5: `/game/[id]` reads through lib/api-lean-game.ts, so zod (31,367 B of its first load before
// S5) loads only with the signer (a send builds and submits through lib/api.ts) or with a proposed
// result's evidence (its validator parses with zod). The size script bans the ZodError marker on
// `/game/[id]` in the build; this walk names the import that would bring it back.
describe('the first load of /game/[id] reaches no zod (S5)', () => {
  const GAME = [
    'app/layout.tsx',
    'app/game/[id]/page.tsx',
    'app/error.tsx',
    'app/not-found.tsx',
    'app/global-error.tsx',
  ].map((f) => join(WEB, f))
  const { client: game, unresolved: missed } = clientGraph(GAME)
  const files = [...game.keys()].map(name)
  const isZod = (spec: string) => spec === 'zod' || spec.startsWith('zod/')
  const read = (f: string) => readFileSync(join(WEB, f), 'utf8')

  it('walks the client modules of /game, the lean reads and the trade hook among them', () => {
    expect(missed).toEqual([])
    for (const f of [
      'apps/web/components/game-view.tsx',
      'apps/web/lib/use-trade.ts',
      'apps/web/lib/api-lean.ts',
      'apps/web/lib/api-lean-game.ts',
    ]) {
      expect(files, f).toContain(f)
    }
  })

  it('no client module of /game imports zod, the full client, the SDK client or the evidence check', () => {
    expect([...game].filter(([, v]) => v.some(isZod)).map(([f]) => name(f))).toEqual([])
    expect(files).not.toContain('apps/web/lib/api.ts')
    expect(files).not.toContain('apps/web/lib/chrono/evidence.ts')
    expect(files).not.toContain('packages/sdk/src/schemas.ts')
    expect(files.filter((f) => f.startsWith('packages/sdk/src/client/'))).toEqual([])
    expect(files.filter((f) => f.startsWith('packages/sdk/src/evidence/'))).toEqual([])
  })

  it('the built SDK entries /game uses import no zod, chunks included', () => {
    const used = new Set([...game.values()].flat().filter((s) => s.startsWith('@horagon/sdk')))
    expect(used.size).toBeGreaterThan(0)
    for (const spec of used) {
      for (const file of builtFiles(spec)) {
        expect(readFileSync(file, 'utf8'), `${spec}: ${name(file)}`).not.toMatch(
          /(?:from|import)\s*["']zod(?:\/[^"']*)?["']/,
        )
      }
    }
  })

  it('the full client comes with the signer, and the evidence check with a proposal', () => {
    const trade = read('lib/use-trade.ts')
    expect(trade).not.toMatch(/^import [^\n]*'\.\/api'/m)
    // The full client through its one shared import() (lib/api-lazy.ts), beside the signer's.
    expect(trade).toMatch(/Promise\.all\(\[\s*import\('\.\/trade'\),\s*fullApi\(\),?\s*\]\)/)
    expect(read('lib/api-lazy.ts')).toMatch(/import\('\.\/api'\)/)
    expect(read('lib/api-lazy.ts')).not.toMatch(/^import [^\n]*'\.\/api'/m)
    const view = read('components/game-view.tsx')
    expect(view).not.toMatch(/^import [^\n]*'\.\.\/lib\/api'/m)
    expect(view).not.toMatch(/^import [^\n]*chrono\/evidence'/m)
    expect(view).toContain("import('../lib/chrono/evidence')")
  })
})

describe('the game page loads the tape and the crown on intent (first-screen v2 S4, spec 11.3)', () => {
  const files = () => [...graph.keys()].map(name)
  const read = (f: string) => readFileSync(join(WEB, f), 'utf8')

  it('no client module imports lightweight-charts by value: only the tape chart, lazily', () => {
    expect(importers('lightweight-charts')).toEqual([])
    expect(files()).not.toContain('apps/web/components/chrono/tape-chart.tsx')
    expect(read('components/chrono/tape-chart.tsx')).toMatch(/from 'lightweight-charts'/)
    expect(read('components/chrono/tape.tsx')).toContain("import('./tape-chart')")
  })

  it('the crown panel is reached only by a dynamic import(), and its skeleton is eager', () => {
    expect(files()).not.toContain('apps/web/components/chrono/crown-panel.tsx')
    expect(files()).toContain('apps/web/components/chrono/crown-skeleton.tsx')
    expect(files()).toContain('apps/web/components/chrono/crown-sheet.tsx')
    expect(read('components/chrono/market-block.tsx')).toContain("import('./crown-panel')")
  })

  it('the inline or sheet choice is CSS: the layout reads no media query', () => {
    const block = read('components/chrono/market-block.tsx')
    const code = block.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    // useMedia is read for the Pusher's pressed state only, never to pick what renders.
    expect(code.match(/\bwide\b/g)).toHaveLength(2)
    expect(code).toContain('selected={wide ?')
    expect(block).toContain("const INLINE_SLOT = 'hidden lg:block")
  })

  it("the script's wide test is the CSS's own lg, so a larger default font cannot split them", () => {
    // In px, a 20 px default font would make the script see a wide screen while lg (64rem =
    // 1280 px) hides the inline crown: the Pusher would open no sheet and show no crown.
    expect(read('lib/chrono/feel.ts')).toContain("export const WIDE = '(min-width: 64rem)'")
  })
})
