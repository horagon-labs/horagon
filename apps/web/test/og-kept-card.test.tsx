// The share images of a game and of a night (UI v2 M6): the kept face from real data, drawn by
// the real next/og. A capped night (ET 11-27, its story game ATL @ BOS: stood still from Q4
// 2:37), an uncapped final game (MIL @ DET on the same night) and games that are not final (ATL
// @ BOS before tip-off, from the pre-tip capture; a live game) are each rendered to a 1200 × 630
// PNG, and their faces and words are pinned by a snapshot. With OG_OUT set, the PNGs are also
// written there, to look at.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Game, type GameDetail, type Night, NightSchema } from '@horagon/sdk'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KeptCardImage } from '../components/og/kept-card'
import { faceModel } from '../lib/chrono/face'
import { activity, detail } from '../lib/chrono/fixtures'
import {
  CARD_FACE_PX,
  CARD_SURFACE,
  cardCacheControl,
  gameCardOf,
  type KeptCard,
  lowLine,
  nightCard,
  nightOverAt,
  UNREAD_CACHE_CONTROL,
} from '../lib/og-card'
import {
  HERO_STORY_MS,
  INITIAL_TIMEOUT_MS,
  OG_READ_MS,
  STORY_READ_CAP_MS,
} from '../lib/server/initial'
import { OG_FONT_FILES, ogFonts } from '../lib/server/og-fonts'
import { pickStory } from '../lib/server/story'

const server = vi.hoisted(() => ({
  initialGame: vi.fn(),
  initialStory: vi.fn(),
  nightStory: vi.fn(),
}))
vi.mock('../lib/server/api', () => server)

const gameImage = (await import('../app/game/[id]/opengraph-image')).default
const nightImage = (await import('../app/nights/[date]/opengraph-image')).default
const nightTwitter = await import('../app/nights/[date]/twitter-image')

const ROOT = join(process.cwd(), '..', '..')
const read = (...p: string[]) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'))
const NIGHT: Night = NightSchema.parse(read('tests', 'fixtures', 'nights', '2026-11-27.night.json'))
const PRETIP: Game[] = JSON.parse(
  readFileSync(
    join(process.cwd(), 'test', 'fixtures', 'api', 'games-2026-11-27-pretip.json'),
    'utf8',
  ),
).games
const ATL_BOS = 'nba-401909330'
const MIL_DET = 'nba-401909327'
/** Twelve hours after the night's last first-Final read: the morning after. */
const MORNING = Math.max(...NIGHT.games.map((g) => g.firstFinalReadTs ?? 0)) + 12 * 3_600
/** The pre-tip capture's own clock (its updatedAt). */
const PRETIP_NOW = Math.floor(Date.parse('2026-11-27T15:51:41Z') / 1000)

const nightGame = (id: string) => {
  const g = NIGHT.games.find((x) => x.id === id)
  if (!g) throw new Error(`no ${id}`)
  return g
}

/** The game page's GameDetail of a night game once final, as GET /games/{id} serves it. */
function finalDetail(id: string): GameDetail {
  const g = nightGame(id)
  const pre = PRETIP.find((x) => x.id === id)
  if (!pre) throw new Error(`no ${id}`)
  return detail({
    ...pre,
    status: 'final',
    homeScore: g.homeScore,
    awayScore: g.awayScore,
    period: g.period,
    clockSecs: null,
    markets: [
      {
        pubkey: g.market,
        kind: 'winner',
        status: g.resolution.status,
        endTs: g.endTs,
        initialPriceBps: g.winner === g.home ? g.openedBps : 10_000 - g.openedBps,
        seedUsdc: '1000',
        price: g.closed === null ? null : g.winner === g.home ? g.closed : 1 - g.closed,
        priceTs: g.closedAt?.ts ?? null,
        outcome: g.winner === g.home ? 'yes' : 'no',
      },
    ],
    activity: activity({
      agent: {
        wallet: 'Agent111111111111111111111111111111111111111',
        swaps: g.calls.agent,
        wallets: 1,
        volumeUsdc: g.agent.volumeUsdc,
      },
    }),
  })
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** The PNG's bytes, its signature and its IHDR size checked; written to OG_OUT when set. */
async function png(res: Response, name: string): Promise<Uint8Array> {
  expect(res.headers.get('content-type')).toBe('image/png')
  const bytes = new Uint8Array(await res.arrayBuffer())
  expect([...bytes.slice(0, 8)]).toEqual(PNG)
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630])
  const out = process.env.OG_OUT
  if (out) {
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, `${name}.png`), bytes)
  }
  return bytes
}

