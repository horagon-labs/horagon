// The first screen says only what it saw (first-screen v2 §10; the premium-product-ui skill, law 9).
// Production on 11-30 (www, this slice's first deploy, rolled back) rendered the hero's empty card,
// "No games are final yet this week" and "The next game night is not on the schedule yet", while
// the same page listed tonight's games and the night before had 10 final games: the hero's reads
// were slow, and a late read was taken for "none". The night's strip also showed twice, in the
// hero and under the board, and the kept face rarely rendered, its night read cut at the first
// frame's 1.5 s. Here `/` renders from stubbed loaders: a late or failed read keeps a fallback or
// what did load, the empty card needs an observed empty answer, the face waits for the hero's own
// budget, and the strip shows once.
import { readFileSync } from 'node:fs'
import { type Game, type Night, type NightGame, NightSchema } from '@horagon/sdk'
import { prerender } from 'react-dom/static'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TonightPage from '../app/page'
import { WalletProvider } from '../components/wallet'
import { at, game } from '../lib/chrono/fixtures'
import { initialBoard, initialLastNight, initialPractice, initialStory } from '../lib/server/api'
import { CTA_CAP_MS, CTA_LATE_MS } from '../lib/server/hero'
import { HERO_STORY_MS, INITIAL_TIMEOUT_MS, type InitialBoard } from '../lib/server/initial'
import { type LastNight, lastNightRowText, rowsOfNight } from '../lib/server/last-night'
import { storyOfNight } from '../lib/server/story'

vi.mock('../lib/server/api', () => ({
  initialBoard: vi.fn(),
  initialLastNight: vi.fn(),
  initialPractice: vi.fn(),
  initialStory: vi.fn(),
  // The proof strip's peek (docs/fleet-and-proof.md 4.6): cold here, so it shows its cold line.
  peekProof: vi.fn(() => null),
  proofWithin: vi.fn(async () => null),
}))
vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('../lib/use-poll', () => ({
  POLL_MS: 3_000,
  usePoll: () => ({ data: undefined, error: undefined, failures: 0, refresh: () => {} }),
}))
vi.mock('../lib/chrono/now', async (actual) => ({
  ...(await actual<typeof import('../lib/chrono/now')>()),
  useNow: () => 0,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const REAL: Night = NightSchema.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../tests/fixtures/nights/2026-11-25.night.json', import.meta.url),
      'utf8',
    ),
  ),
)
const STORY = storyOfNight(REAL) as { night: Night; game: NightGame }
const LAST: LastNight = {
  date: REAL.date,
  rows: rowsOfNight(REAL, 'none'),
  upsets: REAL.upsets,
  settled: true,
}

/** 5:58 PM ET Fri, Nov 27: tonight's slate listed, nothing open (S2). */
const NOW = at('2026-11-27T22:58:00Z')
const sched = (id: string, away: string, home: string, tip: string): Game =>
  game({
    id,
    away,
    home,
    status: 'scheduled',
    homeScore: 0,
    awayScore: 0,
    period: 0,
    clockSecs: null,
    scheduledTipoff: tip,
    markets: [],
  })
/** Tonight's slate: first tip-off 7:00 PM ET, so its first market opens at 6:00 PM ET. */
const TONIGHT = [
  sched('nba-401909326', 'MIA', 'NYK', '2026-11-28T00:00:00.000Z'),
  sched('nba-401909327', 'MIL', 'DET', '2026-11-28T00:30:00.000Z'),
]

/** Words that claim an absence: on `/` only after an answer said so. */
const ABSENCE = [
  'No games are final',
  'not on the schedule',
  'No game night',
  'No final',
  'no games',
] as const

