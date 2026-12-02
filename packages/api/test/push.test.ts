// The /push/* routes (docs/clutch-window.md 9.3): gates, the flow, auth, limits, privacy.
import { getPushSubscription, rateLimitTake, setFlag } from '@horagon/db'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { vapidPublicKeyFrom } from '../src/config'
import { endpointHash, ipBucket, PUSH_MAX_ROWS, sameSecret } from '../src/push'
import { makeEnv, type TestEnv } from './helpers'

const VAPID = `B${'x'.repeat(86)}`
const P256 = `B${'A'.repeat(86)}`
const AUTH = 'abcdefghijklmnopqrstuv'
const OTHER_AUTH = 'zyxwvutsrqponmlkjihgfe'
const endpoint = (n: number | string) => `https://fcm.googleapis.com/fcm/send/device-${n}`

let env: TestEnv
let app: ReturnType<typeof createApp>
/** Each test gets its own client address, so the IP buckets of one never reach another. */
let ipSeq = 0
let ip = ''

beforeAll(async () => {
  env = await makeEnv()
})
afterAll(async () => {
  await env.h.close()
})
beforeEach(async () => {
  await env.h.db.execute(`truncate table push_subscriptions, rate_limits, flags`)
  await setFlag(env.h.db, 'FLAG_CLUTCH', true, 'ops')
  app = createApp({ ...env.deps, vapidPublicKey: VAPID })
  env.logs.length = 0
  ipSeq++
  ip = `203.0.113.${ipSeq}`
})

