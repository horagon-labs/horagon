// The first screen's words and picks (first-screen v2 §7.1-§7.3, §10, R25, R29-R31; S9): the H1
// by tense, the CTA block by state, the hero face's frames, readout, spoken words and disclosure.
// Every number on the hero comes from GET /nights `moments` (the real ET 11-27 night's story,
// ATL @ BOS), so the tests change a moment and watch the words follow. The fallbacks never say
// more than the data they stand in for.
import { readFileSync } from 'node:fs'
import type { Game, Night, NightGame, PracticeResponse } from '@horagon/sdk'
import { NightSchema } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  CheckFallback,
  CheckLink,
  CtaBlock,
  CtaFallback,
  HeroFace,
  HeroFallback,
} from '../components/first-screen'
import { at, game, market } from '../lib/chrono/fixtures'
import { PRACTICE_MINUTES } from '../lib/chrono/practice'
import {
  CHECK_FALLBACK,
  CTA_FALLBACK,
  type CtaData,
  checkLine,
  ctaOf,
  disclosure,
  faceLabel,
  H1_ALTERNATE,
  H1_IDLE,
  H1_OPEN,
  heroFace,
  heroFrames,
  heroTitle,
  MOMENT_LABEL,
  momentLine,
  momentSpoken,
  nightWhose,
  restFrame,
} from '../lib/server/hero'
import { storyOfNight } from '../lib/server/story'

const NIGHT: Night = NightSchema.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../tests/fixtures/nights/2026-11-27.night.json', import.meta.url),
      'utf8',
    ),
  ),
)
const STORY = storyOfNight(NIGHT) as { night: Night; game: NightGame }
const G = STORY.game
/** Sat, Nov 28, 10:00 AM ET: the morning after. */
const MORNING = at('2026-11-28T15:00:00Z')
/** Words as read: no-break spaces as plain ones. */
const sp = (s: string | null | undefined) => s?.replace(/ /g, ' ')
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/ /g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

describe('the H1 by tense (§7.1, R29)', () => {
  it('asks "to win" while nothing is open and "right now" once a market is', () => {
    for (const s of ['rest', 'later', 'after'] as const) expect(heroTitle(s)).toBe(H1_IDLE)
    for (const s of ['preopen', 'live'] as const) expect(heroTitle(s)).toBe(H1_OPEN)
    expect(H1_IDLE).toBe("What is your team's chance to win?")
    // The fresh-eyes candidate is kept as a constant for the human test, never rendered.
    expect(H1_ALTERNATE).toBe("What did last night's score mean?")
  })
})

describe('the story the hero tells is picked by rule from /nights', () => {
  it('is ATL @ BOS on ET 11-27: the night that moved, at the lowest low', () => {
    expect(`${G.away} @ ${G.home}`).toBe('ATL @ BOS')
    expect(G.winner).toBe('ATL')
    expect(restFrame(G)).toBe('low')
    expect(heroFrames(G)).toEqual(['open', 'low', 'firstLead', 'cap', 'final'])
  })
})

