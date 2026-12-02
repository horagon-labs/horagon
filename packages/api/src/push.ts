// Web Push for followed teams (docs/clutch-window.md 9.3): a browser that opted in stores its
// push subscription and the teams it follows here; the keeper pushes once per market when a game
// of those teams gets close late. No IP, wallet, user agent or name is stored: the endpoint is an
// unguessable capability, and its `auth` secret must match to change or delete the row. Logs name
// a subscription by the first 8 hex digits of its endpoint hash, never by the endpoint or keys.
import { createRoute, OpenAPIHono, type z } from '@hono/zod-openapi'
import {
  countPushSubscriptions,
  deletePushSubscription,
  getPushSubscription,
  rateLimitRefund,
  rateLimitTake,
  rotatePushSubscription,
  updatePushTeams,
  upsertPushSubscription,
} from '@horagon/db'
import {
  errorSummary,
  PushKeyResponseSchema,
  PushRemovedResponseSchema,
  PushRotateRequestSchema,
  PushStateResponseSchema,
  PushSubscribeRequestSchema,
  PushTeamsRequestSchema,
  PushUnsubscribeRequestSchema,
} from '@horagon/sdk'
import type { MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ApiDeps } from './deps'
import { requireFlags } from './flags'
import { ApiError, problemResponse } from './problem'
import { hashIp } from './sponsor/submit'
import { validationHook } from './validation'

type Env = { Variables: { requestId: string } }

/** The most rows `push_subscriptions` may hold; a new endpoint past it gets 503. */
export const PUSH_MAX_ROWS = 50_000
/** Per hour: requests per IP bucket, per endpoint, and new endpoints site-wide. */
export const PUSH_LIMITS = { ip: 20, endpoint: 10, new: 500 } as const
/** The body of every push route is small: an endpoint, two keys and up to 30 team codes. */
export const PUSH_BODY_LIMIT = 4 * 1024

const HOUR = 3_600
const NOT_SET_UP = 'Pings are not set up on this server'

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
})
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { 'application/json': { schema } }, required: true },
})

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

/** sha256(endpoint) in hex: the row's key, and the only form of an endpoint ever logged (8 digits). */
export async function endpointHash(endpoint: string): Promise<string> {
  return hex(await sha256(endpoint))
}

/** Compares two secrets in constant time, over their sha256 digests (equal lengths always). */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)])
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/**
 * The address a rate limit counts by: an IPv4 address as it is, an IPv6 address by its /64
 * prefix (one household or one server gets one bucket however many addresses it rotates through).
 */
export function ipBucket(ip: string): string {
  const v = ip
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v)
  if (mapped?.[1]) return mapped[1]
  if (!v.includes(':')) return v
  const [head = '', tail] = v.split('::', 2)
  const front = head === '' ? [] : head.split(':')
  const back = tail === undefined || tail === '' ? [] : tail.split(':')
  const fill =
    tail === undefined ? [] : Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0')
  const groups = [...front, ...fill, ...back].slice(0, 4)
  while (groups.length < 4) groups.push('0')
  return `${groups.map((g) => (Number.parseInt(g, 16) || 0).toString(16)).join(':')}::/64`
}

const tooMany = (wait: number) =>
  new ApiError('RATE_LIMITED', 'Too many ping changes from here', {
    retryAfterSecs: wait,
    hint: 'Wait a little and try again.',
  })

/** Buckets taken for one request, given back when the server, not the client, failed. */
class Taken {
  private readonly keys: Array<[string, number]> = []
  constructor(private readonly deps: ApiDeps) {}

  async take(key: string, perHour: number): Promise<void> {
    const wait = await rateLimitTake(this.deps.db, key, {
      capacity: perHour,
      refillPerSec: perHour / HOUR,
    })
    if (wait > 0) throw tooMany(wait)
    this.keys.push([key, perHour])
  }

