import { createHash } from 'node:crypto'
import {
  type DbHandle,
  getClutch,
  getPushSubscription,
  reserveClutch,
  schema,
  upsertPushSubscription,
} from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { vapidFrom } from '../src/clutch/config'
import {
  hash8,
  type PushJob,
  PushQueue,
  type PushSend,
  pushTopic,
  statusOf,
} from '../src/clutch/push'
import { clutchPushText } from '../src/clutch/text'
import { ID, program, seedGame, seedMarket } from './chain-fixtures'

let h: DbHandle
let market: string
let lines: string[]
let paged: Array<[string, string]>
let calls: Array<{ endpoint: string; payload: string; topic: string }>
let answer: (endpoint: string) => number | 'timeout' | 'error'

const endpointOf = (i: number) =>
  `https://fcm.googleapis.com/fcm/send/device-${String(i).padStart(4, '0')}`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

async function subscribe(i: number, teams: string[], endpoint = endpointOf(i)): Promise<void> {
  await upsertPushSubscription(h.db, {
    endpoint,
    endpointHash: sha(endpoint),
    p256dh: `B${'p'.repeat(86)}`,
    auth: `a${String(i).padStart(21, '0')}`,
    teams,
  })
}

const send: PushSend = async (target, payload, topic) => {
  calls.push({ endpoint: target.endpoint, payload, topic })
  return answer(target.endpoint)
}

const queue = (over: Partial<ConstructorParameters<typeof PushQueue>[0]> = {}) =>
  new PushQueue({
    db: h.db,
    log: pino({ level: 'trace' }, { write: (l: string) => void lines.push(l) }),
    alerts: { send: async (k, t) => void paged.push([k, t]) },
    send,
    ...over,
  })

let job: PushJob

beforeEach(async () => {
  h = await createTestDb()
  await seedGame(h.db)
  const marketId = await seedMarket(h.db, 'open')
  market = program.addresses(marketId).market.toBase58()
  await reserveClutch(h.db, {
    market,
    gameId: ID,
    state: 'skipped',
    skipReason: 'dry-run',
    lpWallet: market,
    period: 4,
    clockSecs: 192,
    homeScore: 99,
    awayScore: 101,
    amount: 0n,
  })
  lines = []
  paged = []
  calls = []
  answer = () => 201
  job = {
    market,
    gameId: ID,
    teams: ['MEM', 'CLE'],
    payload: clutchPushText({
      gameId: ID,
      away: 'MEM',
      home: 'CLE',
      awayScore: 101,
      homeScore: 99,
      period: 4,
      clockSecs: 192,
      deposited: false,
    }),
  }
})
afterEach(async () => {
  await h.close()
})

describe('PushQueue', () => {
  it('sends once per subscription following either team, never twice across jobs and restarts', async () => {
    await subscribe(1, ['MEM'])
    await subscribe(2, ['CLE', 'BOS'])
    await subscribe(3, ['BOS'])
    const q = queue()
    q.enqueue(job)
    q.enqueue(job)
    await q.idle()
    // A restart: a new queue, the same DB.
    await queue().run(job)
    expect(calls.map((c) => c.endpoint).sort()).toEqual([endpointOf(1), endpointOf(2)])
    expect(calls[0]?.topic).toBe(pushTopic(market))
    expect(pushTopic(market)).toHaveLength(32)
    expect(JSON.parse(calls[0]?.payload ?? '{}')).toMatchObject({ v: 1, path: `/game/${ID}` })
    expect(await getClutch(h.db, market)).toMatchObject({ pushTargets: 0, pushSent: 0 })
  })

  it('pages through every target', async () => {
    for (let i = 1; i <= 7; i++) await subscribe(i, ['MEM'])
    const t = await queue({ pageSize: 3 }).run(job)
    expect(t).toMatchObject({ targets: 7, sent: 7 })
    expect(new Set(calls.map((c) => c.endpoint)).size).toBe(7)
    expect(await getClutch(h.db, market)).toMatchObject({
      pushTargets: 7,
      pushSent: 7,
      pushGone: 0,
    })
  })

  it('deletes 404 and 410, counts 400/403 without deleting, and does not retry 429/500/timeouts', async () => {
    const codes: Array<number | 'timeout'> = [404, 410, 400, 403, 429, 500, 'timeout', 201]
    for (const [i] of codes.entries()) await subscribe(i + 1, ['MEM'])
    answer = (endpoint) => codes[Number(endpoint.slice(-4)) - 1] ?? 201
    const t = await queue().run(job)
    expect(t).toEqual({ targets: 8, sent: 1, gone: 2, rejected: 2, failed: 3 })
    expect(await getPushSubscription(h.db, sha(endpointOf(1)))).toBeNull()
    expect(await getPushSubscription(h.db, sha(endpointOf(2)))).toBeNull()
    expect(await getPushSubscription(h.db, sha(endpointOf(3)))).not.toBeNull()
    expect(calls).toHaveLength(8)
    expect(paged).toEqual([])
    // Logs carry the status and the hash prefix only, never an endpoint.
    expect(lines.join('\n')).not.toContain('https://')
    expect(lines.join('\n')).toContain(hash8(endpointOf(1)))
  })

  it('pages push-rejected when more than half are rejected', async () => {
    for (let i = 1; i <= 3; i++) await subscribe(i, ['MEM'])
    answer = () => 403
    await queue().run(job)
    expect(paged.map(([k]) => k)).toEqual(['push-rejected'])
  })

  it('never fetches an endpoint off the allowlist, and deletes it', async () => {
    const evil = 'https://fcm.googleapis.com.evil.example/x/123456'
    await subscribe(1, ['MEM'], evil)
    await h.db.update(schema.pushSubscriptions).set({ endpoint: evil })
    await queue().run(job)
    expect(calls).toEqual([])
    expect(await getPushSubscription(h.db, sha(evil))).toBeNull()
  })

  it('is off without VAPID: nothing is sent', async () => {
    await subscribe(1, ['MEM'])
    const q = queue({ send: null })
    expect(q.on).toBe(false)
    q.enqueue(job)
    await q.idle()
    expect(calls).toEqual([])
    expect(vapidFrom({}).vapid).toBeNull()
  })
})

describe('statusOf', () => {
  it('maps a push error to its status, never to its endpoint', () => {
    const err = Object.assign(new Error('Received unexpected response code'), {
      statusCode: 410,
      endpoint: endpointOf(1),
      body: 'gone',
    })
    expect(statusOf(err)).toBe(410)
    expect(statusOf(Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' }))).toBe(
      'timeout',
    )
    expect(statusOf(new Error(`connect ECONNREFUSED ${endpointOf(1)}`))).toBe('error')
    expect(JSON.stringify([statusOf(err)])).not.toContain('https://')
  })
})