describe('the readout, the chips and the spoken words come from `moments`', () => {
  it('says each moment from its own record', () => {
    const low = G.moments.low
    expect(low).not.toBeNull()
    expect(momentLine(G, 'low')).toBe('Low · Q3 6:07 · ATL down 53–65 · 6%')
    expect(momentLine(G, 'cap')).toBe(
      'Stood still · Q4 2:37 · 69% · our bot had used its budget for this game',
    )
    expect(momentLine(G, 'final')).toMatch(/^Final · ATL won 87–86 · closed at \d+%$/)
    expect(momentSpoken(G, 'low')).toBe("Low: Q3 6:07, ATL down 53 to 65, ATL's chance to win 6%")
  })

  it('follows a changed moment in the readout, the face label and the radio descriptions', () => {
    const low = G.moments.low as NonNullable<NightGame['moments']['low']>
    const moved: NightGame = {
      ...G,
      moments: { ...G.moments, low: { ...low, prob: 0.12, winnerScore: 50, loserScore: 61 } },
    }
    expect(momentLine(moved, 'low')).toBe('Low · Q3 6:07 · ATL down 50–61 · 12%')
    const html = renderToStaticMarkup(
      <HeroFace g={moved} night={{ date: NIGHT.date, upsets: NIGHT.upsets }} now={MORNING} />,
    )
    const label = /role="img" aria-label="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(label.replace(/&#x27;/g, "'")).toBe(faceLabel(moved, 'last night'))
    expect(label).toContain('ATL down 50 to 61')
    expect(label).toContain('12%')
    // Each radio is described by its moment's spoken words, from the same record.
    for (const f of heroFrames(moved)) {
      expect(html).toContain(`aria-describedby="hero-said-${f}"`)
      const said = new RegExp(`<span id="hero-said-${f}" hidden="">([^<]*)</span>`).exec(html)?.[1]
      expect(said?.replace(/&#x27;/g, "'")).toBe(momentSpoken(moved, f))
    }
  })

  it('renders one native radio per frame, the rest frame checked, labelled by MOMENT_LABEL', () => {
    const html = renderToStaticMarkup(
      <HeroFace g={G} night={{ date: NIGHT.date, upsets: NIGHT.upsets }} now={MORNING} />,
    )
    expect(html).toMatch(/<fieldset [^>]*data-moment-chips/)
    const radios = [...html.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0])
    expect(radios).toHaveLength(5)
    expect(radios.filter((r) => r.includes('checked'))).toEqual([
      expect.stringContaining('value="low"'),
    ])
    for (const f of heroFrames(G)) expect(text(html)).toContain(MOMENT_LABEL[f])
    // The face's frames: the rest one shown without :has(), the others hidden by CSS.
    expect(html).toMatch(/data-moment-frame="low" data-rest=""/)
  })

  it('pins the final needle at 100 once the result is on chain, and engraves "Last night" only then', () => {
    expect(heroFace(G, 'final', MORNING, true)?.price).toBe(1)
    expect(heroFace(G, 'final', MORNING, true)?.engraving).toBe('last-night')
    expect(heroFace(G, 'low', MORNING, false)?.engraving).toBeNull()
    expect(heroFace(G, 'low', MORNING, true)?.price).toBeCloseTo(G.moments.low?.prob ?? 0)
  })
})

describe("the disclosure, right after the price, from the night's own call counts (§5.3)", () => {
  it('says the bot moved every call when only it called', () => {
    expect(G.calls).toMatchObject({ agent: 29, fans: 0, others: 0 })
    expect(disclosure(G)).toBe(
      "Every move on this dial was our disclosed bot's (horagon:bot), trading toward our win model until fans arrive. It never counts as a fan.",
    )
  })

  it('counts the calls when fans or other bots called, and says so when no one did', () => {
    expect(disclosure({ calls: { agent: 10, fans: 3, fanWallets: 2, others: 2 } })).toBe(
      'Our disclosed bot (horagon:bot) made 10 of the 15 calls on this dial, trading toward our win model; fans made 3, other bots 2. It never counts as a fan.',
    )
    expect(disclosure({ calls: { agent: 0, fans: 0, fanWallets: 0, others: 0 } })).toMatch(
      /^No call moved this market/,
    )
  })

  it('sits in the hero right after the readout that names the price', () => {
    const html = renderToStaticMarkup(
      <HeroFace g={G} night={{ date: NIGHT.date, upsets: NIGHT.upsets }} now={MORNING} />,
    )
    expect(html.indexOf('data-disclosure')).toBeGreaterThan(html.indexOf('data-readout'))
  })
})

// --- The CTA block by state (§7.3, R30) ---

const tip = (s: number) => new Date(s * 1000).toISOString()
const slate = (now: number): Game[] => [
  game({
    id: 'nba-1',
    away: 'MIA',
    home: 'NYK',
    status: 'scheduled',
    period: 0,
    clockSecs: null,
    homeScore: 0,
    awayScore: 0,
    scheduledTipoff: tip(now + 9 * 3600),
    markets: [],
  }),
]
const live = (now: number): Game[] => [
  game({
    id: 'nba-1',
    status: 'live',
    scheduledTipoff: tip(now - 1800),
    markets: [market({ status: 'open', price: 0.6, priceTs: now - 5, endTs: now + 7200 })],
  }),
]
const RUN = (now: number, status: 'live' | 'scheduled', in_ = 0): Game =>
  game({
    id: 'practice-401910007p0',
    league: 'PRACTICE',
    status,
    away: 'MEM',
    home: 'CLE',
    scheduledTipoff: tip(now + in_),
  })
const practice = (p: Partial<PracticeResponse>): PracticeResponse => ({
  current: null,
  nextAt: null,
  counterparty: 'none',
  ...p,
})
/** Sat, Nov 28, 10:00 AM ET. */
const NOW = MORNING
const cta = (d: Partial<CtaData>) =>
  ctaOf({ state: 'later', games: [], upcoming: null, practice: null, now: NOW, ...d })

describe('the CTA block by state, first match wins (§7.3)', () => {
  const all = {
    open: cta({ state: 'live', games: live(NOW) }),
    practiceNow: cta({ practice: practice({ current: RUN(NOW, 'live') }) }),
    practiceSoon: cta({ practice: practice({ current: RUN(NOW, 'scheduled', 300) }) }),
    practiceNext: cta({ games: slate(NOW), practice: practice({ nextAt: NOW + 47 * 60 }) }),
    tonight: cta({ games: slate(NOW) }),
    rest: cta({ noneAhead: true }),
  }

  it('S3/S4: the count of open markets, to the first open row', () => {
    expect(all.open).toEqual({
      kind: 'open',
      label: '1 market open now · Pick a game',
      href: '#first-open',
      sub: null,
    })
  })

  it('a run on the court (or within 10 min of tip-off): "Play along now", to its game page', () => {
    expect(all.practiceNow.kind).toBe('practice-now')
    expect(all.practiceNow.label).toBe('Play along now')
    expect(all.practiceNow.href).toBe('/game/practice-401910007p0')
    expect(sp(all.practiceNow.sub)).toBe(
      'MEM @ CLE, recorded Nov 18 · a real NBA game at 6× · on the court now',
    )
    expect(all.practiceSoon.sub).toMatch(/tip-off in 5 min$/)
  })

  it('between runs: the next practice tip-off, to /practice, with the run length', () => {
    expect(all.practiceNext.kind).toBe('practice-next')
    expect(sp(all.practiceNext.label)).toBe('Play along at 10:47 AM ET')
    expect(all.practiceNext.href).toBe('/practice')
    expect(sp(all.practiceNext.sub)).toBe(
      `in 47 min · a real NBA game from earlier this season, replayed 6× faster · about ${PRACTICE_MINUTES} min of play`,
    )
  })

  it("no practice: tonight's games and when the first market opens, else the next game night", () => {
    expect(all.tonight.kind).toBe('tonight')
    expect(all.tonight.label).toBe("See tonight's 1 game")
    expect(sp(all.tonight.sub)).toBe('First market opens 6:00 PM ET · in 8 h')
    expect(all.rest).toEqual({
      kind: 'rest',
      label: 'See the next game night',
      href: '#tonight',
      sub: 'No game night is on the schedule yet.',
    })
  })

  it('renders as one plain link with its subline, and no "!" anywhere', () => {
    for (const c of Object.values(all)) {
      const html = renderToStaticMarkup(<CtaBlock cta={c} />)
      expect(html).toMatch(new RegExp(`<a href="${c.href}"`))
      expect(text(html)).not.toContain('!')
    }
  })

  // §10: a fallback never says more than the data it stands in for, so it never takes more lines.
  it('the fallbacks are never longer than the data lines', () => {
    for (const c of Object.values(all)) {
      expect(CTA_FALLBACK.label.length).toBeLessThanOrEqual(c.label.length)
      if (c.sub) expect(CTA_FALLBACK.sub.length).toBeLessThanOrEqual(c.sub.length)
    }
    for (const head of [
      'Last night · Fri, Nov 27',
      'Tonight · Fri, Nov 27',
      'Last game night · Wed, Nov 25',
    ]) {
      const whose = nightWhose(head, '2026-11-25')
      expect(CHECK_FALLBACK.length).toBeLessThanOrEqual(checkLine(whose).length)
    }
    // Same boxes: the fallback and the data share their classes, so their sizes match.
    const box = (html: string) => /class="([^"]*)"/.exec(html)?.[1]
    expect(box(renderToStaticMarkup(<CtaFallback />))).toBe(
      box(renderToStaticMarkup(<CtaBlock cta={all.rest} />)),
    )
    expect(box(renderToStaticMarkup(<CtaFallback settled />))).toBe(
      box(renderToStaticMarkup(<CtaBlock cta={all.rest} />)),
    )
  })

  // A fallback may stay for good (the data never came): its line must not read as a check that
  // is still running, and it must stay true whatever the data would have said.
  it('the CTA fallback says a static, true line, never a check in progress', () => {
    const progress = /check|load|wait|fetch|getting|finding|…|\.\.\./i
    expect(CTA_FALLBACK.sub).not.toMatch(progress)
    expect(sp(CTA_FALLBACK.sub)).toBe('A real NBA game, replayed 6× faster')
    for (const settled of [false, true]) {
      const html = renderToStaticMarkup(<CtaFallback settled={settled} />)
      expect(text(html), String(settled)).not.toMatch(progress)
      expect(text(html)).toContain(sp(CTA_FALLBACK.sub))
    }
    // While the data may still stream in, nothing to go to; settled, a plain link to /practice.
    const pending = renderToStaticMarkup(<CtaFallback />)
    expect(pending).toMatch(/<button type="button" disabled=""/)
    expect(pending).not.toContain('<a ')
    const settled = renderToStaticMarkup(<CtaFallback settled />)
    expect(settled).toContain('href="/practice"')
    expect(settled).toContain('data-cta-settled')
    expect(settled).not.toContain('disabled')
    const check = renderToStaticMarkup(<CheckLink market={G.market} whose="last night's" />)
    expect(text(renderToStaticMarkup(<CheckFallback />))).toBe(CHECK_FALLBACK)
    expect(check).toContain('data-check="link"')
    // The hero's fallback has no words, only the face's dial marks, and is hidden from AT.
    const hero = renderToStaticMarkup(<HeroFallback />)
    expect(text(hero)).toBe('0 50 100')
    expect(hero).toMatch(/^<div [^>]*aria-hidden="true"/)
  })
})