  async refund(): Promise<void> {
    for (const [key, capacity] of this.keys) {
      try {
        await rateLimitRefund(this.deps.db, key, { capacity })
      } catch (e) {
        this.deps.log.warn({ error: errorSummary(e) }, 'push refund failed')
      }
    }
  }
}

/** Runs `work`; a failure that is not a client error gives the buckets back. */
async function limited<T>(
  deps: ApiDeps,
  ip: string,
  hash: string,
  work: (t: Taken) => Promise<T>,
): Promise<T> {
  const t = new Taken(deps)
  try {
    await t.take(`push:ip:${await hashIp(ipBucket(ip), deps.ipSalt)}`, PUSH_LIMITS.ip)
    await t.take(`push:e:${hash}`, PUSH_LIMITS.endpoint)
    return await work(t)
  } catch (e) {
    // A wrong auth keeps its tokens spent; a full table, the site-wide hour or a fault does not.
    if (!(e instanceof ApiError) || e.code === 'RATE_LIMITED') await t.refund()
    throw e
  }
}

const noMatch = () => new ApiError('NOT_FOUND', 'No ping subscription matches this browser')

/** True when a row exists for `hash` and its auth secret is `auth`. */
async function owns(deps: ApiDeps, hash: string, auth: string): Promise<boolean> {
  const row = await getPushSubscription(deps.db, hash)
  return row !== null && (await sameSecret(row.auth, auth))
}

/** A new endpoint: refused when the table is full, and counted against the site-wide hour. */
async function admitNew(deps: ApiDeps, t: Taken): Promise<void> {
  if ((await countPushSubscriptions(deps.db)) >= PUSH_MAX_ROWS) {
    throw new ApiError('RATE_LIMITED', 'Pings are full right now', {
      status: 503,
      reason: 'PUSH_FULL',
      retryAfterSecs: HOUR,
      hint: 'Try again later.',
    })
  }
  await t.take('push:new', PUSH_LIMITS.new)
}

/** 404 until both the VAPID public key is set and FLAG_CLUTCH is on. */
function gate(deps: ApiDeps): MiddlewareHandler[] {
  const vapid: MiddlewareHandler = async (c, next) => {
    if (!deps.vapidPublicKey) {
      return problemResponse(new ApiError('NOT_FOUND', NOT_SET_UP), c.get('requestId'))
    }
    await next()
  }
  return [vapid, requireFlags('FLAG_CLUTCH')]
}

/**
 * The `/push/*` routes, mounted by `createApp` under /api/v1. `ip` reads the client address the
 * way every other route does; it is only ever hashed into a rate-limit key.
 */
