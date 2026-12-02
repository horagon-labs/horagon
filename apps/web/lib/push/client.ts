// The ping switch's network half (docs/clutch-window.md 11.1), loaded with import() when the
// "Follow teams" panel opens, never with the first paint of `/`: the VAPID key, the service
// worker's registration (only when a person turns pings on, never on page load), the browser's
// subscription and the same-origin push routes (packages/api/src/push.ts). Guards written by hand,
// no zod and nothing from @horagon/sdk. The routes answer only on this origin, so the base is
// fixed: a NEXT_PUBLIC_API_BASE on another origin is not supported for push.
import type { PushAnswer, PushMirror } from './state'

export type { PushAnswer }

const BASE = '/api/v1/push'
const KEY_RE = /^[A-Za-z0-9_-]{86,88}$/
const TEAM_RE = /^[A-Z]{2,5}$/

let keyRead: Promise<string | null> | null = null

/**
 * GET /push/key once per page: the key, or null when pings are not set up here (404). Any other
 * failure (offline, 5xx, a bad body) rejects and is not cached, so the next opening of the panel
 * asks again.
 */
export function pushKey(): Promise<string | null> {
  keyRead ??= (async () => {
    try {
      const res = await fetch(`${BASE}/key`, { cache: 'no-store' })
      if (res.status === 404) return null
      const body: unknown = res.ok ? await res.json() : null
      const key = (body as { publicKey?: unknown } | null)?.publicKey
      if (typeof key === 'string' && KEY_RE.test(key)) return key
      throw new Error('push key')
    } catch (err) {
      keyRead = null
      throw err
    }
  })()
  return keyRead
}

/** For tests: forget the cached key. */
export function resetPushKey(): void {
  keyRead = null
}

/** The base64url VAPID key as the bytes pushManager.subscribe takes. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = key.replaceAll('-', '+').replaceAll('_', '/')
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

const isTeams = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((t) => typeof t === 'string' && TEAM_RE.test(t))

async function post(route: string, body: unknown): Promise<PushAnswer> {
  let res: Response
  try {
    res = await fetch(`${BASE}/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
  } catch {
    return { kind: 'error' }
  }
  const data: unknown = await res.json().catch(() => null)
  const rec = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after'))
    return { kind: 'rate', retryAfter: Number.isFinite(after) && after > 0 ? after : 60 }
  }
  if (res.status === 503 && rec.reason === 'PUSH_FULL') return { kind: 'full' }
  if (res.status === 404) return { kind: 'unknown' }
  if (!res.ok) return { kind: 'error' }
  if (isTeams(rec.teams)) return { kind: 'ok', teams: rec.teams }
  if (typeof rec.removed === 'boolean') return { kind: 'removed', removed: rec.removed }
  return { kind: 'error' }
}

/** The subscription's endpoint and keys, as the routes take them. */
function parts(sub: PushSubscription): { endpoint: string; p256dh: string; auth: string } | null {
  const j = sub.toJSON()
  const p256dh = j.keys?.p256dh
  const auth = j.keys?.auth
  return j.endpoint && p256dh && auth ? { endpoint: j.endpoint, p256dh, auth } : null
}

/** The worker's registration for the whole site, made here and only here. */
async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  // pushManager.subscribe needs an active worker: `ready` waits for it.
  return navigator.serviceWorker.ready
}

/** The registration already made, without making one. */
async function existing(): Promise<ServiceWorkerRegistration | null> {
  try {
    return (await navigator.serviceWorker.getRegistration('/')) ?? null
  } catch {
    return null
  }
}

/** Whether `held` (a subscription's applicationServerKey) is the key `want`. */
export function sameKey(held: ArrayBuffer | null | undefined, want: Uint8Array): boolean {
  if (!held || held.byteLength !== want.length) return false
  const a = new Uint8Array(held)
  return a.every((b, i) => b === want[i])
}

