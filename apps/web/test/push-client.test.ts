// The ping switch's network half (lib/push/client.ts, docs/clutch-window.md 11.1) against a fake
// service worker container and a fake fetch: the key read once, the worker registered only on
// turning on, the bodies the push routes take, the browser's subscription dropped on turning off
// whatever the server answers, and the reconcile on a changed endpoint or key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  keyBytes,
  pushKey,
  reconcile,
  resetPushKey,
  turnOff,
  turnOn,
  updateTeams,
} from '../lib/push/client'
import type { PushMirror } from '../lib/push/state'

const KEY = `B${'A'.repeat(85)}Q`
const AUTH = 'c'.repeat(22)
const P256 = `B${'d'.repeat(86)}`
const EP = 'https://fcm.googleapis.com/fcm/send/one'
const MIRROR: PushMirror = { endpoint: EP, auth: AUTH, key: KEY }

interface Seen {
  url: string
  method: string
  body: unknown
}

function fakeSub(endpoint = EP) {
  return {
    endpoint,
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { p256dh: P256, auth: AUTH } }),
  }
}

function setup(
  answers: Record<
    string,
    { status: number; body?: unknown; headers?: Record<string, string> }
  > = {},
  current: ReturnType<typeof fakeSub> | null = null,
) {
  const seen: Seen[] = []
  let sub = current
  const made = fakeSub('https://fcm.googleapis.com/fcm/send/two')
  const pushManager = {
    getSubscription: vi.fn(async () => sub),
    subscribe: vi.fn(async () => {
      sub = made
      return made
    }),
  }
  const reg = { pushManager, showNotification: vi.fn(async () => undefined) }
  const sw = {
    register: vi.fn(async () => reg),
    ready: Promise.resolve(reg),
    getRegistration: vi.fn(async () => (current === null && sub === null ? reg : reg)),
  }
  vi.stubGlobal('navigator', { serviceWorker: sw })
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    seen.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    })
    const route = url.replace('/api/v1/push/', '')
    const a = answers[route] ?? {
      status: 200,
      body: route === 'key' ? { publicKey: KEY } : { teams: ['MEM'] },
    }
    if (a.status === -1) throw new TypeError('Failed to fetch')
    return new Response(a.body === undefined ? '{}' : JSON.stringify(a.body), {
      status: a.status,
      headers: a.headers,
    })
  })
  return { seen, sw, reg, pushManager, made }
}

beforeEach(() => resetPushKey())
afterEach(() => vi.unstubAllGlobals())

describe('the VAPID key', () => {
  it('is read once per page from this origin', async () => {
    const f = setup()
    expect(await pushKey()).toBe(KEY)
    expect(await pushKey()).toBe(KEY)
    expect(f.seen.map((s) => s.url)).toEqual(['/api/v1/push/key'])
  })

  it('is null when pings are not set up (404); a 5xx rejects and is asked again next time', async () => {
    const off = setup({ key: { status: 404, body: { code: 'NOT_FOUND' } } })
    expect(await pushKey()).toBeNull()
    expect(await pushKey()).toBeNull()
    expect(off.seen).toHaveLength(1)
    resetPushKey()
    const down = setup({ key: { status: 503 } })
    await expect(pushKey()).rejects.toThrow()
    await expect(pushKey()).rejects.toThrow()
    expect(down.seen).toHaveLength(2)
    resetPushKey()
    setup({ key: { status: -1 } })
    await expect(pushKey()).rejects.toThrow()
  })

  it('refuses a key of the wrong shape', async () => {
    setup({ key: { status: 200, body: { publicKey: 'short' } } })
    await expect(pushKey()).rejects.toThrow()
  })

  it('decodes base64url to the 65 bytes of a P-256 point', () => {
    const bytes = keyBytes(`B${'A'.repeat(85)}Q`)
    expect(bytes).toHaveLength(65)
    expect(bytes[0]).toBe(0x04)
  })
})

