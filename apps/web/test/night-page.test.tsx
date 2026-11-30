// The night's page (UI v2 M6): /nights/{date} is the URL a night's share image unfurls for. It
// renders on the server from GET /nights/{date} alone: the story game's kept face with the share
// image's own words, the night's counts and a link to every final game. A night whose read
// answered with no final game says so; a failed or late read says only that the record did not
// load (no absence words from a read that did not answer); a date that is no date is not found. With NIGHT_OUT naming a folder outside
// the repo, the story night's markup is also written there, to look at in the real layout.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Night, NightSchema } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nightCard } from '../lib/og-card'
import { pickStory } from '../lib/server/story'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
const nav = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
}))
vi.mock('next/navigation', () => nav)
const server = vi.hoisted(() => ({ nightStory: vi.fn() }))
vi.mock('../lib/server/api', () => server)

const page = await import('../app/nights/[date]/page')

const ROOT = join(process.cwd(), '..', '..')
const NIGHT: Night = NightSchema.parse(
  JSON.parse(
    readFileSync(join(ROOT, 'tests', 'fixtures', 'nights', '2026-11-27.night.json'), 'utf8'),
  ),
)
const STORY = pickStory(NIGHT)
const params = (date: string) => ({ params: Promise.resolve({ date }) })
const render = async (date: string) => renderToStaticMarkup(await page.default(params(date)))
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

beforeEach(() => {
  server.nightStory.mockReset()
})

describe('a night with its story (ET 11-27)', () => {
  it('draws the story game at the Final frame with the share image words, in that order', async () => {
    server.nightStory.mockResolvedValue({ kind: 'found', story: { night: NIGHT, game: STORY } })
    const html = await render('2026-11-27')
    const card = STORY ? nightCard(NIGHT, STORY, Math.floor(Date.now() / 1000)) : null
    if (!card) throw new Error('no card')
    expect(server.nightStory).toHaveBeenCalledWith('2026-11-27')
    expect(html).toContain(
      '<h1 class="text-24 font-semibold text-balance text-ink">Night of Fri, Nov 27</h1>',
    )
    expect(html).toContain('data-row="final"')
    expect(words(html)).toContain("The night's 11 final games")
    const text = words(html)
    // The low (a price), then at once who moved the price, as on the share image.
    const low = text.indexOf("ATL's low: 6% at Q3 6:07, down 53–65")
    const lead = text.indexOf(card.lines.at(-1) ?? '?')
    expect(low).toBeGreaterThan(-1)
    expect(lead).toBeGreaterThan(low)
    expect(card.lines.at(-1)).toMatch(/our disclosed bot/)
    expect(text).toContain('11 of 11 results final on chain')
    expect(text).toContain('Our bot reached its per-game cap in 7 of 11')
    const out = process.env.NIGHT_OUT
    if (out) {
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, 'night-2026-11-27.html'), html)
    }
  })

  it('links to every final game of the night, the story first in its heading', async () => {
    server.nightStory.mockResolvedValue({ kind: 'found', story: { night: NIGHT, game: STORY } })
    const html = await render('2026-11-27')
    for (const g of NIGHT.games) expect(html).toContain(`href="/game/${g.id}"`)
    expect(html.match(/href="\/game\//g)).toHaveLength(NIGHT.games.length + 1)
    expect(html).toContain(`ATL 87–86 BOS`)
    // Server only: no client module, no inline handler.
    expect(
      readFileSync(join(process.cwd(), 'app', 'nights', '[date]', 'page.tsx'), 'utf8'),
    ).not.toMatch(/^'use client'/)
    expect(html).not.toMatch(/ on[a-z]+=/)
  })

  it('names the night and its story in the metadata', async () => {
    server.nightStory.mockResolvedValue({ kind: 'found', story: { night: NIGHT, game: STORY } })
    const m = await page.generateMetadata(params('2026-11-27'))
    expect(m.title).toBe('Night of Fri, Nov 27')
    expect(String(m.description)).toMatch(/^ATL @ BOS: Result final on chain · ATL won 87–86/)
    expect(m.twitter).toMatchObject({ card: 'summary_large_image' })
  })
})

describe('no story', () => {
  it('says there is no final game yet, and offers tonight', async () => {
    server.nightStory.mockResolvedValue({ kind: 'none' })
    const html = await render('2026-11-29')
    expect(words(html)).toContain('No final game on the record for this night yet.')
    expect(html).toContain('href="/"')
    expect(html).not.toContain('data-kept-face')
  })

  it('says nothing about absence when the read failed or was late', async () => {
    server.nightStory.mockResolvedValue({ kind: 'unknown' })
    const html = await render('2026-11-27')
    const text = words(html)
    expect(text).toContain("This night's record did not load. Reload the page in a moment.")
    expect(text).not.toMatch(/\bno final\b|\bnone\b|\bnot on\b|\bno games?\b/i)
    expect(html).not.toContain('data-kept-face')
    const m = await page.generateMetadata(params('2026-11-27'))
    expect(String(m.description)).toBe('Night of Fri, Nov 27, as the record keeps it.')
    expect(String(m.description)).not.toMatch(/\bno final\b/i)
  })

  it.each(['not-a-date', '2026-13-45', '26-11-27'])(
    'a date that is no date: %s is not found',
    async (d) => {
      await expect(render(d)).rejects.toThrow('NEXT_NOT_FOUND')
      expect(server.nightStory).not.toHaveBeenCalled()
    },
  )
})

describe('the words keep the house rules', () => {
  it('has no banned word and no exclamation mark', async () => {
    server.nightStory.mockResolvedValue({ kind: 'found', story: { night: NIGHT, game: STORY } })
    const text =
      words(await render('2026-11-27')) +
      words(
        await (async () => {
          server.nightStory.mockResolvedValue({ kind: 'none' })
          return render('2026-11-29')
        })(),
      )
    expect(text).not.toMatch(/\b(bet|wager|odds|gamble|luck)\b/i)
    expect(text).not.toContain('!')
  })
})