/** What a card says and draws, for the snapshot: its words and the face's marks. */
function summary(card: KeptCard) {
  const f = faceModel(card.input, { surface: CARD_SURFACE, size: CARD_FACE_PX })
  return {
    row: f.row,
    eyebrow: card.eyebrow,
    title: card.title,
    caption: card.caption,
    lines: card.lines,
    tally: card.tally,
    night: card.night,
    settled: card.settled,
    face: {
      number: f.number?.text ?? null,
      needles: f.needles.map((n) => `${n.meaning} ${n.tone} ${Math.round(n.angle * 10) / 10}`),
      model: f.model ? Math.round(f.model.angle * 10) / 10 : null,
      ring: f.ring?.meaning ?? null,
      closeIndex: f.closeIndex ? Math.round(f.closeIndex.angle * 10) / 10 : null,
      stopPin: f.stopPin !== null,
      wedge: f.wedge !== null,
      engraving: f.engraving?.text ?? null,
    },
  }
}

/** The visible text of a card's markup. */
const text = (card: KeptCard) =>
  renderToStaticMarkup(<KeptCardImage card={card} host={null} />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

/** The sentence right after the last line that shows a price says who moved it (spec 5.3). */
function expectDisclosureAfterPrice(card: KeptCard) {
  const priced = card.lines.map((l, k) => (/\d%/.test(l) ? k : -1))
  const last = Math.max(...priced)
  expect(last).toBeGreaterThan(-1)
  expect(card.lines[last + 1]).toMatch(/our disclosed bot/)
}

beforeEach(() => {
  server.initialGame.mockReset()
  server.initialStory.mockReset()
  server.nightStory.mockReset()
})

describe('a capped night (ET 11-27): its story game at the Final frame', () => {
  const story = pickStory(NIGHT)
  const card = story ? nightCard(NIGHT, story, MORNING) : null

  it('tells the hero game, ATL @ BOS, with the result, the stood-still marks and the low', () => {
    expect(story?.id).toBe(ATL_BOS)
    if (!card) throw new Error('no card')
    const s = summary(card)
    expect(s.row).toBe('final')
    expect(s.face.stopPin).toBe(true)
    expect(s.face.wedge).toBe(true)
    // The needle and the CloseIndex where the price stood at the first Final read.
    expect(s.face.closeIndex).toBe(Number(s.face.needles[0]?.split(' ').at(-1)))
    expect(card.lines).toContain('Result final on chain · ATL won 87–86 · house seed returned')
    expect(card.lines).toContain(
      'Price stood still from Q4 2:37 · our bot had used its budget for this game',
    )
    expect(card.lines).toContain(lowLine(nightGame(ATL_BOS)))
    expect(lowLine(nightGame(ATL_BOS))).toBe("ATL's low: 6% at Q3 6:07, down 53–65")
    // The counts are the night's own: 7 capped of 11, every result final.
    const capped = NIGHT.games.filter((g) => g.agent.cappedAt !== null).length
    expect(capped).toBe(7)
    expect(card.night).toEqual([
      '11 of 11 results final on chain',
      `Our bot reached its per-game cap in ${capped} of 11`,
    ])
    expect(card.settled).toBe(true)
    expectDisclosureAfterPrice(card)
    expect(text(card)).toContain(PLAY_MONEY_NOTICE)
    expect(s).toMatchSnapshot()
  })

  it('is drawn by next/og at 1200 × 630 from GET /nights/{date}, cached as settled', async () => {
    server.nightStory.mockResolvedValue({ kind: 'found', story: { night: NIGHT, game: story } })
    const res = (await nightImage({
      params: Promise.resolve({ date: '2026-11-27' }),
    })) as Response
    expect(server.nightStory).toHaveBeenCalledWith('2026-11-27', OG_READ_MS)
    await png(res, 'night-2026-11-27-capped')
    expect(res.headers.get('cache-control')).toContain('immutable')
  })

  it('is the same card on X', () => {
    expect(nightTwitter.default).toBe(nightImage)
  })
})

describe('a night still being played: never cached as settled', () => {
  // 10:30 PM ET: the five games that tipped off by 8:00 PM ET are final and recycled, the six
  // later ones are still on, so GET /nights/{date} lists five.
  const EVENING = Math.floor(Date.parse('2026-11-28T03:30:00Z') / 1000)
  const early: Night = {
    ...NIGHT,
    games: NIGHT.games.filter(
      (g) => Date.parse(g.scheduledTipoff) <= Date.parse('2026-11-28T01:00:00Z'),
    ),
  }

  it('names the listed games as final games, not as the night, and keeps the card a minute', () => {
    expect(early.games).toHaveLength(5)
    const story = pickStory(early) ?? early.games[0]
    if (!story) throw new Error('no story')
    const card = nightCard(early, story, EVENING)
    if (!card) throw new Error('no card')
    expect(card.eyebrow).toBe('Night of Fri, Nov 27 · 5 final games')
    expect(card.night[0]).toBe('5 of 5 results final on chain')
    expect(card.settled).toBe(false)
    expect(cardCacheControl(card)).toBe('public, no-transform, max-age=60')
  })

  it('settles only once the slate is surely over: 17:00 UTC the next day', () => {
    expect(nightOverAt('2026-11-27')).toBe(Math.floor(Date.parse('2026-11-28T17:00:00Z') / 1000))
    const story = pickStory(NIGHT)
    if (!story) throw new Error('no story')
    const at = (now: number) => nightCard(NIGHT, story, now)?.settled
    expect(at(nightOverAt(NIGHT.date) - 1)).toBe(false)
    expect(at(nightOverAt(NIGHT.date))).toBe(true)
    // One result not yet final on chain keeps the whole night open, at any hour.
    const open: Night = {
      ...NIGHT,
      games: NIGHT.games.map((g, i) =>
        i === 1 ? { ...g, resolution: { ...g.resolution, status: 'proposed' as const } } : g,
      ),
    }
    expect(nightCard(open, story, MORNING + 86_400)?.settled).toBe(false)
  })

  it('says "1 final game" for a night that lists one', () => {
    const story = pickStory(NIGHT)
    if (!story) throw new Error('no story')
    const card = nightCard({ ...NIGHT, games: [story] }, story, MORNING)
    expect(card?.eyebrow).toBe('Night of Fri, Nov 27 · 1 final game')
    expect(card?.night[0]).toBe('1 of 1 result final on chain')
  })
})

describe('an uncapped final game (MIL @ DET, ET 11-27)', () => {
  it('draws the Final frame from its night: no stop-pin, no wedge, no stood-still words', async () => {
    const g = finalDetail(MIL_DET)
    const card = gameCardOf(g, NIGHT, MORNING)
    const s = summary(card)
    expect(s.row).toBe('final')
    expect(s.title).toBe('MIL @ DET')
    expect(s.face.stopPin).toBe(false)
    expect(s.face.wedge).toBe(false)
    expect(card.lines.join(' ')).not.toMatch(/stood still/)
    expect(card.lines[0]).toBe('Result final on chain · DET won 113–98 · house seed returned')
    expect(card.lines).toContain("DET's low: 62% at Q1 5:44, down 3–19")
    expectDisclosureAfterPrice(card)
    expect(text(card)).toContain(PLAY_MONEY_NOTICE)
    expect(s).toMatchSnapshot()

    server.initialGame.mockResolvedValue({ game: g, missing: false, now: MORNING })
    server.initialStory.mockResolvedValue({ night: NIGHT, game: pickStory(NIGHT) })
    const res = (await gameImage({ params: Promise.resolve({ id: MIL_DET }) })) as Response
    // The night is the ET date of tip-off; both reads share one share-image budget.
    expect(server.initialGame).toHaveBeenCalledWith(MIL_DET, OG_READ_MS)
    expect(server.initialStory).toHaveBeenCalledWith('2026-11-27', expect.any(Number))
    const left = server.initialStory.mock.calls[0]?.[1] as number
    expect(left).toBeLessThanOrEqual(OG_READ_MS)
    expect(left).toBeGreaterThan(OG_READ_MS - 2_000)
    await png(res, 'game-mil-det-final-uncapped')
    expect(res.headers.get('cache-control')).toBe(
      'public, immutable, no-transform, max-age=31536000',
    )
  })
})

describe('games that are not final: never a result', () => {
  it('ATL @ BOS before tip-off (the pre-tip capture): the scheduled face and clock times', async () => {
    const pre = PRETIP.find((x) => x.id === ATL_BOS)
    if (!pre) throw new Error('no ATL @ BOS')
    const g = detail({ ...pre, activity: activity() })
    const card = gameCardOf(g, NIGHT, PRETIP_NOW)
    const s = summary(card)
    expect(s.row).toBe('scheduled')
    expect(s.face.needles).toEqual([])
    expect(s.face.number).toBeNull()
    expect(card.lines).toEqual([
      'Trading opens 7:00 PM ET',
      `Our model: BOS ${Math.round((pre.modelProb ?? Number.NaN) * 100)}% to win`,
      'Until fans trade, our disclosed bot sets the price from this model.',
    ])
    expect(card.eyebrow).toBe('Tip-off Fri, Nov 27 · 8:00 PM ET')
    const words = text(card)
    expect(words).not.toMatch(/ won |Final|stood still|result/i)
    expect(words).not.toMatch(/ in \d+ (h|min)/)
    expect(words).toContain(PLAY_MONEY_NOTICE)
    expect(s).toMatchSnapshot()

    server.initialGame.mockResolvedValue({ game: g, missing: false, now: PRETIP_NOW })
    const res = (await gameImage({ params: Promise.resolve({ id: ATL_BOS }) })) as Response
    // A game that is not final never reads its night.
    expect(server.initialStory).not.toHaveBeenCalled()
    await png(res, 'game-atl-bos-pretip')
    expect(res.headers.get('cache-control')).toBe('public, no-transform, max-age=60')
  })

  it('a live game: the live face, its price, then who moves it, and no countdown', async () => {
    const g = detail()
    const now = Math.floor(Date.parse(g.updatedAt) / 1000)
    const card = gameCardOf(g, NIGHT, now)
    const s = summary(card)
    expect(s.row).toBe('live')
    expect(card.caption).toBe("CLE's chance")
    expect(card.lines[0]).toBe(
      "CLE's chance to win 77% · our model 74% · open until our first read of the final",
    )
    expect(card.lines[1]).toBe(
      'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.',
    )
    expect(card.tally).toBe('No fan trades yet: be the first to move it · our bot 0 · fans 0')
    expect(text(card)).not.toMatch(/ won |closes in/)
    expect(s).toMatchSnapshot()

    server.initialGame.mockResolvedValue({ game: g, missing: false, now })
    const res = (await gameImage({ params: Promise.resolve({ id: g.id }) })) as Response
    expect(server.initialStory).not.toHaveBeenCalled()
    await png(res, 'game-cle-live')
  })

  it('a final game its night does not list yet: the game face, no night frame', () => {
    const g = finalDetail(ATL_BOS)
    const card = gameCardOf(g, { ...NIGHT, games: [] }, MORNING)
    expect(card.lines.join(' ')).not.toMatch(/low:/)
    expect(card.settled).toBe(false)
    expect(cardCacheControl(card)).toBe('public, no-transform, max-age=60')
  })
})

describe('no data: the brand card, never a guessed face', () => {
  it('a game the API did not answer for: kept by nobody', async () => {
    server.initialGame.mockResolvedValue({ game: undefined, missing: false, now: MORNING })
    const res = (await gameImage({ params: Promise.resolve({ id: ATL_BOS }) })) as Response
    await png(res, 'game-no-data')
    expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
  })

  it('a final game whose night did not answer: its game face, kept by nobody', async () => {
    server.initialGame.mockResolvedValue({
      game: finalDetail(MIL_DET),
      missing: false,
      now: MORNING,
    })
    server.initialStory.mockResolvedValue(null)
    const res = (await gameImage({ params: Promise.resolve({ id: MIL_DET }) })) as Response
    await png(res, 'game-mil-det-night-unread')
    expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
  })

  it('a night whose read failed or was late: the brand card, kept by nobody', async () => {
    server.nightStory.mockResolvedValue({ kind: 'unknown' })
    const res = (await nightImage({ params: Promise.resolve({ date: '2026-11-29' }) })) as Response
    await png(res, 'night-empty')
    // The production finding (12-01): the URL the page names (with its ?<hash>) had been asked
    // first, while the read was cold, and its brand card was kept; the bare path, asked later,
    // drew the night. A brand card standing in for a read is never kept.
    expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
    expect(server.nightStory).toHaveBeenCalledWith('2026-11-29', OG_READ_MS)
  })

  it('a night that answered with no final game, and a date that is no date: kept a minute', async () => {
    server.nightStory.mockResolvedValue({ kind: 'none' })
    const none = (await nightImage({ params: Promise.resolve({ date: '2026-12-02' }) })) as Response
    expect(none.headers.get('cache-control')).toBe('public, no-transform, max-age=60')
    const bad = (await nightImage({ params: Promise.resolve({ date: 'not-a-date' }) })) as Response
    expect(bad.headers.get('cache-control')).toBe('public, no-transform, max-age=60')
    // A date that is no date is never read.
    expect(server.nightStory).toHaveBeenCalledTimes(1)
  })

  it('a final game whose found night does not list it yet: its game face, kept by nobody', async () => {
    server.initialGame.mockResolvedValue({
      game: finalDetail(ATL_BOS),
      missing: false,
      now: MORNING,
    })
    // A found night is kept 10 min per instance, so a game that just went final can be missing.
    const without = { ...NIGHT, games: NIGHT.games.filter((x) => x.id !== ATL_BOS) }
    server.initialStory.mockResolvedValue({ night: without, game: pickStory(without) })
    const res = (await gameImage({ params: Promise.resolve({ id: ATL_BOS }) })) as Response
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
  })

  it('a final game: both reads share one OG_READ_MS budget, not one each', async () => {
    let clock = Date.parse('2026-11-28T15:00:00Z')
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      server.initialGame.mockImplementation(async () => {
        clock += 6_000
        return { game: finalDetail(MIL_DET), missing: false, now: MORNING }
      })
      server.initialStory.mockResolvedValue(null)
      await gameImage({ params: Promise.resolve({ id: MIL_DET }) })
      expect(server.initialStory).toHaveBeenLastCalledWith('2026-11-27', OG_READ_MS - 6_000)
      // A game read that used the whole budget leaves the night none.
      server.initialGame.mockImplementation(async () => {
        clock += OG_READ_MS + 1_000
        return { game: finalDetail(MIL_DET), missing: false, now: MORNING }
      })
      const res = (await gameImage({ params: Promise.resolve({ id: MIL_DET }) })) as Response
      expect(server.initialStory).toHaveBeenLastCalledWith('2026-11-27', 0)
      expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
    } finally {
      spy.mockRestore()
    }
  })

  it("waits past a cold read (2-5 s), not a first frame's 1.5 s, and under the shared read cap", () => {
    expect(OG_READ_MS).toBeGreaterThan(INITIAL_TIMEOUT_MS)
    expect(OG_READ_MS).toBeGreaterThanOrEqual(HERO_STORY_MS)
    expect(OG_READ_MS).toBeLessThan(STORY_READ_CAP_MS)
  })
})

describe('the fonts: the committed files, served from this site', () => {
  it('reads Space Grotesk 500/600 and JetBrains Mono 400/500 from assets/fonts', async () => {
    const fonts = (await ogFonts()) ?? []
    expect(fonts.map((f) => `${f.name} ${f.weight}`)).toEqual([
      'Space Grotesk 500',
      'Space Grotesk 600',
      'JetBrains Mono 400',
      'JetBrains Mono 500',
    ])
    for (const [k, f] of OG_FONT_FILES.entries()) {
      const file = join(process.cwd(), 'assets', 'fonts', f.file)
      expect(fonts[k]?.data.byteLength).toBe(statSync(file).size)
      // WOFF 1, which Satori reads (it reads no WOFF2).
      expect(readFileSync(file).subarray(0, 4).toString('latin1')).toBe('wOFF')
    }
  })
})