describe('turning on', () => {
  it('registers /sw.js for the site, subscribes, posts the subscription and shows one sample', async () => {
    const f = setup()
    const r = await turnOn(
      ['MEM', 'PHI'],
      KEY,
      'Pings on for MEM, PHI. This is what one looks like.',
    )
    expect(f.sw.register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
    expect(f.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(KEY),
    })
    expect(f.seen).toEqual([
      {
        url: '/api/v1/push/subscribe',
        method: 'POST',
        body: {
          endpoint: f.made.endpoint,
          keys: { p256dh: P256, auth: AUTH },
          teams: ['MEM', 'PHI'],
        },
      },
    ])
    expect(r.answer).toEqual({ kind: 'ok', teams: ['MEM'] })
    expect(r.mirror).toEqual({ endpoint: f.made.endpoint, auth: AUTH, key: KEY, teams: ['MEM'] })
    expect(f.reg.showNotification).toHaveBeenCalledWith('Horagon', {
      body: 'Pings on for MEM, PHI. This is what one looks like.',
      icon: '/icons/icon-192.png',
      tag: 'pings-on',
    })
  })

  it('drops a subscription made with another VAPID key before subscribing, keeps one with this key', async () => {
    const stale = Object.assign(fakeSub(), {
      options: { applicationServerKey: keyBytes(`B${'C'.repeat(85)}Q`).buffer },
    })
    const f = setup({}, stale)
    expect((await turnOn(['MEM'], KEY, 's')).answer.kind).toBe('ok')
    expect(stale.unsubscribe).toHaveBeenCalledTimes(1)
    expect(f.pushManager.subscribe).toHaveBeenCalledTimes(1)
    const same = Object.assign(fakeSub(), {
      options: { applicationServerKey: keyBytes(KEY).buffer },
    })
    setup({}, same)
    expect((await turnOn(['MEM'], KEY, 's')).answer.kind).toBe('ok')
    expect(same.unsubscribe).not.toHaveBeenCalled()
  })

  it('maps 429, 503 PUSH_FULL and a failure, and leaves no browser subscription behind', async () => {
    const rate = setup({ subscribe: { status: 429, headers: { 'retry-after': '120' }, body: {} } })
    const r1 = await turnOn(['MEM'], KEY, 's')
    expect(r1.answer).toEqual({ kind: 'rate', retryAfter: 120 })
    expect(r1.mirror).toBeNull()
    expect(rate.made.unsubscribe).toHaveBeenCalled()
    const full = setup({
      subscribe: { status: 503, body: { code: 'RATE_LIMITED', reason: 'PUSH_FULL' } },
    })
    expect((await turnOn(['MEM'], KEY, 's')).answer).toEqual({ kind: 'full' })
    expect(full.reg.showNotification).not.toHaveBeenCalled()
    setup({ subscribe: { status: -1 } })
    expect((await turnOn(['MEM'], KEY, 's')).answer).toEqual({ kind: 'error' })
  })
})

describe('turning off and changing teams', () => {
  it('drops the browser subscription even when the server answers 429 or is unreachable', async () => {
    for (const status of [429, 500, -1]) {
      const sub = fakeSub()
      const f = setup({ unsubscribe: { status, headers: { 'retry-after': '60' } } }, sub)
      await turnOff(MIRROR)
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1)
      expect(f.seen.at(-1)).toEqual({
        url: '/api/v1/push/unsubscribe',
        method: 'POST',
        body: { endpoint: EP, auth: AUTH },
      })
      expect(f.sw.register).not.toHaveBeenCalled()
    }
  })

  it('posts the teams with the endpoint and auth', async () => {
    const f = setup()
    expect(await updateTeams(MIRROR, ['MEM', 'TOR'])).toEqual({ kind: 'ok', teams: ['MEM'] })
    expect(f.seen[0]).toEqual({
      url: '/api/v1/push/teams',
      method: 'POST',
      body: { endpoint: EP, auth: AUTH, teams: ['MEM', 'TOR'] },
    })
    setup({ teams: { status: 404 } })
    expect(await updateTeams(MIRROR, ['MEM'])).toEqual({ kind: 'unknown' })
  })
})

describe('the reconcile (11.1 step 5)', () => {
  it('keeps a mirror that matches the browser', async () => {
    const f = setup({}, fakeSub())
    expect(await reconcile(MIRROR, KEY)).toBe(MIRROR)
    expect(f.seen).toEqual([])
  })

  it('no subscription while the mirror says on: off, and the server forgets it', async () => {
    const f = setup({}, null)
    expect(await reconcile(MIRROR, KEY)).toBeNull()
    expect(f.seen[0]?.url).toBe('/api/v1/push/unsubscribe')
  })

  it('another endpoint: rotate from the mirror’s pair to the browser’s', async () => {
    const f = setup({}, fakeSub('https://fcm.googleapis.com/fcm/send/moved'))
    const kept = await reconcile(MIRROR, KEY)
    expect(kept).toEqual({
      endpoint: 'https://fcm.googleapis.com/fcm/send/moved',
      auth: AUTH,
      key: KEY,
      teams: ['MEM'],
    })
    expect(f.seen[0]).toEqual({
      url: '/api/v1/push/rotate',
      method: 'POST',
      body: {
        old: { endpoint: EP, auth: AUTH },
        endpoint: 'https://fcm.googleapis.com/fcm/send/moved',
        keys: { p256dh: P256, auth: AUTH },
      },
    })
  })

  it('a new VAPID key: the old subscription goes, a new one is made and rotated', async () => {
    const old = fakeSub()
    const f = setup({}, old)
    const next = `B${'C'.repeat(85)}Q`
    const kept = await reconcile(MIRROR, next)
    expect(old.unsubscribe).toHaveBeenCalled()
    expect(f.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(next),
    })
    expect(kept).toEqual({ endpoint: f.made.endpoint, auth: AUTH, key: next, teams: ['MEM'] })
    expect(f.seen[0]?.url).toBe('/api/v1/push/rotate')
  })

  it('a rotate the server cannot place right now keeps the mirror for next time', async () => {
    setup(
      { rotate: { status: 429, headers: { 'retry-after': '60' } } },
      fakeSub('https://fcm.googleapis.com/fcm/send/moved'),
    )
    expect(await reconcile(MIRROR, KEY)).toBe(MIRROR)
  })
})
