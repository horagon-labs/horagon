// Runs in the browser before the app's own modules, on every route. zod probes `Function('')`
// when the SDK builds its object schemas, to compile faster parsers; the page's CSP has no
// 'unsafe-eval' (lib/csp.ts), so the probe would only log a violation on every page load. zod
// keeps its config on one shared global, read when zod loads and again when each schema is built,
// so setting `jitless` there first turns the probe off for every module that later parses with
// zod (lib/api.ts, the signer, /study), in whatever order they load, without loading zod here:
// `/` no longer ships zod at all (S3). test/csp.test.ts loads the real zod after this file and
// checks that it took the setting and never called Function.
const shared = globalThis as typeof globalThis & { __zod_globalConfig?: { jitless?: boolean } }
shared.__zod_globalConfig = Object.assign(shared.__zod_globalConfig ?? {}, { jitless: true })
