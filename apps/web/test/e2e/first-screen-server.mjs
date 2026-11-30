// The first-screen e2e's server (first screen v2 S9): the local upstream on `port + 90`
// (test/e2e/upstream.mjs) and the production build under `next start` on `port`, its first frames
// reading that upstream on the loopback, its clock at E2E_NOW. Ready on /icon.svg, so nothing warms
// `/` before the spec's first, slow, request. `node test/e2e/first-screen-server.mjs --port 3101`.
import { startServer } from '../../scripts/lib/serve.mjs'
import { E2E_NOW, startUpstream } from './upstream.mjs'

const i = process.argv.indexOf('--port')
const port = i > 0 ? Number(process.argv[i + 1]) : 3101
const upstream = await startUpstream({ port: port + 90 })
const server = await startServer({ port, upstream: upstream.url, now: E2E_NOW, ready: '/icon.svg' })
console.log(`first-screen server at ${server.url}, upstream at ${upstream.url}`)
const quit = () => Promise.all([server.stop(), upstream.stop()]).then(() => process.exit(0))
process.on('SIGINT', quit)
process.on('SIGTERM', quit)
