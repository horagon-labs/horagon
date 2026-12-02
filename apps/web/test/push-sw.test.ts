// The ping worker (public/sw.js, docs/clutch-window.md 11.2), run in a fake `self` with node:vm:
// every push shows a notification inside waitUntil, a broken payload included; only a game path
// on this origin is ever opened; a replaced subscription is rotated; and the file has no fetch
// listener, no cache and no script import, so it cannot change how any page loads.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
// The keeper's push text (pure, no imports): the payload this worker really receives.
import {
  clutchPushText,
  OPEN_UNTIL_FINAL as KEEPER_OPEN_UNTIL_FINAL,
} from '../../keeper/src/clutch/text'
import { OPEN_UNTIL_FINAL } from '../lib/chrono/copy'

const SRC = readFileSync(join(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8')
const ORIGIN = 'https://www.horagon.xyz'

type Listener = (event: Record<string, unknown>) => void

function worker(clients: { url: string; focus: () => Promise<unknown> }[] = []) {
  const listeners = new Map<string, Listener>()
  const shown: { title: string; options: Record<string, unknown> }[] = []
  const opened: string[] = []
  const posted: { url: string; body: unknown }[] = []
  const made = {
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/new',
      keys: { p256dh: 'p'.repeat(87), auth: 'n'.repeat(22) },
    }),
  }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options })
      },
      pushManager: { subscribe: vi.fn(async () => made) },
    },
    clients: {
      matchAll: async () => clients,
      openWindow: async (url: string) => {
        opened.push(url)
      },
    },
  }
  const fetch = async (url: string, init: { body: string }) => {
    posted.push({ url, body: JSON.parse(init.body) })
    return { ok: true }
  }
  runInNewContext(SRC, { self, URL, fetch, JSON, console })
  const fire = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = []
    const fn = listeners.get(type)
    if (!fn) throw new Error(`no ${type} listener`)
    fn({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) })
    expect(waits).toHaveLength(1)
    await Promise.all(waits)
  }
  return { listeners, shown, opened, posted, fire, self }
}

const data = (value: unknown) => ({ json: () => value })

describe('push', () => {
  it('shows the keeper’s payload with the game path, the icon and no badge', async () => {
    const w = worker()
    await w.fire('push', {
      data: data({
        v: 1,
        title: 'MEM 101 · PHI 99 · Q4 3:12',
        body: 'Play-money pool just got deeper; open until our first read of the final.',
        path: '/game/nba-401910007',
        tag: 'clutch:nba-401910007',
      }),
    })
    expect(w.shown).toEqual([
      {
        title: 'MEM 101 · PHI 99 · Q4 3:12',
        options: {
          body: 'Play-money pool just got deeper; open until our first read of the final.',
          tag: 'clutch:nba-401910007',
          renotify: false,
          icon: '/icons/icon-192.png',
          data: { path: '/game/nba-401910007' },
        },
      },
    ])
  })

  it('falls back to / for a path that is not a game page on this origin', async () => {
    for (const path of [
      'https://evil.example/game/nba-1',
      '//evil.example',
      '/me',
      '/game/../x',
      'javascript:alert(1)',
      7,
    ]) {
      const w = worker()
      await w.fire('push', { data: data({ v: 1, title: 'T', body: 'B', path }) })
      expect((w.shown[0]?.options.data as { path: string } | undefined)?.path, String(path)).toBe(
        '/',
      )
    }
  })

  it('still shows a notification, inside waitUntil, for a broken or missing payload', async () => {
    for (const d of [
      null,
      { json: () => JSON.parse('{oops') },
      data({ v: 2, title: 'later version' }),
      data('text'),
    ]) {
      const w = worker()
      await w.fire('push', { data: d })
      expect(w.shown).toEqual([
        {
          title: 'Horagon',
          options: {
            body: 'A followed game is close.',
            tag: 'horagon',
            renotify: false,
            icon: '/icons/icon-192.png',
            data: { path: '/' },
          },
        },
      ])
    }
  })
})

describe('the keeper’s own payload', () => {
  it('promises the same words as the web', () => {
    expect(KEEPER_OPEN_UNTIL_FINAL).toBe(OPEN_UNTIL_FINAL)
  })

  for (const deposited of [true, false]) {
    it(`is shown as sent, deposited: ${deposited}`, async () => {
      const payload = clutchPushText({
        gameId: 'nba-401910007',
        away: 'MEM',
        home: 'PHI',
        awayScore: 101,
        homeScore: 99,
        period: 6,
        clockSecs: 59,
        deposited,
      })
      const w = worker()
      await w.fire('push', { data: data(JSON.parse(JSON.stringify(payload))) })
      expect(w.shown).toEqual([
        {
          title: 'MEM 101 · PHI 99 · 2OT 0:59',
          options: {
            body: payload.body,
            tag: 'clutch:nba-401910007',
            renotify: false,
            icon: '/icons/icon-192.png',
            data: { path: '/game/nba-401910007' },
          },
        },
      ])
      expect(payload.body).toContain(OPEN_UNTIL_FINAL)
    })
  }
})

describe('notificationclick', () => {
  const click = (path: unknown) => ({ notification: { close: vi.fn(), data: { path } } })

  it('focuses an open window on the same path, else opens one on this origin', async () => {
    const focus = vi.fn(async () => undefined)
    const open = worker([{ url: `${ORIGIN}/game/nba-401910007`, focus }])
    const e = click('/game/nba-401910007')
    await open.fire('notificationclick', e)
    expect(e.notification.close).toHaveBeenCalled()
    expect(focus).toHaveBeenCalled()
    expect(open.opened).toEqual([])
    const fresh = worker([{ url: `${ORIGIN}/`, focus }])
    await fresh.fire('notificationclick', click('/game/nba-401910007'))
    expect(fresh.opened).toEqual([`${ORIGIN}/game/nba-401910007`])
  })

  it('never opens a foreign origin', async () => {
    for (const path of ['https://evil.example/', '//evil.example/game/nba-1', null]) {
      const w = worker()
      await w.fire('notificationclick', click(path))
      expect(w.opened).toEqual([`${ORIGIN}/`])
    }
  })
})

describe('pushsubscriptionchange', () => {
  it('subscribes again with the old key and posts /push/rotate with the old pair', async () => {
    const w = worker()
    const key = new Uint8Array([4, 1, 2])
    await w.fire('pushsubscriptionchange', {
      oldSubscription: {
        options: { applicationServerKey: key },
        toJSON: () => ({
          endpoint: 'https://fcm.googleapis.com/fcm/send/old',
          keys: { p256dh: 'x'.repeat(87), auth: 'o'.repeat(22) },
        }),
      },
    })
    expect(w.self.registration.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: key,
    })
    expect(w.posted).toEqual([
      {
        url: '/api/v1/push/rotate',
        body: {
          old: { endpoint: 'https://fcm.googleapis.com/fcm/send/old', auth: 'o'.repeat(22) },
          endpoint: 'https://fcm.googleapis.com/fcm/send/new',
          keys: { p256dh: 'p'.repeat(87), auth: 'n'.repeat(22) },
        },
      },
    ])
  })
})

describe('what the worker never does', () => {
  it('has no fetch listener, no cache, no script import and no takeover', () => {
    const w = worker()
    expect([...w.listeners.keys()].sort()).toEqual([
      'notificationclick',
      'push',
      'pushsubscriptionchange',
    ])
    for (const banned of [
      'caches',
      'importScripts',
      'skipWaiting',
      'clients.claim',
      'innerHTML',
      "'fetch'",
    ]) {
      expect(SRC, banned).not.toContain(banned)
    }
  })
})