function post(path: string, body: unknown, from = ip, a = app) {
  return a.request(`/api/v1/push${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': from },
    body: JSON.stringify(body),
  })
}
const subscribe = (n: number | string, teams = ['MEM', 'PHI'], from = ip, a = app) =>
  post('/subscribe', { endpoint: endpoint(n), keys: { p256dh: P256, auth: AUTH }, teams }, from, a)

describe('gates', () => {
  const gated: Array<[string, () => Response | Promise<Response>]> = [
    ['key', () => app.request('/api/v1/push/key')],
    ['subscribe', () => subscribe(1)],
    ['teams', () => post('/teams', { endpoint: endpoint(1), auth: AUTH, teams: ['MEM'] })],
    [
      'rotate',
      () =>
        post('/rotate', {
          old: { endpoint: endpoint(1), auth: AUTH },
          endpoint: endpoint(2),
          keys: { p256dh: P256, auth: AUTH },
        }),
    ],
  ]

  it.each(gated)('%s is 404 while FLAG_CLUTCH is off', async (_name, call) => {
    await setFlag(env.h.db, 'FLAG_CLUTCH', false, 'ops')
    const res = await call()
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: 'NOT_FOUND' })
  })

  it.each(gated)('%s is 404 without a VAPID key', async (_name, call) => {
    app = createApp(env.deps)
    const res = await call()
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({
      code: 'NOT_FOUND',
      detail: 'Pings are not set up on this server',
    })
  })

  it('unsubscribe still works with the flag off, no VAPID key and the IP bucket empty', async () => {
    expect((await subscribe(1)).status).toBe(200)
    // Empty this client's IP bucket, then turn the flag off and drop the VAPID key.
    for (let i = 0; i < 20; i++) await subscribe(`drain-${i}`)
    expect((await subscribe('drain-last')).status).toBe(429)
    await setFlag(env.h.db, 'FLAG_CLUTCH', false, 'ops')
    const bare = createApp(env.deps)
    const res = await post('/unsubscribe', { endpoint: endpoint(1), auth: AUTH }, ip, bare)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: true })
  })

  it('the key route answers the configured VAPID public key', async () => {
    const res = await app.request('/api/v1/push/key')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ publicKey: VAPID })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})

describe('the flow', () => {
  it('subscribe, teams, rotate, unsubscribe, unsubscribe again', async () => {
    let res = await subscribe(1, ['PHI', 'MEM', 'PHI'])
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ teams: ['PHI', 'MEM'] })
    expect(res.headers.get('cache-control')).toBe('no-store')
    const stored = await getPushSubscription(env.h.db, await endpointHash(endpoint(1)))
    expect(stored).toMatchObject({ endpoint: endpoint(1), p256dh: P256, auth: AUTH })

    res = await post('/teams', { endpoint: endpoint(1), auth: AUTH, teams: ['BOS'] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ teams: ['BOS'] })

    res = await post('/rotate', {
      old: { endpoint: endpoint(1), auth: AUTH },
      endpoint: endpoint(2),
      keys: { p256dh: P256, auth: OTHER_AUTH },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ teams: ['BOS'] })
    expect(await getPushSubscription(env.h.db, await endpointHash(endpoint(1)))).toBeNull()

    res = await post('/unsubscribe', { endpoint: endpoint(2), auth: OTHER_AUTH })
    expect(await res.json()).toEqual({ removed: true })
    res = await post('/unsubscribe', { endpoint: endpoint(2), auth: OTHER_AUTH })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: false })
  })

  it('a subscribe for a known endpoint replaces its keys and teams', async () => {
    await subscribe(1, ['MEM'])
    const res = await post('/subscribe', {
      endpoint: endpoint(1),
      keys: { p256dh: P256, auth: OTHER_AUTH },
      teams: ['LAL'],
    })
    expect(await res.json()).toEqual({ teams: ['LAL'] })
    const row = await getPushSubscription(env.h.db, await endpointHash(endpoint(1)))
    expect(row?.auth).toBe(OTHER_AUTH)
  })

  it('a rotate the worker already made answers 200 again to the page, with the new auth only', async () => {
    await subscribe(1, ['MEM'])
    const rotate = (auth: string) =>
      post('/rotate', {
        old: { endpoint: endpoint(1), auth: AUTH },
        endpoint: endpoint(2),
        keys: { p256dh: P256, auth },
      })
    // The service worker's pushsubscriptionchange.
    expect((await rotate(OTHER_AUTH)).status).toBe(200)
    // The page's reconcile, from its stale mirror: the same rotate, not a 404.
    const again = await rotate(OTHER_AUTH)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ teams: ['MEM'] })
    // Someone without the new subscription's secret learns nothing.
    expect((await rotate(AUTH)).status).toBe(404)
    expect(await getPushSubscription(env.h.db, await endpointHash(endpoint(2)))).toMatchObject({
      auth: OTHER_AUTH,
    })
  })

  it('a wrong auth gives 404 for teams and rotate, and removes nothing', async () => {
    await subscribe(1)
    let res = await post('/teams', { endpoint: endpoint(1), auth: OTHER_AUTH, teams: ['BOS'] })
    expect(res.status).toBe(404)
    res = await post('/rotate', {
      old: { endpoint: endpoint(1), auth: OTHER_AUTH },
      endpoint: endpoint(2),
      keys: { p256dh: P256, auth: AUTH },
    })
    expect(res.status).toBe(404)
    res = await post('/unsubscribe', { endpoint: endpoint(1), auth: OTHER_AUTH })
    expect(await res.json()).toEqual({ removed: false })
    expect(await getPushSubscription(env.h.db, await endpointHash(endpoint(1)))).not.toBeNull()
    res = await post('/teams', { endpoint: endpoint(9), auth: AUTH, teams: ['BOS'] })
    expect(res.status).toBe(404)
  })
})

describe('input', () => {
  it('an unknown push host gives 400', async () => {
    const res = await post('/subscribe', {
      endpoint: 'https://evil.example/fcm/send/x',
      keys: { p256dh: P256, auth: AUTH },
      teams: ['MEM'],
    })
    expect(res.status).toBe(400)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('an extra field gives 400', async () => {
    const res = await post('/subscribe', {
      endpoint: endpoint(1),
      keys: { p256dh: P256, auth: AUTH },
      teams: ['MEM'],
      userAgent: 'x',
    })
    expect(res.status).toBe(400)
  })

  it('text/plain gives 415', async () => {
    const res = await app.request('/api/v1/push/unsubscribe', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ endpoint: endpoint(1), auth: AUTH }),
    })
    expect(res.status).toBe(415)
  })

  it('a cross-origin preflight for a JSON POST is not allowed', async () => {
    const res = await app.request('/api/v1/push/subscribe', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://other.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    })
    expect(res.headers.get('access-control-allow-methods') ?? '').not.toMatch(/POST/)
  })

  it('a body over 4 KB gives 413', async () => {
    const res = await app.request('/api/v1/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ endpoint: endpoint(1), pad: 'x'.repeat(5_000) }),
    })
    expect(res.status).toBe(413)
  })
})

describe('limits', () => {
  it('the 21st request in an hour from one address gives 429 with retry-after', async () => {
    for (let n = 1; n <= 20; n++) expect((await subscribe(`ip-${n}`)).status).toBe(200)
    const res = await subscribe('ip-21')
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('two IPv6 addresses in one /64 share a bucket', async () => {
    for (let n = 1; n <= 20; n++) {
      expect((await subscribe(`v6-${n}`, ['MEM'], `2001:db8:abcd:12::${n}`)).status).toBe(200)
    }
    expect((await subscribe('v6-21', ['MEM'], '2001:db8:abcd:12:ffff::1')).status).toBe(429)
    expect((await subscribe('v6-22', ['MEM'], '2001:db8:abcd:13::1')).status).toBe(200)
  })

  it('the 11th change of one endpoint in an hour gives 429', async () => {
    for (let n = 1; n <= 10; n++) {
      expect((await subscribe(1, ['MEM'], `198.51.100.${n}`)).status).toBe(200)
    }
    expect((await subscribe(1, ['MEM'], '198.51.100.99')).status).toBe(429)
  })

  it('the 501st new endpoint in an hour gives 429; a known one still subscribes', async () => {
    await subscribe('known')
    await rateLimitTake(env.h.db, 'push:new', {
      cost: 499,
      capacity: 500,
      refillPerSec: 500 / 3600,
    })
    const res = await subscribe('new-1', ['MEM'], '192.0.2.77')
    expect(res.status).toBe(429)
    expect((await subscribe('known', ['BOS'], '192.0.2.78')).status).toBe(200)
  })

  it('50,000 rows give 503 for a new endpoint, and a known one still subscribes', async () => {
    await subscribe('known')
    await env.h.db.execute(`
      insert into push_subscriptions (endpoint, endpoint_hash, p256dh, auth, teams)
      select 'https://fcm.googleapis.com/fcm/send/bulk-' || i,
             md5(i::text) || md5('x' || i::text),
             repeat('B', 87), repeat('a', 22), '{MEM}'
      from generate_series(1, ${PUSH_MAX_ROWS - 1}) as i`)
    const res = await subscribe('one-too-many', ['MEM'], '192.0.2.90')
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ reason: 'PUSH_FULL' })
    expect((await subscribe('known', ['BOS'], '192.0.2.91')).status).toBe(200)
  })
})

describe('privacy', () => {
  it('logs never hold the endpoint or the keys', async () => {
    await subscribe('secret-device')
    await post('/teams', { endpoint: endpoint('secret-device'), auth: AUTH, teams: ['BOS'] })
    await post('/unsubscribe', { endpoint: endpoint('secret-device'), auth: AUTH })
    await subscribe('secret-device', ['MEM'], '2001:db8::1')
    const text = env.logs.join('\n')
    expect(env.logs.length).toBeGreaterThan(0)
    expect(text).not.toContain('secret-device')
    expect(text).not.toContain('fcm.googleapis.com')
    expect(text).not.toContain(AUTH)
    expect(text).not.toContain(P256)
    expect(text).not.toContain('2001:db8')
  })
})

describe('helpers', () => {
  it('ipBucket keeps IPv4 and cuts IPv6 to its /64', () => {
    expect(ipBucket('203.0.113.9')).toBe('203.0.113.9')
    expect(ipBucket('::ffff:203.0.113.9')).toBe('203.0.113.9')
    expect(ipBucket('2001:db8:abcd:12::1')).toBe('2001:db8:abcd:12::/64')
    expect(ipBucket('2001:0DB8:ABCD:0012:1:2:3:4')).toBe('2001:db8:abcd:12::/64')
    expect(ipBucket('[2001:db8::1%eth0]')).toBe('2001:db8:0:0::/64')
    expect(ipBucket('::1')).toBe('0:0:0:0::/64')
    expect(ipBucket('unknown')).toBe('unknown')
  })

  it('sameSecret compares by value', async () => {
    expect(await sameSecret(AUTH, AUTH)).toBe(true)
    expect(await sameSecret(AUTH, OTHER_AUTH)).toBe(false)
    expect(await sameSecret(AUTH, `${AUTH}x`)).toBe(false)
  })

  it('VAPID_PUBLIC_KEY: unset or malformed turns pings off, by name only', () => {
    const warned: unknown[] = []
    const log = { warn: (...a: unknown[]) => void warned.push(a) }
    expect(vapidPublicKeyFrom({}, log)).toBeUndefined()
    expect(vapidPublicKeyFrom({ VAPID_PUBLIC_KEY: ` ${VAPID} ` }, log)).toBe(VAPID)
    expect(vapidPublicKeyFrom({ VAPID_PUBLIC_KEY: 'not-a-key' }, log)).toBeUndefined()
    expect(JSON.stringify(warned)).not.toContain('not-a-key')
    expect(warned).toHaveLength(1)
  })
})