export function pushRoutes(deps: ApiDeps, ip: (headers: Headers) => string) {
  const app = new OpenAPIHono<Env>({ defaultHook: validationHook })
  app.use('*', async (c, next) => {
    await next()
    c.res.headers.set('cache-control', 'no-store')
  })
  app.use(
    '*',
    bodyLimit({
      maxSize: PUSH_BODY_LIMIT,
      onError: (c) =>
        problemResponse(
          new ApiError('INVALID_INPUT', 'Body larger than 4 KB', { status: 413 }),
          c.get('requestId'),
        ),
    }),
  )
  for (const path of ['/key', '/subscribe', '/teams', '/rotate']) app.use(path, ...gate(deps))

  app.openapi(
    createRoute({
      method: 'get',
      path: '/key',
      responses: { 200: json(PushKeyResponseSchema, 'The VAPID public key, base64url') },
    }),
    (c) => c.json({ publicKey: deps.vapidPublicKey ?? '' }, 200),
  )

  app.openapi(
    createRoute({
      method: 'post',
      path: '/subscribe',
      description:
        'Store this browser’s push subscription and the teams it follows. A subscribe for a known endpoint replaces its keys and teams.',
      request: body(PushSubscribeRequestSchema),
      responses: { 200: json(PushStateResponseSchema, 'The teams pings are on for') },
    }),
    async (c) => {
      const req = c.req.valid('json')
      const hash = await endpointHash(req.endpoint)
      const row = await limited(deps, ip(c.req.raw.headers), hash, async (t) => {
        if (!(await getPushSubscription(deps.db, hash))) await admitNew(deps, t)
        return upsertPushSubscription(deps.db, {
          endpoint: req.endpoint,
          endpointHash: hash,
          p256dh: req.keys.p256dh,
          auth: req.keys.auth,
          teams: req.teams,
        })
      })
      deps.log.info({ hash8: hash.slice(0, 8), teams: row.teams.length }, 'push subscribed')
      return c.json({ teams: row.teams }, 200)
    },
  )

  app.openapi(
    createRoute({
      method: 'post',
      path: '/teams',
      request: body(PushTeamsRequestSchema),
      responses: { 200: json(PushStateResponseSchema, 'The teams pings are on for') },
    }),
    async (c) => {
      const req = c.req.valid('json')
      const hash = await endpointHash(req.endpoint)
      await limited(deps, ip(c.req.raw.headers), hash, async () => {
        if (!(await owns(deps, hash, req.auth))) throw noMatch()
        if (!(await updatePushTeams(deps.db, hash, req.auth, req.teams))) throw noMatch()
      })
      deps.log.info({ hash8: hash.slice(0, 8), teams: req.teams.length }, 'push teams')
      return c.json({ teams: req.teams }, 200)
    },
  )

  app.openapi(
    createRoute({
      method: 'post',
      path: '/rotate',
      description:
        'The browser replaced its push subscription: move the teams to the new one. The old endpoint and auth must match.',
      request: body(PushRotateRequestSchema),
      responses: { 200: json(PushStateResponseSchema, 'The teams pings are on for') },
    }),
    async (c) => {
      const req = c.req.valid('json')
      const [oldHash, hash] = await Promise.all([
        endpointHash(req.old.endpoint),
        endpointHash(req.endpoint),
      ])
      const row = await limited(deps, ip(c.req.raw.headers), oldHash, async (t) => {
        if (!(await owns(deps, oldHash, req.old.auth))) {
          // Idempotent: the service worker already rotated to this very subscription (its
          // pushsubscriptionchange cannot update the page's mirror), so the page's own rotate
          // with the old pair finds the new row. Its auth secret must match.
          const done = hash === oldHash ? null : await getPushSubscription(deps.db, hash)
          if (done && (await sameSecret(done.auth, req.keys.auth))) return done
          throw noMatch()
        }
        if (hash !== oldHash && !(await getPushSubscription(deps.db, hash))) {
          await t.take('push:new', PUSH_LIMITS.new)
        }
        const next = await rotatePushSubscription(deps.db, oldHash, req.old.auth, {
          endpoint: req.endpoint,
          endpointHash: hash,
          p256dh: req.keys.p256dh,
          auth: req.keys.auth,
        })
        if (!next) throw noMatch()
        return next
      })
      deps.log.info({ hash8: hash.slice(0, 8), from: oldHash.slice(0, 8) }, 'push rotated')
      return c.json({ teams: row.teams }, 200)
    },
  )

  // Never gated by a flag, the VAPID key or a rate limit: opting out always works.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/unsubscribe',
      description:
        'Delete this browser’s push subscription. Idempotent: `removed` is false when nothing matched.',
      request: body(PushUnsubscribeRequestSchema),
      responses: { 200: json(PushRemovedResponseSchema, 'Whether a subscription was deleted') },
    }),
    async (c) => {
      const req = c.req.valid('json')
      const hash = await endpointHash(req.endpoint)
      const removed =
        (await owns(deps, hash, req.auth)) &&
        (await deletePushSubscription(deps.db, hash, req.auth))
      deps.log.info({ hash8: hash.slice(0, 8), removed }, 'push unsubscribed')
      return c.json({ removed }, 200)
    },
  )

  return app
}
