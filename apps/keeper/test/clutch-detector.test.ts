import { CLUTCH_DEFAULTS } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import {
  type ClutchSettings,
  clutchConfigFrom,
  clutchSettingsFrom,
  DEFAULT_CLUTCH_SETTINGS,
  vapidFrom,
} from '../src/clutch/config'
import { clutchCheck, clutchFires, type DetectorInput } from '../src/clutch/detector'
import { clockLabel, clutchPushText, NO_DEPOSIT_BODY } from '../src/clutch/text'

const NOW = 1_795_009_000
const END = NOW + 1_800
const S: ClutchSettings = DEFAULT_CLUTCH_SETTINGS

const base = (over: Partial<DetectorInput> = {}): DetectorInput => ({
  league: 'NBA',
  kind: 0,
  feed: { status: 'live', period: 4, clockSecs: 192, homeScore: 99, awayScore: 101 },
  feedSeenAt: NOW - 5,
  now: NOW,
  price: 0.5,
  gmStatus: 'open',
  authorityShares: 1_000n,
  haltPlanned: false,
  chainTime: NOW,
  endTs: END,
  hasRow: false,
  inFlight: false,
  enabled: true,
  ...over,
})

const feed = (over: Partial<NonNullable<DetectorInput['feed']>>) => ({
  feed: { ...(base().feed as NonNullable<DetectorInput['feed']>), ...over },
})

describe('clutchFires', () => {
  it('fires on a close Q4 with 3:12 left and carries the trigger', () => {
    expect(clutchFires(base(), S)).toEqual({
      period: 4,
      clockSecs: 192,
      homeScore: 99,
      awayScore: 101,
      price: 0.5,
    })
  })

  const cases: Array<[string, Partial<DetectorInput>, boolean]> = [
    ['clock 300', feed({ clockSecs: 300 }), true],
    ['clock 301', feed({ clockSecs: 301 }), false],
    ['clock 60', feed({ clockSecs: 60 }), true],
    ['clock 59', feed({ clockSecs: 59 }), false],
    ['clock 0 (the horn)', feed({ clockSecs: 0 }), false],
    ['clock null (between periods)', feed({ clockSecs: null }), false],
    ['Q3', feed({ period: 3 }), false],
    ['overtime', feed({ period: 5, clockSecs: 121 }), true],
    ['double overtime', feed({ period: 6, clockSecs: 200 }), true],
    ['margin 6', feed({ homeScore: 95, awayScore: 101 }), true],
    ['margin 7', feed({ homeScore: 94, awayScore: 101 }), false],
    ['price 0.47', { price: 0.47 }, true],
    ['price 0.469', { price: 0.469 }, false],
    ['price 0.53', { price: 0.53 }, true],
    ['price 0.531', { price: 0.531 }, false],
    ['price unread', { price: null }, false],
    ['Authority absent', { authorityShares: null }, false],
    ['Authority with no shares', { authorityShares: 0n }, false],
    ['market halted', { gmStatus: 'halted' }, false],
    ['halt planned this tick', { haltPlanned: true }, false],
    ['chain time at the end guard', { chainTime: END - 180 }, true],
    ['chain time past the end guard', { chainTime: END - 179 }, false],
    ['chain time unread', { chainTime: null }, false],
    ['feed 30 s old', { feedSeenAt: NOW - 30 }, true],
    ['feed 31 s old', { feedSeenAt: NOW - 31 }, false],
    ['game final', feed({ status: 'final' }), false],
    ['row exists', { hasRow: true }, false],
    ['job in flight', { inFlight: true }, false],
    ['off (mode, config, or flag read failed)', { enabled: false }, false],
    ['PRACTICE', { league: 'PRACTICE' }, false],
    ['a kind 1 market', { kind: 1 }, false],
  ]
  for (const [name, over, fires] of cases) {
    it(`${fires ? 'fires' : 'does not fire'}: ${name}`, () => {
      expect(clutchFires(base(over), S) !== null).toBe(fires)
    })
  }

  it('names why it did not fire', () => {
    expect(clutchCheck(base({ hasRow: true }), S)).toEqual({
      fires: false,
      reason: 'already fired for this market',
    })
  })
})

