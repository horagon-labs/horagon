// The ping switch quotes two numbers of the Clutch Window (docs/clutch-window.md 11.1). They are
// copied into lib/push/copy.ts so no SDK value reaches the first load of `/`; this test pins the
// copies to CLUTCH_DEFAULTS and the push schema's team cap, as test/me.test.tsx does for
// NIGHTS_TARGET.
import { CLUTCH_DEFAULTS, PushTeamsSchema } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import {
  CLOSE_MARGIN,
  CLOSE_MINUTES,
  onText,
  PING_COPY,
  PING_SWITCH,
  PING_TEAMS_MAX,
  PINGS_ON_SUFFIX,
  rateText,
  sampleText,
  teamsText,
} from '../lib/push/copy'

describe('the ping copy (11.1)', () => {
  it('quotes the detector’s own numbers', () => {
    expect(CLOSE_MARGIN).toBe(CLUTCH_DEFAULTS.maxMargin)
    expect(CLOSE_MINUTES * 60).toBe(CLUTCH_DEFAULTS.maxClockSecs)
    expect(PING_COPY.rule).toBe(
      'At most one ping per game, when a team you follow is within 6 points with 5 minutes or less to play.',
    )
  })

  it('caps the teams where the push schema does', () => {
    const codes = Array.from(
      { length: PING_TEAMS_MAX },
      (_, i) =>
        `T${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
    )
    expect(PushTeamsSchema.safeParse(codes).success).toBe(true)
    expect(PushTeamsSchema.safeParse([...codes, 'ZZZ']).success).toBe(false)
  })

  it('names up to three teams, then counts them', () => {
    expect(teamsText(['MEM', 'PHI'])).toBe('MEM, PHI')
    expect(onText(['MEM', 'PHI'])).toBe('Pings on · MEM, PHI')
    expect(onText(['MEM', 'PHI', 'TOR'])).toBe('Pings on · MEM, PHI, TOR')
    expect(onText(Array.from({ length: 12 }, () => 'MEM'))).toBe('Pings on · 12 teams')
    expect(sampleText(['MEM', 'PHI'])).toBe('Pings on for MEM, PHI. This is what one looks like.')
    expect(PINGS_ON_SUFFIX).toBe(' · pings on')
  })

  it('says when a 429 retries, in whole minutes, at least one', () => {
    expect(rateText(3600)).toBe(
      'Too many changes for now. Pings stay as they were; this retries in 60 min.',
    )
    expect(rateText(61)).toContain('in 2 min.')
    expect(rateText(5)).toContain('in 1 min.')
  })

  it('keeps the exact words of the spec’s state table', () => {
    expect(PING_SWITCH).toBe('Ping me when a followed game gets close')
    expect(PING_COPY.denied).toBe(
      'Pings are blocked for Horagon in this browser. Allow notifications for this site, then reload.',
    )
    expect(PING_COPY.full).toBe('Pings are full for now. Your follows still work.')
    expect(PING_COPY.privacy).toBe(
      "No account and no email. Horagon keeps this browser's push address, the teams you follow and the games it pinged; Turn off deletes them.",
    )
  })

  it('uses no exclamation mark and none of the banned words', () => {
    const all = [...Object.values(PING_COPY), PING_SWITCH, onText(['MEM']), rateText(60)].join(' ')
    expect(all).not.toContain('!')
    expect(all).not.toMatch(/\b(bet|wager|odds|gambl\w*|luck\w*)\b/i)
  })
})
