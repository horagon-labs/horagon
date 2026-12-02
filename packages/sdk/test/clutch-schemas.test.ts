import { describe, expect, it } from 'vitest'
import { CLUTCH_DEFAULTS, CLUTCH_MODES } from '../src/clutch'
import {
  type ClutchEvent,
  ClutchEventSchema,
  ClutchWithdrawPathSchema,
  GameDetailSchema,
  isPushServiceUrl,
  PushKeyResponseSchema,
  PushRotateRequestSchema,
  PushSubscribeRequestSchema,
  PushTeamsRequestSchema,
  PushUnsubscribeRequestSchema,
} from '../src/schemas'

const P256 = `B${'A'.repeat(86)}`
const AUTH = 'abcdefghijklmnopqrstuv'
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123'

describe('isPushServiceUrl', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QGx',
    'https://api.push.apple.com/3/device/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://fcm.googleapis.com:443/fcm/send/abc',
  ])('accepts %s', (url) => {
    expect(isPushServiceUrl(url)).toBe(true)
  })

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/',
    'https://user@fcm.googleapis.com/',
    'https://user:pw@fcm.googleapis.com/',
    'https://127.0.0.1/',
    'https://evil.com/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.com/',
    'https://push.apple.com.evil.com/',
    'not a url',
    `https://fcm.googleapis.com/${'a'.repeat(1_024)}`,
  ])('refuses %s', (url) => {
    expect(isPushServiceUrl(url)).toBe(false)
  })
})

describe('push request schemas', () => {
  const subscribe = { endpoint: FCM, keys: { p256dh: P256, auth: AUTH }, teams: ['MEM', 'PHI'] }

  it('parse a subscribe, and dedupe team codes in order', () => {
    const got = PushSubscribeRequestSchema.parse({
      ...subscribe,
      teams: ['PHI', 'MEM', 'PHI'],
    })
    expect(got.teams).toEqual(['PHI', 'MEM'])
  })

  it('refuse 31 teams, no team, a bad code and an extra field', () => {
    const many = Array.from({ length: 31 }, (_, i) => `T${String.fromCharCode(65 + (i % 26))}`)
    expect(PushSubscribeRequestSchema.safeParse({ ...subscribe, teams: many }).success).toBe(false)
    expect(PushSubscribeRequestSchema.safeParse({ ...subscribe, teams: [] }).success).toBe(false)
    expect(PushSubscribeRequestSchema.safeParse({ ...subscribe, teams: ['mem'] }).success).toBe(
      false,
    )
    expect(PushSubscribeRequestSchema.safeParse({ ...subscribe, extra: 1 }).success).toBe(false)
    expect(
      PushSubscribeRequestSchema.safeParse({
        ...subscribe,
        keys: { ...subscribe.keys, extra: 1 },
      }).success,
    ).toBe(false)
  })

  it('refuse an unknown push host and an endpoint over 1,024 characters', () => {
    expect(
      PushSubscribeRequestSchema.safeParse({ ...subscribe, endpoint: 'https://evil.com/x' })
        .success,
    ).toBe(false)
    expect(
      PushSubscribeRequestSchema.safeParse({
        ...subscribe,
        endpoint: `${FCM}/${'a'.repeat(1_024)}`,
      }).success,
    ).toBe(false)
  })

  it('refuse keys of the wrong shape', () => {
    expect(
      PushSubscribeRequestSchema.safeParse({ ...subscribe, keys: { p256dh: 'abc', auth: AUTH } })
        .success,
    ).toBe(false)
    expect(
      PushSubscribeRequestSchema.safeParse({ ...subscribe, keys: { p256dh: P256, auth: 'a+b' } })
        .success,
    ).toBe(false)
  })

  it('parse teams, unsubscribe and rotate', () => {
    expect(
      PushTeamsRequestSchema.parse({ endpoint: FCM, auth: AUTH, teams: ['BOS'] }).teams,
    ).toEqual(['BOS'])
    expect(PushUnsubscribeRequestSchema.parse({ endpoint: FCM, auth: AUTH }).auth).toBe(AUTH)
    expect(
      PushRotateRequestSchema.parse({
        old: { endpoint: FCM, auth: AUTH },
        endpoint: `${FCM}-new`,
        keys: { p256dh: P256, auth: AUTH },
      }).endpoint,
    ).toBe(`${FCM}-new`)
  })

  it('the key response is a base64url VAPID key', () => {
    expect(PushKeyResponseSchema.safeParse({ publicKey: P256 }).success).toBe(true)
    expect(PushKeyResponseSchema.safeParse({ publicKey: `${P256}=` }).success).toBe(false)
  })
})

const SIG = '5'.repeat(88)
const event = (over: Partial<ClutchEvent> = {}): ClutchEvent => ({
  state: 'withdrawn',
  skipReason: null,
  detectedAt: 1_796_000_000,
  period: 4,
  clockSecs: 192,
  homeScore: 99,
  awayScore: 101,
  amountUsdc: '1000',
  spentUsdc: '1001',
  lpWallet: 'H6kzbQ1yT3BvUXkNuD9ue5NoqR3Mp7f8b2fh4XGW5jgx',
  depositSig: SIG,
  depositedAt: 1_796_000_005,
  depth: {
    probeUsdc: '10',
    impactBeforeBps: 120,
    impactAfterBps: 40,
    clean: true,
    measuredAt: 1_796_000_006,
  },
  withdrawSig: SIG,
  withdrawnAt: 1_796_000_400,
  withdrawPath: 'halt',
  withdrawLagSecs: 0,
  withdrawRefused: false,
  collectSig: null,
  collectedUsdc: null,
  ...over,
})

describe('ClutchEventSchema', () => {
  it.each(ClutchWithdrawPathSchema.options)('round-trips withdrawPath %s', (path) => {
    const e = event({ withdrawPath: path })
    expect(ClutchEventSchema.parse(JSON.parse(JSON.stringify(e)))).toEqual(e)
  })

  it('refuses pending (it maps to null) and a period before Q4', () => {
    expect(ClutchEventSchema.safeParse({ ...event(), state: 'pending' }).success).toBe(false)
    expect(ClutchEventSchema.safeParse(event({ period: 3 })).success).toBe(false)
  })

  it('is optional and nullable on the game detail', () => {
    const shape = GameDetailSchema.shape.clutch
    expect(shape.safeParse(undefined).success).toBe(true)
    expect(shape.safeParse(null).success).toBe(true)
    expect(shape.safeParse(event()).success).toBe(true)
  })
})

describe('CLUTCH_DEFAULTS', () => {
  it('holds the numbers the copy quotes', () => {
    expect(CLUTCH_DEFAULTS).toMatchObject({
      amountUsdc: 1_000,
      maxClockSecs: 300,
      minClockSecs: 60,
      maxMargin: 6,
      minPrice: 0.47,
      maxPrice: 0.53,
      endGuardSecs: 180,
      depthProbeUsdc: 10,
    })
    expect(CLUTCH_MODES).toEqual(['off', 'dry', 'on'])
  })
})