describe('clutch config', () => {
  it('defaults to off with the spec defaults', () => {
    const c = clutchConfigFrom({})
    expect(c).toEqual({
      mode: 'off',
      settings: { ...CLUTCH_DEFAULTS, leagues: ['NBA'] },
      broken: null,
    })
  })

  it('reads dry and on, with overrides', () => {
    expect(clutchConfigFrom({ CLUTCH_MODE: 'dry' }).mode).toBe('dry')
    const c = clutchConfigFrom({
      CLUTCH_MODE: 'on',
      KEEPER_CLUTCH: '{"amountUsdc":50,"minClockSecs":30}',
    })
    expect(c.mode).toBe('on')
    expect(c.settings.amountUsdc).toBe(50)
    expect(c.settings.minClockSecs).toBe(30)
    expect(c.settings.maxMargin).toBe(CLUTCH_DEFAULTS.maxMargin)
  })

  it('turns only detection off on a bad CLUTCH_MODE or KEEPER_CLUTCH, with the reason', () => {
    expect(clutchConfigFrom({ CLUTCH_MODE: 'yes' })).toMatchObject({
      mode: 'off',
      broken: 'CLUTCH_MODE must be off, dry or on',
    })
    expect(clutchConfigFrom({ CLUTCH_MODE: 'on', KEEPER_CLUTCH: '{oops' })).toMatchObject({
      mode: 'off',
      broken: 'KEEPER_CLUTCH must be a JSON object',
    })
  })

  const refused = [
    '{"amountUsdc":0}',
    '{"amountUsdc":10001}',
    '{"guardSwapUsdc":6}',
    // The public copy reads these from CLUTCH_DEFAULTS: never overridden.
    '{"maxMargin":3}',
    '{"maxClockSecs":120}',
    '{"depthProbeUsdc":20}',
    '{"minClockSecs":-1}',
    '{"minPrice":0.6,"maxPrice":0.5}',
    '{"maxPrice":1.1}',
    '{"minClockSecs":400}',
    '{"unknown":1}',
  ]
  for (const raw of refused) {
    it(`refuses KEEPER_CLUTCH ${raw}`, () => {
      expect(() => clutchSettingsFrom(raw)).toThrow(/KEEPER_CLUTCH/)
    })
  }

  it('reads VAPID only when all three are set and well formed, never quoting a key', () => {
    const publicKey = `B${'a'.repeat(86)}`
    const privateKey = 'k'.repeat(43)
    expect(vapidFrom({}).off).toBe('VAPID not set')
    const ok = vapidFrom({
      VAPID_PUBLIC_KEY: publicKey,
      VAPID_PRIVATE_KEY: privateKey,
      VAPID_SUBJECT: 'https://www.example.org',
    })
    expect(ok.vapid?.subject).toBe('https://www.example.org')
    const bad = vapidFrom({
      VAPID_PUBLIC_KEY: publicKey,
      VAPID_PRIVATE_KEY: 'short!',
      VAPID_SUBJECT: 'https://www.example.org',
    })
    expect(bad.vapid).toBeNull()
    expect(bad.off).not.toContain('short!')
    expect(
      vapidFrom({
        VAPID_PUBLIC_KEY: publicKey,
        VAPID_PRIVATE_KEY: privateKey,
        VAPID_SUBJECT: 'mailto:x@example.org',
      }).off,
    ).toBe('VAPID_SUBJECT must be an https URL')
  })
})

describe('push text', () => {
  it('puts the away team first and reads the clock the web way', () => {
    const p = clutchPushText({
      gameId: 'nba-401910007',
      away: 'MEM',
      home: 'PHI',
      awayScore: 101,
      homeScore: 99,
      period: 4,
      clockSecs: 192,
      deposited: true,
    })
    expect(p).toEqual({
      v: 1,
      title: 'MEM 101 · PHI 99 · Q4 3:12',
      body: 'Play-money pool just got deeper; open until our first read of the final.',
      path: '/game/nba-401910007',
      tag: 'clutch:nba-401910007',
    })
    expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThan(300)
  })

  it('says nothing about a deposit that was not confirmed', () => {
    const p = clutchPushText({
      gameId: 'nba-1',
      away: 'A',
      home: 'B',
      awayScore: 1,
      homeScore: 2,
      period: 5,
      clockSecs: 121,
      deposited: false,
    })
    expect(p.body).toBe(NO_DEPOSIT_BODY)
    expect(p.body).toContain('play-money')
  })

  it('labels overtime periods', () => {
    expect(clockLabel(5, 121)).toBe('OT 2:01')
    expect(clockLabel(6, 59)).toBe('2OT 0:59')
    expect(clockLabel(4, 300)).toBe('Q4 5:00')
  })
})
