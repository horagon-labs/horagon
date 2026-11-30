// /practice "Get ready" (first-screen v2 §7.3, §10; S9): the run length comes from the
// recordings, a failed or slow GET /practice renders a state to retry and never the 404 page
// (a cold request once answered 404), only the feature being off is a 404, and the next run has
// its own calendar file. The e2e server's upstream is a loopback origin only.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HoragonError, type PracticeResponse } from '@horagon/sdk'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { prerender } from 'react-dom/static'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import PracticePage from '../app/practice/page'
import { WalletProvider } from '../components/wallet'
import { practiceCalendar, practiceCalendarResponse } from '../lib/calendar'
import { at, game } from '../lib/chrono/fixtures'
import {
  PRACTICE_DOWN,
  PRACTICE_IS,
  PRACTICE_MINUTES,
  PRACTICE_NEVER_COUNTS,
  PRACTICE_SPEED,
  practiceNextTip,
} from '../lib/chrono/practice'
import { practiceRead } from '../lib/server/api'
import { loadPractice, type PracticeRead } from '../lib/server/initial'

vi.mock('../lib/server/api', () => ({ practiceRead: vi.fn() }))
vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
const nav = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`)
  }),
}))
vi.mock('next/navigation', () => ({
  notFound: nav.notFound,
  redirect: nav.redirect,
  useRouter: () => ({ refresh: () => {} }),
}))

const REPLAY = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'replay')

describe('PRACTICE_MINUTES: about how long a run plays', () => {
  it('is the median recording, first live frame to first final frame, over the replay speed', () => {
    const mins = readdirSync(REPLAY)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const r = JSON.parse(readFileSync(join(REPLAY, f), 'utf8')) as {
          frames: Array<{ t: string; status: string }>
        }
        const live = r.frames.find((x) => x.status === 'live')
        const final = r.frames.find((x) => x.status === 'final')
        if (!live || !final) throw new Error(`${f}: no live or final frame`)
        return (Date.parse(final.t) - Date.parse(live.t)) / PRACTICE_SPEED / 60_000
      })
      .sort((a, b) => a - b)
    expect(mins.length).toBeGreaterThan(0)
    const mid = mins.length / 2
    const median =
      mins.length % 2 ? (mins[Math.floor(mid)] ?? 0) : ((mins[mid - 1] ?? 0) + (mins[mid] ?? 0)) / 2
    expect(PRACTICE_MINUTES).toBe(Math.round(median))
  })
})

const NOW = at('2026-11-28T15:00:00Z')
const answer = (p: Partial<PracticeResponse> = {}): PracticeResponse => ({
  current: null,
  nextAt: NOW + 47 * 60,
  counterparty: 'none',
  ...p,
})

describe('loadPractice tells an answer, the feature off and the API down apart', () => {
  it('an answer is ok', async () => {
    const got = await loadPractice({ practice: async () => answer() }, 100)
    expect(got).toEqual({ kind: 'ok', practice: answer() })
  })

  it("only the API's NOT_FOUND is off", async () => {
    const off = await loadPractice(
      {
        practice: async () => {
          throw new HoragonError('NOT_FOUND', 'Practice is off')
        },
      },
      100,
    )
    expect(off).toEqual({ kind: 'off' })
  })

  it('a failing upstream is down, never off', async () => {
    for (const err of [
      new HoragonError('NETWORK', 'upstream failed'),
      new TypeError('fetch failed'),
    ]) {
      const got = await loadPractice(
        {
          practice: async () => {
            throw err
          },
        },
        100,
      )
      expect(got).toEqual({ kind: 'down' })
    }
  })

  it('a slow upstream is down, at the budget', async () => {
    const slow = new Promise<PracticeResponse>((r) => setTimeout(() => r(answer()), 500))
    const t = Date.now()
    expect(await loadPractice({ practice: () => slow }, 50)).toEqual({ kind: 'down' })
    expect(Date.now() - t).toBeLessThan(400)
  })
})

describe('/practice between runs is "Get ready", and a failed read is never the 404 page', () => {
  beforeEach(() => vi.clearAllMocks())

  const render = async (read: PracticeRead) => {
    vi.mocked(practiceRead).mockResolvedValue(read)
    vi.useFakeTimers({ now: NOW * 1000, toFake: ['Date'] })
    try {
      const { prelude } = await prerender(<WalletProvider>{await PracticePage()}</WalletProvider>)
      return await new Response(prelude).text()
    } finally {
      vi.useRealTimers()
    }
  }

  it('down (a failing or slow upstream): the retry state, no 404, no calendar link', async () => {
    const html = await render({ kind: 'down' })
    expect(nav.notFound).not.toHaveBeenCalled()
    expect(html).toContain('data-practice-page="down"')
    expect(html).toContain(PRACTICE_DOWN)
    expect(html).toMatch(/<a href="\/practice"[^>]*>Try again<\/a>/)
    expect(html).not.toContain('/practice/calendar')
    // Get ready still stands: the faucet and the definition do not need the schedule.
    expect(html).toContain('Get ready')
    expect(html).toContain('data-practice-ready')
    expect(html).toContain('What practice is: a real NBA game from earlier this season')
  })

  it('the feature off: the 404 page, and only then', async () => {
    await expect(render({ kind: 'off' })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(nav.notFound).toHaveBeenCalledOnce()
  })

  it('between runs: the next tip-off, the faucet, the calendar file and what practice is', async () => {
    const html = await render({ kind: 'ok', practice: answer() })
    expect(nav.notFound).not.toHaveBeenCalled()
    expect(html).toContain('data-practice-page="ready"')
    expect(html).toMatch(/data-next[^>]*>Next practice tip-off 10:47 AM ET · in 47 min</)
    expect(html).toContain('Get your play mUSDC now, so you are ready at tip-off')
    expect(html).toContain('play mUSDC is free and has no real value')
    expect(html).toMatch(/<a href="\/practice\/calendar"[^>]*>Add it to your calendar<\/a>/)
    expect(html).toContain(`about ${PRACTICE_MINUTES} min. ${PRACTICE_NEVER_COUNTS}`)
  })

  it('a run on the court redirects to its game page', async () => {
    const run = game({ id: 'practice-401910007p0', league: 'PRACTICE', status: 'live' })
    await expect(render({ kind: 'ok', practice: answer({ current: run }) })).rejects.toThrow(
      'NEXT_REDIRECT /game/practice-401910007p0',
    )
  })
})

describe('the next run in your calendar (/practice/calendar)', () => {
  const unfold = (ics: string) => ics.replace(/\r\n /g, '')

  it('one event from the next tip-off for about PRACTICE_MINUTES, in UTC', () => {
    const tip = NOW + 47 * 60
    const ics = unfold(practiceCalendar(tip, NOW, { away: 'MEM', home: 'CLE' }))
    expect(ics).toContain('DTSTART:20261128T154700Z')
    expect(ics).toContain(
      `DTEND:20261128T${15 + Math.floor((47 + PRACTICE_MINUTES) / 60)}${String((47 + PRACTICE_MINUTES) % 60).padStart(2, '0')}00Z`,
    )
    expect(ics).toContain('SUMMARY:Horagon practice · MEM @ CLE · 10:47 AM ET')
    expect(ics).toContain(PRACTICE_IS.replace(/,/g, '\\,'))
    expect(ics).toContain(PLAY_MONEY_NOTICE.replace(/,/g, '\\,').replace(/;/g, '\\;'))
    for (const line of practiceCalendar(tip, NOW).split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
  })

  it('answers the .ics, 404 with no run ahead, and 503 when the schedule did not load', async () => {
    const tip = practiceNextTip(answer(), NOW)
    expect(tip).toEqual({ tip: NOW + 47 * 60, game: null })
    const ok = practiceCalendarResponse(tip, NOW)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toContain('text/calendar')
    expect(practiceCalendarResponse(null, NOW).status).toBe(404)
    expect(practiceCalendarResponse(undefined, NOW).status).toBe(503)
    expect(practiceNextTip(answer({ nextAt: null }), NOW)).toBeNull()
  })
})

describe("the e2e server's upstream (HORAGON_LOCAL_UPSTREAM) is a loopback origin only", () => {
  type Api = typeof import('../lib/server/api')
  let api: Api
  // The real server module is imported once, cold, outside the 5 s per-test limit: on a loaded
  // machine that first import alone has taken longer than 5 s.
  beforeAll(async () => {
    api = await vi.importActual<Api>('../lib/server/api')
  }, 60_000)

  it('takes http on 127.0.0.1 or localhost, as its origin', () => {
    const { localUpstream } = api
    expect(localUpstream('http://127.0.0.1:3191')).toBe('http://127.0.0.1:3191')
    expect(localUpstream('http://localhost:3191/api/v1')).toBe('http://localhost:3191')
  })

  it('ignores anything else', () => {
    const { localUpstream } = api
    for (const raw of [
      undefined,
      '',
      'not a url',
      'https://127.0.0.1:3191',
      'http://example.invalid:3191',
      'http://10.0.0.5:3191',
      'http://127.0.0.1.example.invalid',
    ]) {
      expect(localUpstream(raw)).toBeNull()
    }
  })
})