async function subscribe(
  reg: ServiceWorkerRegistration,
  key: string,
): Promise<PushSubscription | null> {
  const bytes = keyBytes(key)
  try {
    // A subscription made with another key (a VAPID rotation, a mirror lost to blocked storage)
    // makes subscribe() throw InvalidStateError: it goes first.
    const old = await reg.pushManager.getSubscription()
    if (old && !sameKey(old.options?.applicationServerKey, bytes)) await old.unsubscribe()
    return await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes })
  } catch {
    return null
  }
}

export interface OnResult {
  answer: PushAnswer
  mirror: PushMirror | null
}

/**
 * Turns pings on once the permission is granted: registers the worker, subscribes, POST
 * /push/subscribe, then one local notification that shows what a ping looks like. A refusal
 * leaves no browser subscription behind.
 */
export async function turnOn(teams: string[], key: string, sample: string): Promise<OnResult> {
  let reg: ServiceWorkerRegistration
  try {
    reg = await registration()
  } catch {
    return { answer: { kind: 'error' }, mirror: null }
  }
  const sub = await subscribe(reg, key)
  const p = sub ? parts(sub) : null
  if (!sub || !p) return { answer: { kind: 'error' }, mirror: null }
  const answer = await post('subscribe', {
    endpoint: p.endpoint,
    keys: { p256dh: p.p256dh, auth: p.auth },
    teams,
  })
  if (answer.kind !== 'ok') {
    await sub.unsubscribe().catch(() => false)
    return { answer, mirror: null }
  }
  try {
    await reg.showNotification('Horagon', {
      body: sample,
      icon: '/icons/icon-192.png',
      tag: 'pings-on',
    })
  } catch {
    // The proof is a courtesy: the subscription stands without it.
  }
  return { answer, mirror: { endpoint: p.endpoint, auth: p.auth, key, teams: answer.teams } }
}

/** A follow change while on: POST /push/teams. */
export function updateTeams(mirror: PushMirror, teams: string[]): Promise<PushAnswer> {
  return post('teams', { endpoint: mirror.endpoint, auth: mirror.auth, teams })
}

/**
 * Turns pings off. The browser's own subscription always goes, whatever the server answers; then
 * POST /push/unsubscribe, best effort, with the mirror's endpoint and auth.
 */
export async function turnOff(mirror: PushMirror | null): Promise<void> {
  const reg = await existing()
  const sub = await reg?.pushManager.getSubscription().catch(() => null)
  await sub?.unsubscribe().catch(() => false)
  if (mirror) await post('unsubscribe', { endpoint: mirror.endpoint, auth: mirror.auth })
}

/**
 * The panel's reconcile (11.1 step 5): the browser's subscription against the mirror. None while
 * the mirror says on: off, and the server forgets it. Another endpoint, or a VAPID key that
 * changed: subscribe again and POST /push/rotate. Returns the mirror to keep (null: off).
 */
export async function reconcile(mirror: PushMirror, key: string): Promise<PushMirror | null> {
  const reg = await existing()
  let sub = (await reg?.pushManager.getSubscription().catch(() => null)) ?? null
  if (!reg || !sub) {
    await post('unsubscribe', { endpoint: mirror.endpoint, auth: mirror.auth })
    return null
  }
  if (sub.endpoint === mirror.endpoint && mirror.key === key) return mirror
  if (mirror.key !== key) {
    // A subscription is bound to its key: the old one must go before a new one can be made.
    await sub.unsubscribe().catch(() => false)
    sub = await subscribe(reg, key)
  }
  const p = sub ? parts(sub) : null
  if (!p) {
    await post('unsubscribe', { endpoint: mirror.endpoint, auth: mirror.auth })
    return null
  }
  const answer = await post('rotate', {
    old: { endpoint: mirror.endpoint, auth: mirror.auth },
    endpoint: p.endpoint,
    keys: { p256dh: p.p256dh, auth: p.auth },
  })
  // A rotate the server refuses for now keeps the old pair, so the next opening tries again.
  // The server answers 200 too when the worker already rotated to this subscription.
  if (answer.kind === 'ok') return { endpoint: p.endpoint, auth: p.auth, key, teams: answer.teams }
  if (answer.kind === 'unknown') {
    await sub?.unsubscribe().catch(() => false)
    return null
  }
  return mirror
}
