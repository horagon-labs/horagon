// `next start` on this machine for the gates (size --html, Lighthouse, e2e), from the production
// build in apps/web/.next. The server gets a clean environment: the system variables a process
// needs, plus local stand-ins that hold no secret. Nothing listens on the database or RPC ports
// below, so every API read fails at once and each page renders its no-data first frame; the
// browser's own API calls are answered by the e2e mocks. No key, no sponsor, no remote host.
//
// As a command: `node scripts/lib/serve.mjs [--port 3100]` serves until it is stopped.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_PORT = 3100

/** The variables a child process needs to run at all, on Windows and on POSIX. */
const SYSTEM_KEYS = [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'windir',
  'ComSpec',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
]

/**
 * The server's whole environment: no variable of the caller's shell beyond SYSTEM_KEYS. With
 * `upstream` (the first-screen e2e, test/e2e/upstream.mjs) the first frames read API v1 from that
 * loopback origin, and with `now` the server's clock starts there (test/e2e/fixed-clock.mjs).
 */
export function serverEnv(port, base = process.env, { upstream, now } = {}) {
  const env = {}
  for (const k of SYSTEM_KEYS) if (base[k] !== undefined) env[k] = base[k]
  const clock = pathToFileURL(join(WEB_DIR, 'test', 'e2e', 'fixed-clock.mjs')).href
  return {
    ...(upstream ? { HORAGON_LOCAL_UPSTREAM: upstream } : {}),
    ...(now ? { E2E_NOW: now, NODE_OPTIONS: `--import=${clock}` } : {}),
    ...env,
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    HORAGON_CLUSTER: 'devnet',
    // Port 9 (discard) on the loopback: nothing answers, so a read fails fast.
    HORAGON_RPC_URL: 'http://127.0.0.1:9',
    DATABASE_URL: 'postgres://e2e:e2e@127.0.0.1:9/e2e',
    IP_HASH_SALT: 'local-gates-only',
    HORAGON_PUBLIC_URL: `http://127.0.0.1:${port}`,
    HORAGON_VERSION: 'local-gates',
    // The API logs every failed read; the gates need none of it.
    LOG_LEVEL: 'silent',
  }
}

/**
 * Starts `next start` on 127.0.0.1:`port` and resolves once `ready` (default `/`) answers. The
 * first-screen e2e waits on /icon.svg instead, so no request warms `/`'s caches before it runs.
 */
export async function startServer({
  port = DEFAULT_PORT,
  timeoutMs = 60_000,
  upstream,
  now,
  ready = '/',
} = {}) {
  const require = createRequire(join(WEB_DIR, 'package.json'))
  const nextBin = require.resolve('next/dist/bin/next')
  const child = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: WEB_DIR,
    env: serverEnv(port, process.env, { upstream, now }),
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const url = `http://127.0.0.1:${port}`
  const stop = () =>
    new Promise((done) => {
      if (child.exitCode !== null) return done()
      child.once('exit', () => done())
      child.kill()
    })
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`next start exited with ${child.exitCode}`)
    try {
      await fetch(`${url}${ready}`, { signal: AbortSignal.timeout(5_000) })
      return { url, stop }
    } catch {
      await new Promise((r) => setTimeout(r, 300))
    }
  }
  await stop()
  throw new Error(`next start did not answer within ${timeoutMs} ms`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port')
  const port = i > 0 ? Number(process.argv[i + 1]) : DEFAULT_PORT
  const { url, stop } = await startServer({ port })
  console.log(`serving the production build at ${url}`)
  const quit = () => stop().then(() => process.exit(0))
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
}