const textOf = (html: string) =>
  html
    .replace(/<template[\s\S]*?<\/template>/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
const count = (html: string, s: string) => html.split(s).length - 1
/** The night's strip (LastNightStrip), not the story card's own rows (`data-last-night-rows`). */
const strips = (html: string) => (html.match(/data-last-night(?![\w-])/g) ?? []).length

describe('/ says "none" only from an answer that said so', () => {
  beforeEach(() => vi.clearAllMocks())

  const page = async (p: {
    board: Partial<InitialBoard>
    lastNight: LastNight | null | undefined
    story?: () => Promise<{ night: Night; game: NightGame } | null>
  }) => {
    vi.mocked(initialBoard).mockResolvedValue({
      games: undefined,
      upcoming: null,
      now: NOW,
      ...p.board,
    })
    vi.mocked(initialLastNight).mockResolvedValue(p.lastNight)
    vi.mocked(initialPractice).mockResolvedValue(null)
    vi.mocked(initialStory).mockImplementation(p.story ?? (async () => STORY))
    const { prelude } = await prerender(<WalletProvider>{await TonightPage()}</WalletProvider>)
    return await new Response(prelude).text()
  }

  it('a failed or late board and night read: the hero keeps its fallback, no absence words', async () => {
    const cases = [
      { s: 'both late', board: {}, lastNight: undefined },
      // Production 11-30: tonight's games listed, the night read late.
      { s: 'night read late', board: { games: TONIGHT }, lastNight: undefined },
      // Every day before tonight said none, but the board did not answer: tonight's own finals
      // (S5) were not seen, so "none" is not known either.
      { s: 'board late', board: {}, lastNight: null },
    ] as const
    for (const c of cases) {
      const html = await page({ board: c.board, lastNight: c.lastNight })
      const text = textOf(html)
      expect(html, c.s).toContain('data-hero-fallback')
      expect(html, c.s).not.toContain('data-hero-empty')
      for (const w of ABSENCE) expect(text, `${c.s}: "${w}"`).not.toContain(w)
      expect(vi.mocked(initialStory), c.s).not.toHaveBeenCalled()
    }
  })

  it('a /nights read that failed or outlasted the hero: the strip from the night that loaded', async () => {
    const html = await page({ board: { games: TONIGHT }, lastNight: LAST, story: async () => null })
    expect(html).toContain('data-hero-strip')
    for (const w of ABSENCE) expect(textOf(html)).not.toContain(w)
  })

  it('the empty card needs every day to have answered none, and its line names the next night', async () => {
    // Tonight's slate is the next game night: never "not on the schedule".
    const tonight = await page({ board: { games: TONIGHT }, lastNight: null })
    expect(tonight).toContain('data-hero-empty')
    expect(textOf(tonight)).toContain('The first market of Fri, Nov 27 opens 6:00 PM ET')
    expect(textOf(tonight)).not.toContain('not on the schedule')
    // An empty list whose look-ahead did not answer: the sentence is left out, the action stays.
    const unknown = await page({ board: { games: [] }, lastNight: null })
    expect(unknown).toContain('data-hero-empty')
    expect(textOf(unknown)).not.toContain('not on the schedule')
    expect(textOf(unknown)).not.toContain('No game night')
    expect(textOf(unknown)).toContain('See the next game night')
    // Only when every day the board asked answered with nothing ahead.
    const none = await page({ board: { games: [], noneAhead: true }, lastNight: null })
    expect(textOf(none)).toContain('The next game night is not on the schedule yet.')
    expect(textOf(none)).toContain('No game night is on the schedule yet.')
  })

  it('the CTA says the schedule is empty only from the board answering so', async () => {
    const html = await page({ board: { games: [] }, lastNight: LAST })
    expect(html).toContain('data-cta="rest"')
    for (const w of ABSENCE) expect(textOf(html)).not.toContain(w)
  })
})

describe('the hero face waits for its own budget; the strip shows once', () => {
  beforeEach(() => vi.clearAllMocks())

  const page = async (story: () => Promise<{ night: Night; game: NightGame } | null>) => {
    vi.mocked(initialBoard).mockResolvedValue({ games: TONIGHT, upcoming: null, now: NOW })
    vi.mocked(initialLastNight).mockResolvedValue(LAST)
    vi.mocked(initialPractice).mockResolvedValue(null)
    vi.mocked(initialStory).mockImplementation(story)
    const { prelude } = await prerender(<WalletProvider>{await TonightPage()}</WalletProvider>)
    return await new Response(prelude).text()
  }

  it('asks for the night with the hero budget, and for a settled night, across instances', async () => {
    await page(async () => STORY)
    const [date, budget, settled] = vi.mocked(initialStory).mock.calls[0] ?? []
    expect(date).toBe('2026-11-25')
    expect(budget).toBeGreaterThan(INITIAL_TIMEOUT_MS)
    expect(budget).toBeLessThanOrEqual(HERO_STORY_MS)
    expect(settled).toBe(true)
  })

  it('a night that answers after the board stopped waiting: the face renders, the board keeps its dial', async () => {
    const late = () =>
      new Promise<{ night: Night; game: NightGame }>((resolve) =>
        setTimeout(() => resolve(STORY), INITIAL_TIMEOUT_MS + 300),
      )
    const html = await page(late)
    expect(html).toContain('data-hero-face')
    expect(html).not.toContain('data-hero-strip')
    // The board did not get the story in its budget: no idle face, and no strip anywhere.
    expect(html).not.toContain('data-idle-face')
    expect(strips(html)).toBe(0)
    // The check link goes to the face's own game.
    expect(html).toContain(`href="/verify/${STORY.game.market}"`)
  }, 10_000)

  it('in every idle state the strip shows at most once, and never beside the story card', async () => {
    for (const story of [async () => STORY, async () => null]) {
      const html = await page(story)
      expect(strips(html)).toBeLessThanOrEqual(1)
      expect(count(html, 'id="last-night"')).toBeLessThanOrEqual(1)
      if (html.includes('data-story-card')) expect(strips(html)).toBe(0)
    }
  })
})

describe('last night that outlasts the board: the hero still draws the face (review finding 1)', () => {
  beforeEach(() => vi.clearAllMocks())

  // Production's cold /games day reads: past the board's 1.5 s, inside the hero's HERO_STORY_MS.
  const lateNight = (ms: number) => () =>
    new Promise<LastNight>((resolve) => setTimeout(() => resolve(LAST), ms))

  const page = async (night: () => Promise<LastNight | null | undefined>) => {
    vi.mocked(initialBoard).mockResolvedValue({ games: TONIGHT, upcoming: null, now: NOW })
    vi.mocked(initialLastNight).mockImplementation(night)
    vi.mocked(initialPractice).mockResolvedValue(null)
    vi.mocked(initialStory).mockImplementation(async () => STORY)
    const { prelude } = await prerender(<WalletProvider>{await TonightPage()}</WalletProvider>)
    return await new Response(prelude).text()
  }

  it('a night read of 1.8 s: the face, its check link, and no strip on the board', async () => {
    const html = await page(lateNight(INITIAL_TIMEOUT_MS + 300))
    // The hero slot renders one of face, strip, empty card or fallback: here the face (the
    // shell's Suspense fallback before it is replaced when the face streams).
    expect(html).toContain('data-hero-face')
    expect(html).not.toContain('data-hero-strip')
    expect(html).not.toContain('data-check="none"')
    expect(html).toContain(`href="/verify/${STORY.game.market}"`)
    // The board's wait ended before the night came: its Night dial, no story, no strip.
    expect(html).not.toContain('data-idle-face')
    expect(strips(html)).toBe(0)
    for (const w of ABSENCE) expect(textOf(html)).not.toContain(w)
    // The night is asked once per request; each side waits for it in its own budget.
    expect(vi.mocked(initialLastNight)).toHaveBeenCalledTimes(1)
  }, 10_000)

  it('a night read past the hero budget: the same-size fallback, never "none"', async () => {
    const html = await page(lateNight(HERO_STORY_MS + 500))
    // The slot's own fallback once its wait ended: no face, no strip, no empty card.
    expect(html).toContain('data-hero-fallback')
    expect(html).not.toContain('data-hero-face')
    expect(html).not.toContain('data-hero-strip')
    expect(html).not.toContain('data-hero-empty')
    for (const w of ABSENCE) expect(textOf(html)).not.toContain(w)
  }, 15_000)
})

describe('a story with no frame to draw: the night is told once (review finding 2)', () => {
  beforeEach(() => vi.clearAllMocks())

  const frameless: { night: Night; game: NightGame } = {
    night: STORY.night,
    game: {
      ...STORY.game,
      moments: Object.fromEntries(
        Object.keys(STORY.game.moments).map((k) => [k, null]),
      ) as NightGame['moments'],
    },
  }

  it('the hero shows the strip and the board neither the story card nor the strip', async () => {
    vi.mocked(initialBoard).mockResolvedValue({ games: TONIGHT, upcoming: null, now: NOW })
    vi.mocked(initialLastNight).mockResolvedValue(LAST)
    vi.mocked(initialPractice).mockResolvedValue(null)
    vi.mocked(initialStory).mockResolvedValue(frameless)
    const { prelude } = await prerender(<WalletProvider>{await TonightPage()}</WalletProvider>)
    const html = await new Response(prelude).text()
    expect(html).toContain('data-hero-strip')
    expect(html).not.toContain('data-hero-face')
    expect(html).not.toContain('data-story-card')
    expect(strips(html)).toBe(1)
    expect(count(html, 'id="last-night"')).toBeLessThanOrEqual(1)
    // The night's head once on the page, and none of its rows twice.
    expect(count(textOf(html), 'Last game night · Wed, Nov 25')).toBe(1)
    for (const r of LAST.rows)
      expect(count(textOf(html), lastNightRowText(r))).toBeLessThanOrEqual(1)
  })
})

describe('the CTA fallback never reads as a check that never ends (carry-over a)', () => {
  beforeEach(() => vi.clearAllMocks())

  const page = async (p: { board: Partial<InitialBoard>; practice: () => Promise<unknown> }) => {
    vi.mocked(initialBoard).mockResolvedValue({
      games: TONIGHT,
      upcoming: null,
      now: NOW,
      ...p.board,
    })
    vi.mocked(initialLastNight).mockResolvedValue(LAST)
    vi.mocked(initialPractice).mockImplementation(
      p.practice as () => ReturnType<typeof initialPractice>,
    )
    vi.mocked(initialStory).mockResolvedValue(STORY)
    const { prelude } = await prerender(<WalletProvider>{await TonightPage()}</WalletProvider>)
    return await new Response(prelude).text()
  }
  const ctaOfHtml = (html: string) =>
    /<div [^>]*data-cta="[^"]*"[^>]*>[\s\S]*?<p [^>]*data-cta-sub[^>]*>[\s\S]*?<\/p><\/div>/.exec(
      html,
    )?.[0] ?? ''

  it('data after the 400 ms cap streams the real CTA into the same box', async () => {
    const late = () =>
      new Promise((resolve) =>
        setTimeout(
          () => resolve({ current: null, nextAt: NOW + 47 * 60, counterparty: 'none' }),
          CTA_CAP_MS + 300,
        ),
      )
    const html = await page({ board: {}, practice: late })
    const cta = ctaOfHtml(html)
    expect(cta).toContain('data-cta="practice-next"')
    expect(cta).toContain('href="/practice"')
    expect(textOf(cta)).toMatch(/in 47 min/)
    expect(cta).not.toContain('data-cta="fallback"')
  })

  it('a board that did not answer settles the fallback: its static line, a link to /practice', async () => {
    const html = await page({ board: { games: undefined }, practice: async () => null })
    const cta = ctaOfHtml(html)
    expect(cta).toContain('data-cta="fallback"')
    expect(cta).toContain('data-cta-settled')
    expect(cta).toContain('href="/practice"')
    expect(textOf(cta)).not.toMatch(/check|load|wait/i)
  })

  it('data later than CTA_LATE_MS leaves the settled fallback, not a running check', async () => {
    // initialPractice has its own cap, so a read ends; this one ends after the CTA stopped waiting.
    const tooLate = () =>
      new Promise((resolve) =>
        setTimeout(
          () => resolve({ current: null, nextAt: NOW + 47 * 60, counterparty: 'none' }),
          CTA_LATE_MS + 500,
        ),
      )
    const t0 = Date.now()
    const html = await page({ board: {}, practice: tooLate })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(CTA_LATE_MS)
    const cta = ctaOfHtml(html)
    expect(cta).toContain('data-cta="fallback"')
    expect(cta).toContain('data-cta-settled')
    expect(textOf(cta)).not.toMatch(/check|load|wait/i)
  }, 20_000)
})
