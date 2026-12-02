// Horagon's service worker (docs/clutch-window.md 11.2): it shows the pings for followed games,
// and nothing else. No fetch handler, no cache and no script import, so it can never change how a
// page or the API loads. It registers only when a person turns pings on (lib/push/client.ts).
// A push always shows a notification, even a broken one: Safari revokes a subscription after a
// silent push. The payload's words are only ever notification text, never HTML or a URL; the
// path must be a game page on this origin, or the ping opens the front page.
const GAME_PATH = /^\/game\/[a-z]{2,8}-[A-Za-z0-9]{1,16}$/
const ICON = '/icons/icon-192.png'
const FALLBACK = { title: 'Horagon', body: 'A followed game is close.', path: '/', tag: 'horagon' }

const text = (v, max) => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null)

function readPing(data) {
  try {
    const p = data ? data.json() : null
    if (p?.v !== 1) return FALLBACK
    const path = typeof p.path === 'string' && GAME_PATH.test(p.path) ? p.path : '/'
    return {
      title: text(p.title, 120) || FALLBACK.title,
      body: text(p.body, 240) || FALLBACK.body,
      path,
      tag: text(p.tag, 64) || path,
    }
  } catch {
    return FALLBACK
  }
}

self.addEventListener('push', (event) => {
  const ping = readPing(event.data)
  event.waitUntil(
    self.registration.showNotification(ping.title, {
      body: ping.body,
      tag: ping.tag,
      renotify: false,
      icon: ICON,
      data: { path: ping.path },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const raw = event.notification.data?.path
  const path = typeof raw === 'string' && GAME_PATH.test(raw) ? raw : '/'
  const target = new URL(path, self.location.origin)
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        const at = new URL(c.url)
        if (at.origin === target.origin && at.pathname === target.pathname && 'focus' in c) {
          return c.focus()
        }
      }
      return self.clients.openWindow(target.href)
    }),
  )
})

// The browser replaced the subscription: subscribe again with the same key and tell the server,
// best effort. The panel's reconcile covers anything this misses.
self.addEventListener('pushsubscriptionchange', (event) => {
  const old = event.oldSubscription
  if (!old?.options?.applicationServerKey) return
  const before = old.toJSON()
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey })
      .then((sub) => {
        const now = sub.toJSON()
        return fetch('/api/v1/push/rotate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            old: { endpoint: before.endpoint, auth: before.keys?.auth },
            endpoint: now.endpoint,
            keys: now.keys,
          }),
        })
      })
      .catch(() => undefined),
  )
})
