// First-screen v2 S7, "The kept face engine": `faceModel` (lib/chrono/face.ts) and the server
// `KeptFace`. One test per row of the §2.3 map (its data-* signature and its words), the pairwise
// shape grammar of §2.2, the density budget of §2.4 at every size, the parity with the client
// Dial on every DialState, the served ET 11-27 night drawn frame by frame, and the glyphs.
import { readFileSync } from 'node:fs'
import { DEFAULT_DISPUTE_WINDOW_SECS, type NightGame, NightSchema } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Dial } from '../components/chrono/dial'
import { KeptFace } from '../components/chrono/kept-face'
import {
  AGENTS_SET_PRICE,
  BOT_SETS_PRICE,
  CHALLENGED_RIM_PX,
  FACE_DENSITY,
  FACE_SIZES,
  type FaceInput,
  type FaceMark,
  type FaceModel,
  type FaceSurface,
  faceModel,
  faceShapes,
  MIN_DASH_PX,
  MIN_MARK_PX,
  MIN_STROKE_PX,
  PRACTICE_FACE_LINE,
  RING_BAND_OUTER,
  rotateAt,
  STALE_LINE,
  WEDGE_MIN_GAP,
  WEIGHT_STEP,
} from '../lib/chrono/face'
import {
  challengeShare,
  faceFromGame,
  faceFromNight,
  frozenShare,
  nightFrames,
  nightModelAt,
} from '../lib/chrono/face-data'
import { faceSamples, type SampleKey } from '../lib/chrono/face-samples'
import { activity, game, market, NOW } from '../lib/chrono/fixtures'
import { priceToAngle } from '../lib/chrono/geometry'
import { DIAL_STATES, type DialState } from '../lib/chrono/state'
import { PRE_OPEN_SECS } from '../lib/chrono/tracks'

const NIGHT = NightSchema.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../tests/fixtures/nights/2026-11-27.night.json', import.meta.url),
      'utf8',
    ),
  ),
)
const gameOf = (id: string): NightGame => {
  const g = NIGHT.games.find((x) => x.id === id)
  if (!g) throw new Error(`no ${id}`)
  return g
}
const ATL_BOS = gameOf('nba-401909330')
const MIA_NYK = gameOf('nba-401909326')
const GSW_POR = gameOf('nba-401909336')
const S = faceSamples(ATL_BOS)

const render = (input: FaceInput, surface: FaceSurface = 'game', size?: number, words = true) =>
  renderToStaticMarkup(<KeptFace input={input} surface={surface} size={size} words={words} />)

/** Every drawn meaning in the markup, with its band, primitive and form. */
function shapesIn(html: string) {
  return [
    ...html.matchAll(
      /data-meaning="([^"]+)" data-band="([^"]+)" data-primitive="([^"]+)" data-form="([^"]+)"/g,
    ),
  ].map(([, meaning, band, primitive, form]) => ({
    meaning: meaning as string,
    sig: `${band}|${primitive}|${form}`,
  }))
}
const meanings = (html: string) => shapesIn(html).map((s) => s.meaning)
const sigOf = (html: string, meaning: string) =>
  shapesIn(html).find((s) => s.meaning === meaning)?.sig
const linesOf = (html: string) =>
  [...html.matchAll(/<p(?: class="[^"]*")?>([^<]*)<\/p>/g)].map((m) =>
    (m[1] as string).replaceAll('&#x27;', "'"),
  )
const needleAt = (html: string, kind = 'price') =>
  new RegExp(`<g transform="([^"]+)"[^>]*data-needle="${kind}"`).exec(html)?.[1]

describe('the map, one row at a time (§2.3): its signature and its words', () => {
  const row = (key: SampleKey, surface: FaceSurface = 'game') => {
    const html = render(S[key], surface)
    return { html, m: meanings(html), lines: linesOf(html) }
  }

  it('1 scheduled: ▲ and the inner dashed model arc, an empty track, no needle', () => {
    const { html, m, lines } = row('scheduled')
    expect(html).toContain('data-row="scheduled"')
    expect(m).toEqual(expect.arrayContaining(['case-nba', 'model', 'model-arc']))
    expect(m).not.toContain('needle')
    expect(html).not.toContain('data-ring')
    expect(sigOf(html, 'model-arc')).toBe('inner|arc|dash-7-4')
    expect(html).toContain('data-track="track"')
    expect(lines[0]).toBe('Trading opens 12:20 AM ET · in 3 h 12 min')
    // Past its open and inside the 2 min grace: no countdown clamped to "in 1 min".
    const due = faceModel(
      faceFromGame({
        game: game({
          status: 'scheduled',
          scheduledTipoff: new Date((NOW + PRE_OPEN_SECS - 60) * 1000).toISOString(),
          markets: [],
        }),
        now: NOW,
      }),
      { surface: 'game' },
    )
    expect(due.row).toBe('scheduled')
    expect(due.lines[0]).toBe('Trading opens 9:07 PM ET · any moment now')
  })

  it('2 opening late: a dashed track, ▲, no needle; "No market" once the game started', () => {
    const { html, m, lines } = row('opening-late')
    expect(html).toContain('data-track="dash-2-4"')
    expect(m).toContain('model')
    expect(m).not.toContain('needle')
    expect(m).not.toContain('model-arc')
    expect(lines[0]).toBe('Opening late')
    const never = row('no-market')
    expect(never.html).toContain('data-row="no-market"')
    expect(never.html).toContain('data-track="track"')
    expect(never.m).not.toContain('needle')
    expect(never.lines[0]).toBe('No market for this game')
  })

  it('3 market open: the needle exactly on ▲, a live ring at its share', () => {
    const { html, lines } = row('market-open')
    const f = faceModel(S['market-open'], { surface: 'game' })
    expect(f.needles[0]?.angle).toBe(f.model?.angle)
    expect(sigOf(html, 'ring-live')).toBe('ring|stroke|solid')
    expect(lines[0]).toBe('Market open · tip-off in 42 min')
  })

  it('4 live: a live ring, the needle in live blue; the closing ring heavier, its ticks blinking', () => {
    const { html, lines } = row('live')
    expect(sigOf(html, 'ring-live')).toBe('ring|stroke|solid')
    expect(html).toMatch(/class="stroke-live" data-needle="price"/)
    expect(lines[0]).toBe(
      "CLE's chance to win 77% · our model 74% · open until our first read of the final",
    )
    const closing = row('closing')
    expect(sigOf(closing.html, 'ring-closing')).toBe('ring|stroke|heavy')
    expect(closing.html).toMatch(/class="stroke-ink-muted animate-blink" data-ticks/)
    expect(closing.lines[0]).toBe("CLE's chance to win 77% · our model 74% · closes in 4:12")
  })

  it('5 a run: the live face, and the run in words, never an arrow glyph', () => {
    const { html, lines } = row('run')
    expect(html).toContain('data-row="run"')
    expect(lines[0]).toBe('CLE 10–0 run · CLE from 74% to 77%')
  })

  it('6 who moved the price: words only, the needle has no tails', () => {
    const { m, lines } = row('who-moved')
    expect(m.filter((x) => x.startsWith('needle'))).toEqual(['needle'])
    expect(lines[1]).toBe(`${BOT_SETS_PRICE} Calls so far: 12 by our bot · 0 by fans`)
  })

  it("6 who moved the price: Horagon's fleet agents are named as ours, never as other bots", () => {
    const t = (swaps: number) => ({ swaps, wallets: 1, volumeUsdc: '1' })
    const face = (fans: number) =>
      linesOf(
        render(
          faceFromGame({
            game: game(),
            market: market(),
            now: NOW,
            activity: activity({
              agent: { ...t(40), wallet: '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z' },
              fans: t(fans),
              others: t(14),
              fleet: t(12),
            }),
          }),
        ),
      )
    expect(face(0)[1]).toBe(
      `${AGENTS_SET_PRICE} Calls so far: 40 by our bot · 12 by our fleet agents · 0 by fans · 2 by other bots`,
    )
    expect(face(3)[1]).toBe(
      'Calls so far: 40 by our bot · 12 by our fleet agents · 3 by fans · 2 by other bots',
    )
    expect(face(0)[1]).not.toContain('14 by other bots')
  })

  it('7 stood still: the stop-pin at the tip and the hollow wedge to ▲ past 4 points', () => {
    const { html, m, lines } = row('stood-still')
    expect(sigOf(html, 'stop-pin')).toBe('marks|circle|hollow')
    expect(sigOf(html, 'stood-still')).toBe('scale|sector|outline')
    expect(m).toContain('stood-still')
    expect(lines[0]).toBe(
      'Price stood still from Q3 5:00 · our bot had used its budget for this game',
    )
    // Inside the bot's band (a gap of 4 points or less) the pin stays and the wedge does not.
    const near = render({
      ...S['stood-still'],
      model: (S['stood-still'].price ?? 0) + WEDGE_MIN_GAP - 0.001,
    })
    expect(meanings(near)).toContain('stop-pin')
    expect(meanings(near)).not.toContain('stood-still')
    // No cap, no pin: a flat stretch is never drawn as one.
    expect(meanings(render({ ...S['stood-still'], stoodStill: false }))).not.toContain('stop-pin')
    // No price time is no evidence that the price stood still.
    const unknown = faceFromGame({
      game: game(),
      market: market({ price: 0.62, priceTs: null }),
      now: NOW,
      activity: {
        agent: {
          wallet: 'Agent111111111111111111111111111111111111111',
          swaps: 12,
          wallets: 1,
          volumeUsdc: '600',
          cappedAt: NOW - 60,
          capKind: 'budget',
        },
        fans: { swaps: 0, wallets: 0, volumeUsdc: '0' },
        others: { swaps: 0, wallets: 0, volumeUsdc: '0' },
      },
    })
    expect(unknown.stoodStill).toBe(false)
    expect(faceModel(unknown, { surface: 'game' }).row).toBe('live')
  })

  it('8 your call asked: the filled pending band from needle to ghost, the phase words', () => {
    const { html, lines } = row('asked', 'sheet')
    expect(sigOf(html, 'pending')).toBe('inner|sector|fill-25')
    expect(sigOf(html, 'ghost')).toBe('hub|needle|dash-4-3')
    expect(lines[0]).toBe('Recording your call · 3 s')
  })

  it('9 unsure: the band turns to a dotted outline, no fill', () => {
    const { html, m, lines } = row('unsure', 'sheet')
    expect(sigOf(html, 'unsure')).toBe('inner|sector|dot-outline')
    expect(m).not.toContain('pending')
    expect(lines[0]).toBe('Your call may still land…')
  })

  it('10 receipt: the band clears, ◆ lands, ticks before (hollow) and after (filled)', () => {
    const { html, m, lines } = row('receipt', 'sheet')
    expect(m).not.toContain('pending')
    // Marks (§2.2), radial 6 units, in the room the pending band cleared.
    expect(sigOf(html, 'tick-before')).toBe('marks|bar|hollow')
    expect(sigOf(html, 'tick-after')).toBe('marks|bar|filled')
    expect(sigOf(html, 'entry')).toBe('marks|path|diamond')
    expect(lines[0]).toBe('Call recorded')
  })

  it('11 halted: the dashed 3 3 ring', () => {
    const { html, lines } = row('halted')
    expect(sigOf(html, 'ring-halted')).toBe('ring|stroke|dash-3-3')
    expect(html).toMatch(/stroke-dasharray="3 3"[^>]*data-ring/)
    expect(lines[0]).toBe('Trading halted')
  })

  it('12 closed: muted needle, CloseIndex at the close, the ring frozen at the share left', () => {
    const { html, m, lines } = row('closed')
    expect(m).toContain('close-index')
    expect(html).toMatch(/class="stroke-ink-muted" data-needle="price"/)
    // ATL @ BOS as the API served it: halted 4 s after the first Final read, 35 min before its
    // end_ts. Every figure is the night's own (endTs, closedAt, firstFinalReadTs, tip-off).
    expect(lines[0]).toBe(
      'Closed on chain 4 s after our first read of the final · 35 min before its time limit',
    )
    const closedTs = ATL_BOS.closedAt?.ts ?? Number.NaN
    const open = Date.parse(ATL_BOS.scheduledTipoff) / 1000 - PRE_OPEN_SECS
    const f = faceModel(S.closed, { surface: 'game' })
    expect(f.ring).toMatchObject({ meaning: 'ring-frozen', form: 'hairline', tone: 'muted' })
    expect(f.ring?.share).toBe(frozenShare(open, ATL_BOS.endTs, closedTs))
    expect(f.ring?.share).toBeCloseTo((ATL_BOS.endTs - closedTs) / (ATL_BOS.endTs - open), 9)
    expect(html).toContain('data-ring')
    // No halt block time: the close is the first Final read, said as such, and the ring freezes
    // there (S8 degrade), as the API answers with haltTs null.
    const first = ATL_BOS.firstFinalReadTs ?? Number.NaN
    const halted = { ...ATL_BOS.resolution, status: 'halted' as const }
    const degraded = faceModel(
      faceFromNight(
        {
          ...ATL_BOS,
          haltTs: null,
          closedAt: { ts: first, from: 'final-read' },
          resolution: halted,
        },
        'final',
        first,
      ) as FaceInput,
      { surface: 'game' },
    )
    expect(degraded.lines[0]).toBe(
      'Closed at our first read of the final · 35 min before its time limit',
    )
    expect(degraded.ring?.share).toBe(frozenShare(open, ATL_BOS.endTs, first))
    // No close read at all: no frozen share and no time-limit clause, never a guess.
    const none = faceModel(
      faceFromNight(
        { ...ATL_BOS, haltTs: null, closedAt: null, resolution: halted },
        'final',
        first,
      ) as FaceInput,
      { surface: 'game' },
    )
    expect(none.ring).toBeNull()
    expect(none.lines[0]).toBe('Closed after our first read of the final')
  })

  it('13 proposed: the needle dashed 6 4 to the proposed side, the dotted ring counting down', () => {
    const { html, m, lines } = row('proposed')
    expect(sigOf(html, 'needle-proposed')).toBe('hub|needle|dash-6-4')
    expect(needleAt(html)).toBe(rotateAt(135))
    // The needle turned to a side is no price: no "100%" beside it.
    expect(html).not.toContain('data-number')
    expect(sigOf(html, 'ring-challenge')).toBe('ring|stroke|dash-1.5-3')
    expect(m).toContain('close-index')
    expect(lines[0]).toBe('Result proposed · a guardian can challenge for 12:41 more')
    // The adapter's own share: 12:41 of the window left (proposedAt to challengeEndsAt).
    const window = DEFAULT_DISPUTE_WINDOW_SECS
    expect(S.proposed.challengeLeft).toBeCloseTo(761 / window, 9)
    expect(faceModel(S.proposed, { surface: 'game' }).ring?.share).toBeCloseTo(761 / window, 9)
    // It counts down: a minute on, a minute less of the ring; at the window's end, none.
    const ends = S.proposed.words.challengeEndsAt ?? Number.NaN
    expect(challengeShare(ends, ends - window, NOW + 60)).toBeCloseTo(701 / window, 9)
    expect(challengeShare(ends, ends - window, ends)).toBe(0)
    // No proposal time: no window to take a share of, so none is guessed.
    expect(challengeShare(ends, null, NOW)).toBeNull()
    // The night adapter reads the same fields: proposedAt is the API's, the open window is
    // synthetic (no game on the ET 11-27 night is still proposed).
    const proposedAt = ATL_BOS.resolution.proposedAt ?? Number.NaN
    const night = faceFromNight(
      {
        ...ATL_BOS,
        resolution: {
          ...ATL_BOS.resolution,
          status: 'proposed',
          challengeEndsAt: proposedAt + window,
        },
      },
      'final',
      proposedAt + window - 761,
    ) as FaceInput
    expect(night.challengeLeft).toBeCloseTo(761 / window, 9)
    expect(faceModel(night, { surface: 'hero', size: 200 }).lines[0]).toBe(
      'Result proposed · a guardian can challenge for 12:41 more',
    )
  })

  it('14 challenged: the 2 px error rim', () => {
    const { html, lines } = row('challenged')
    expect(sigOf(html, 'case-challenged')).toBe('case|rim|heavy')
    expect(html).toMatch(/<g class="stroke-error" fill="none" data-rim/)
    expect(lines[0]).toBe('Result under review')
  })

  it('15 final: the needle pinned, the ring removed, the CloseIndex kept, no number', () => {
    const { html, m, lines } = row('final')
    expect(needleAt(html)).toBe(rotateAt(135))
    expect(html).not.toContain('data-ring')
    expect(m).toContain('close-index')
    expect(html).not.toContain('data-number')
    expect(lines[0]).toBe('Result final on chain · CLE won 101–99 · house seed returned')
  })

  it('16 Practice: the double ink rim, the speed engraved at 6 o’clock, its words', () => {
    const { html, lines } = row('practice')
    expect(sigOf(html, 'case-practice')).toBe('case|rim|double')
    expect(
      (html.match(/<circle cx="100" cy="100" r="9\d(?:\.\d+)?" stroke-width/g) ?? []).length,
    ).toBe(2)
    expect(sigOf(html, 'engraving')).toBe('case|text|engraved')
    expect(html).toMatch(/data-engraving[^>]*>6×<\/text>/)
    expect(lines).toContain(PRACTICE_FACE_LINE)
  })

  it('aux: void, stale, loading and last night', () => {
    const v = row('void')
    expect(v.m).not.toContain('needle')
    expect(v.m).not.toContain('model')
    expect(v.lines[0]).toBe('Game postponed')
    const stale = row('stale')
    expect(sigOf(stale.html, 'stale')).toBe('case|arc|error-arc')
    expect(stale.html).toMatch(/<path d="M [^"]+"[^>]*data-rim/)
    expect(stale.lines[0]).toBe(STALE_LINE)
    const loading = render(S.loading, 'game', undefined, false)
    expect(loading).toContain('aria-label="Loading"')
    expect(meanings(loading)).toEqual(['case-nba', 'scale'])
    expect(loading).not.toContain('data-number')
    const last = row('last-night', 'hero')
    expect(sigOf(last.html, 'engraving')).toBe('case|text|engraved')
    expect(last.html).toMatch(/data-engraving[^>]*>Last night<\/text>/)
    expect(last.html).not.toMatch(/\b(stroke|fill|text)-live\b/)
    expect(last.lines[0]).toBe('Result final on chain · ATL won 87–86 · house seed returned')
    // A holder's ◆ on last night's face is ink: a quiet face carries no Live blue.
    const held = render({ ...S['last-night'], entry: 0.4 }, 'hero', 200)
    expect(held).toMatch(/class="fill-ink" data-entry/)
    expect(held).not.toMatch(/\b(stroke|fill|text)-live\b/)
    expect(render({ ...S.live, entry: 0.4 })).toMatch(/class="fill-live" data-entry/)
  })

  it('names the side beside the number at every size: in the face from 224 px, under it below', () => {
    const at = (size: number) =>
      renderToStaticMarkup(
        <KeptFace input={S.live} surface="hero" size={size} caption="CLE's chance" />,
      )
    for (const size of [200, 240, 320]) {
      const html = at(size)
      expect(html.match(/data-caption/g), String(size)).toHaveLength(1)
      expect(html).toContain('CLE&#x27;s chance')
      // Inside the dial's box (closed by the number's and the box's </div>) or after it.
      const inside = html.indexOf('data-caption') < html.indexOf('</div></div>')
      expect(inside, String(size)).toBe(size >= 224)
    }
  })

  it('says the big number to assistive tech on every face that draws one', () => {
    // The number and its caption are aria-hidden: the words (or, without them, the label) must
    // carry the price. What a screen reader can reach: the text outside aria-hidden, and labels.
    const heard = (html: string) => {
      const box = html.indexOf('<div aria-hidden="true"')
      const end = html.search(/<figcaption|<\/figure>/)
      const open = box < 0 ? html : html.slice(0, box) + html.slice(end)
      const below = open.replace(/<div aria-hidden="true"[^>]*data-caption[^>]*>[^<]*<\/div>/, '')
      return (
        below.replace(/<[^>]*>/g, ' ') +
        [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' ')
      ).replaceAll('&#x27;', "'")
    }
    let spoken = 0
    for (const key of Object.keys(S) as SampleKey[]) {
      for (const surface of Object.keys(FACE_SIZES) as FaceSurface[]) {
        for (const size of FACE_SIZES[surface]) {
          const f = faceModel(S[key], { surface, size })
          if (!f.number?.percent) continue
          const said = `${f.number.text}%`
          const at = `${key} ${surface} ${size}`
          for (const words of [true, false]) {
            const html = renderToStaticMarkup(
              <KeptFace input={S[key]} surface={surface} size={size} words={words} />,
            )
            expect(heard(html), `${at} words=${words}`).toContain(said)
          }
          expect(f.label, at).toContain(said)
          if (f.spoken) spoken++
        }
      }
    }
    expect(spoken).toBeGreaterThan(0)
    // Last night's hero: the winner's low, said in the caption's words when one is given.
    const hero = renderToStaticMarkup(
      <KeptFace input={S['last-night']} surface="hero" size={200} caption="ATL's chance" />,
    )
    expect(hero).toMatch(/<p class="sr-only" data-spoken="true">ATL&#x27;s chance 6%<\/p>/)
    const bare = renderToStaticMarkup(
      <KeptFace input={S['last-night']} surface="hero" size={200} words={false} />,
    )
    expect(bare).toContain(
      'aria-label="Result final on chain · ATL won 87–86 · house seed returned. ATL&#x27;s chance 6%"',
    )
    // A live face already says its price in its state line: it is not said twice.
    expect(faceModel(S.live, { surface: 'game' }).spoken).toBeNull()
    expect(render(S.live)).not.toContain('data-spoken')
  })
})

describe('the shape grammar (§2.2): one geometry per meaning', () => {
  // Every row, plus the parts no row sample sets: the button's wind, the receipt face's before
  // and after needles, and a re-quote's plain rule.
  const extra: FaceInput[] = [
    { ...S.live, wind: 0.5 },
    { ...S.receipt, receipt: { before: 0.77, after: 0.79 } },
    { ...S.asked, quote: { after: 0.79, pending: true } },
  ]
  const all = (Object.keys(FACE_SIZES) as FaceSurface[]).flatMap((surface) =>
    [...Object.values(S), ...extra].flatMap((input) =>
      FACE_SIZES[surface].map((size) => faceModel(input, { surface, size })),
    ),
  )
  const bySig = new Map<string, Set<string>>()
  const byMeaning = new Map<string, Set<string>>()
  for (const f of all) {
    for (const s of faceShapes(f)) {
      const sig = `${s.band}|${s.primitive}|${s.form}`
      bySig.set(sig, (bySig.get(sig) ?? new Set()).add(s.meaning))
      byMeaning.set(s.meaning, (byMeaning.get(s.meaning) ?? new Set()).add(sig))
    }
  }

  it('draws every meaning of the map', () => {
    expect([...byMeaning.keys()].sort()).toEqual(
      [
        'case-challenged',
        'case-nba',
        'case-practice',
        'close-index',
        'engraving',
        'entry',
        'ghost',
        'ghost-requote',
        'model',
        'model-arc',
        'needle',
        'needle-proposed',
        'pending',
        'receipt-after',
        'receipt-before',
        'ring-challenge',
        'ring-closing',
        'ring-frozen',
        'ring-halted',
        'ring-live',
        'scale',
        'stale',
        'stood-still',
        'stop-pin',
        'tick-after',
        'tick-before',
        'track',
        'track-late',
        'unsure',
        'wind',
      ].sort(),
    )
  })

  it('gives each meaning one form, at every size and in every row', () => {
    for (const [meaning, sigs] of byMeaning) expect([...sigs], meaning).toHaveLength(1)
  })

  it('never gives two meanings the same band, primitive and form', () => {
    for (const [sig, ms] of bySig) expect([...ms], sig).toHaveLength(1)
  })

  it('keeps the time ring forms apart by their drawn dash and width, never by colour alone', () => {
    // The geometry as drawn, not the label: the dash pattern in widths, and the width in units.
    const geo = (r: NonNullable<FaceModel['ring']>) => {
      const dash = r.dash
        ? r.dash
            .split(' ')
            .map((d) => Math.round((Number(d) / r.width) * 100) / 100)
            .join('-')
        : 'solid'
      return `${dash}@${Math.round(r.width * 100) / 100}`
    }
    const timeRings = ['ring-live', 'ring-closing', 'ring-halted', 'ring-challenge', 'ring-frozen']
    const faces = (surface: FaceSurface, size: number) =>
      all.filter((f) => f.surface === surface && f.size === size && f.ring)
    for (const surface of Object.keys(FACE_SIZES) as FaceSurface[]) {
      for (const size of FACE_SIZES[surface]) {
        const byGeo = new Map<string, Set<string>>()
        const byRing = new Map<string, Set<string>>()
        for (const f of faces(surface, size)) {
          const r = f.ring as NonNullable<FaceModel['ring']>
          byGeo.set(geo(r), (byGeo.get(geo(r)) ?? new Set()).add(r.meaning))
          byRing.set(r.meaning, (byRing.get(r.meaning) ?? new Set()).add(geo(r)))
        }
        const at = `${surface} ${size}`
        for (const [g, ms] of byGeo) expect([...ms], `${at}: ${g}`).toHaveLength(1)
        for (const [m, gs] of byRing) expect([...gs], `${at}: ${m}`).toHaveLength(1)
        // A weight that reads as one: each heavier time ring at least WEIGHT_STEP over the next.
        const width = (m: string) => {
          const g = [...(byRing.get(m) ?? [])][0]
          return g ? Number(g.split('@')[1]) : null
        }
        const [frozen, live, closing] = [
          width('ring-frozen'),
          width('ring-live'),
          width('ring-closing'),
        ]
        if (frozen != null && live != null)
          expect(live / frozen, at).toBeGreaterThanOrEqual(WEIGHT_STEP)
        if (closing != null && live != null)
          expect(closing / live, at).toBeGreaterThanOrEqual(WEIGHT_STEP)
      }
    }
    // From the hero to the story every time ring is drawn, each in its own geometry.
    for (const [surface, size] of [
      ['game', 288],
      ['hero', 200],
      ['story', 96],
    ] as const) {
      const drawn = new Set(faces(surface, size).map((f) => f.ring?.meaning))
      for (const m of timeRings) expect(drawn.has(m), `${m} on ${surface} ${size}`).toBe(true)
    }
    const game288 = (m: string) => {
      const f = faces('game', 288).find((x) => x.ring?.meaning === m)
      return f?.ring && geo(f.ring)
    }
    expect(game288('ring-frozen')).toBe('solid@1.5')
    expect(game288('ring-live')).toBe('solid@3')
    expect(game288('ring-closing')).toBe('solid@4.5')
    expect(game288('ring-halted')).toBe('1-1@3')
    expect(game288('ring-challenge')).toBe('0.5-1@3')
    // On the 48 px row the 1 px floor leaves no weight to read: the frozen ring is dropped and
    // the closing ring is drawn as the live one, their words kept (§2.4).
    const row = (input: FaceInput) => faceModel(input, { surface: 'row', size: 48 })
    expect(row(S.closed).ring).toBeNull()
    expect(row(S.closing).ring?.meaning).toBe('ring-live')
    expect(row(S.closing).ring?.blink).toBe(false)
    // The wind is drawn like a live ring, and only on the button, where the density table draws
    // no time ring (§2.4 "wind only"): the two never share a face.
    const surfacesOf = (m: string) =>
      new Set(all.filter((f) => f.ring?.meaning === m).map((f) => f.surface))
    expect([...surfacesOf('wind')]).toEqual(['button'])
    for (const m of timeRings) expect(surfacesOf(m).has('button'), m).toBe(false)
  })

  it('keeps every dash and gap at MIN_DASH_PX rendered, so halted and challenge differ in px', () => {
    // Measured as drawn: each segment in rendered px, not in widths (which hide the scale).
    const pxOf = (f: FaceModel, dash: string | undefined) =>
      dash ? dash.split(' ').map((d) => Number(d) * f.px) : null
    for (const f of all) {
      const at = `${f.row} ${f.surface} ${f.size}`
      const dashes = [
        f.ring?.dash,
        f.track?.dash,
        ...f.needles.map((n) => n.dash),
        f.ghost?.dash,
        f.modelArc?.dash,
        f.pending?.dash,
      ]
      for (const d of dashes) {
        for (const seg of pxOf(f, d) ?? []) {
          expect(seg, at).toBeGreaterThanOrEqual(MIN_DASH_PX - 1e-9)
        }
      }
    }
    // Wherever both are drawn, halted and challenge differ by at least 1 px in a segment, and
    // each is broken (its gaps at MIN_DASH_PX), so neither reads as the solid live ring.
    let sizes = 0
    for (const surface of Object.keys(FACE_SIZES) as FaceSurface[]) {
      for (const size of FACE_SIZES[surface]) {
        const ring = (m: string) =>
          all.find((f) => f.surface === surface && f.size === size && f.ring?.meaning === m)
        const h = ring('ring-halted')
        const c = ring('ring-challenge')
        if (!h || !c) continue
        const [hd = 0, hg = 0] = pxOf(h, h.ring?.dash) ?? []
        const [cd = 0, cg = 0] = pxOf(c, c.ring?.dash) ?? []
        const apart = Math.max(Math.abs(hd - cd), Math.abs(hg - cg))
        expect(apart, `${surface} ${size}`).toBeGreaterThanOrEqual(MIN_STROKE_PX)
        sizes++
      }
    }
    // Every size with a time ring: the hero's three, game, sheet, inline, story and row.
    expect(sizes).toBe(8)
    const rendered = (input: FaceInput, surface: FaceSurface, size: number) => {
      const f = faceModel(input, { surface, size })
      return pxOf(f, f.ring?.dash)?.map((n) => Math.round(n * 100) / 100)
    }
    // The two small faces the 1 px floor reaches: dashes 2 px on, 2 px off against dots 2 on,
    // 4 off; at the game dial the Dial's own `3 3` and `1.5 3` (parity).
    expect(rendered(S.halted, 'story', 96)).toEqual([2, 2])
    expect(rendered(S.proposed, 'story', 96)).toEqual([2, 4])
    expect(rendered(S.halted, 'row', 48)).toEqual([2, 2])
    expect(rendered(S.proposed, 'row', 48)).toEqual([2, 4])
    expect(faceModel(S.halted, { surface: 'game', size: 288 }).ring?.dash).toBe('3 3')
    expect(faceModel(S.proposed, { surface: 'game', size: 288 }).ring?.dash).toBe('1.5 3')
  })

  it('keeps every gap at MIN_DASH_PX in the markup, after what a round cap eats of it', () => {
    // Read from the rendered SVG: each dashed element's own width and cap. A round (or square)
    // cap reaches half the stroke past each end of a dash, so the gap as seen is the gap less
    // one stroke width; a butt cap keeps the gap as written.
    const attr = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1]
    let dashed = 0
    for (const input of [...Object.values(S), ...extra]) {
      for (const surface of Object.keys(FACE_SIZES) as FaceSurface[]) {
        for (const size of FACE_SIZES[surface]) {
          const html = render(input, surface, size, false)
          const px = size / 200
          for (const [tag] of html.matchAll(/<(?:line|path|circle)\b[^>]*>/g)) {
            const dash = attr(tag, 'stroke-dasharray')
            if (!dash) continue
            const width = Number(attr(tag, 'stroke-width') ?? 1)
            const cap = attr(tag, 'stroke-linecap') ?? 'butt'
            const eaten = cap === 'butt' ? 0 : width
            const segs = dash.split(' ').map(Number)
            const at = `${surface} ${size} ${cap} ${dash}@${width}`
            segs.forEach((seg, k) => {
              const seen = k % 2 === 1 ? seg - eaten : seg + eaten
              expect(seen * px, at).toBeGreaterThanOrEqual(MIN_DASH_PX - 1e-9)
            })
            dashed++
          }
        }
      }
    }
    expect(dashed).toBeGreaterThan(0)
    // The proposed needle is dashed with butt caps, on the server face and the client Dial alike.
    const needle = /<line[^>]*stroke-dasharray[^>]*>/
    const face = needle.exec(render(S.proposed, 'story', 96, false))?.[0] ?? ''
    expect(face).toContain('stroke-linecap="butt"')
    const dial = renderToStaticMarkup(
      <Dial price={1} modelProb={0.96} timeLeft={0} state="proposed" label="x" />,
    )
    expect(needle.exec(dial)?.[0]).toContain('stroke-linecap="butt"')
  })
})

/** The marks a face drew, as the density table names them. */
function marksOf(f: FaceModel): Set<FaceMark> {
  const out = new Set<FaceMark>()
  if (f.case) out.add('case')
  if (f.ring) out.add('ring')
  if (f.ticks) out.add('ticks')
  if (f.needles.length) out.add('needle')
  if (f.model) out.add('model')
  if (f.closeIndex) out.add('closeIndex')
  if (f.stopPin) out.add('stopPin')
  if (f.wedge) out.add('wedge')
  if (f.ghost) out.add('ghost')
  if (f.pending || f.receiptTicks.length) out.add('pending')
  if (f.entry) out.add('entry')
  if (f.engraving) out.add('engraving')
  if (f.number) out.add('number')
  return out
}

describe('the density budget (§2.4), at every size', () => {
  // Everything a trading face can carry, and everything a stopped one can.
  const trading: FaceInput = {
    ...S['stood-still'],
    practice: true,
    entry: 0.5,
    quote: { after: 0.66 },
    call: { kind: 'asked', before: 0.62, after: 0.66 },
    wind: 0.5,
    receipt: { before: 0.62, after: 0.66 },
  }
  const stopped: FaceInput = { ...S.closed, entry: 0.4, engraving: 'last-night' }
  const cases = (Object.keys(FACE_SIZES) as FaceSurface[]).flatMap((surface) =>
    FACE_SIZES[surface].map((size) => [surface, size] as const),
  )

  /** The marks a state can carry at all, whatever the surface. */
  const CAN: Record<'trading' | 'stopped', readonly FaceMark[]> = {
    trading: ['case', 'ring', 'ticks', 'needle', 'model', 'stopPin', 'wedge', 'ghost', 'pending'],
    // A stopped face after the cap (the hero's) still marks where the price stood still.
    stopped: ['case', 'ring', 'ticks', 'needle', 'model', 'closeIndex', 'stopPin', 'wedge'],
  }
  /** The marks a face of that state draws where the table allows them, each face by itself. */
  const expected = (kind: 'trading' | 'stopped', surface: FaceSurface): FaceMark[] => {
    const d = FACE_DENSITY[surface]
    const can = new Set<FaceMark>([...CAN[kind], 'entry', 'engraving', 'number'])
    // The button's wind is the call's, and the receipt draws a call's before and after: a
    // stopped market has no call.
    if (kind === 'stopped' && d.ring === 'wind') can.delete('ring')
    if (kind === 'stopped' && d.needle === 'before-after') can.delete('needle')
    // The 48 px row: no 1 px form reads as frozen without colour, so a closed row draws no ring
    // (ruling in face.ts; its words stay).
    if (kind === 'stopped' && surface === 'row') can.delete('ring')
    return (Object.keys(d) as FaceMark[]).filter((m) => d[m] !== 'no' && can.has(m))
  }

  it.each(cases)('%s at %i px draws exactly its marks', (surface, size) => {
    const faces = [trading, stopped].map((i) => faceModel(i, { surface, size }))
    for (const [k, kind] of (['trading', 'stopped'] as const).entries()) {
      const f = faces[k] as FaceModel
      expect([...marksOf(f)].sort(), kind).toEqual(expected(kind, surface).sort())
    }
    const drawn = new Set(faces.flatMap((f) => [...marksOf(f)]))
    const want = (Object.keys(FACE_DENSITY[surface]) as FaceMark[]).filter(
      (m) => FACE_DENSITY[surface][m] !== 'no',
    )
    expect([...drawn].sort()).toEqual(want.sort())
    const d = FACE_DENSITY[surface]
    for (const f of faces) {
      if (d.case === 'single') expect(f.case?.form).toBe('single')
      if (d.ticks === 'ends') expect(f.ticks?.lines).toHaveLength(2)
      if (d.ring === 'wind') expect(f.ring?.meaning ?? 'wind').toBe('wind')
      if (d.needle === 'before-after' && f === faces[0])
        expect(f.needles.map((n) => n.form)).toEqual(['hollow', 'filled'])
    }
  })

  it.each(cases)(
    '%s at %i px keeps every mark at 4 px and every stroke at 1 px',
    (surface, size) => {
      for (const input of [trading, stopped]) {
        const f = faceModel(input, { surface, size })
        const px = (units: number) => units * f.px
        const strokes = [
          f.case?.width,
          f.stale?.width,
          f.track?.width,
          f.ring?.width,
          ...(f.ticks?.lines.map((l) => l.width) ?? []),
          ...f.needles.map((n) => n.width),
          f.modelArc?.width,
          f.closeIndex?.width,
          f.stopPin?.width,
          f.wedge?.width,
          f.ghost?.width,
          f.pending?.width,
          ...f.receiptTicks.flatMap((t) => [t.width, t.across]),
        ].filter((w): w is number => w !== undefined)
        for (const w of strokes) expect(px(w)).toBeGreaterThanOrEqual(MIN_STROKE_PX - 1e-9)
        const marks = [
          f.model?.extent,
          f.entry?.extent,
          f.stopPin && f.stopPin.r * 2,
          f.closeIndex && f.closeIndex.to - f.closeIndex.from,
          f.needles.length ? f.hub.r * 2 : undefined,
          f.engraving?.size,
          ...f.needles.map((n) => n.length),
          ...f.receiptTicks.map((t) => t.extent),
        ].filter((e): e is number => typeof e === 'number')
        for (const e of marks) expect(px(e)).toBeGreaterThanOrEqual(MIN_MARK_PX - 1e-9)
      }
    },
  )

  it('keeps the case clear of the ring band, and the Practice rims a pixel apart', () => {
    const span = (r: number, w: number) => [r - w / 2, r + w / 2] as const
    let doubles = 0
    for (const [surface, size] of cases) {
      for (const input of [S.practice, S.live, S.closing, S.challenged, trading]) {
        const f = faceModel(input, { surface, size })
        if (!f.case) continue
        const at = `${f.row} ${surface} ${size}`
        const rims = f.case.radii.map((r) => span(r, f.case?.width ?? 0))
        // The ring band ends at r92, and the ring as drawn inside it: no rim meets either.
        for (const [lo] of rims) expect(lo, at).toBeGreaterThanOrEqual(RING_BAND_OUTER - 1e-9)
        if (f.ring) {
          const [, ringHi] = span(89, f.ring.width)
          for (const [lo] of rims) expect(lo, at).toBeGreaterThan(ringHi)
        }
        if (rims.length === 2) {
          const [outer, inner] = rims as [readonly [number, number], readonly [number, number]]
          expect((outer[0] - inner[1]) * f.px, at).toBeGreaterThanOrEqual(MIN_STROKE_PX - 1e-9)
          doubles++
        }
      }
    }
    expect(doubles).toBeGreaterThan(0)
    // The story readout cannot keep both: a single rim, the Practice words kept.
    const story = faceModel(S.practice, { surface: 'story', size: 96 })
    expect(story.case?.form).toBe('single')
    expect(story.lines).toContain(PRACTICE_FACE_LINE)
    expect(faceModel(S.practice, { surface: 'hero', size: 200 }).case?.form).toBe('double')
  })

  it('draws the challenged rim 2 px and a weight over the NBA rim at every size with a case', () => {
    // Measured in rendered px, not by label: where the 1 px floor holds the NBA rim (the story,
    // the row), a result under review must still be a heavier rim, not the same hairline in red.
    let sizes = 0
    for (const [surface, size] of cases) {
      const challenged = faceModel(S.challenged, { surface, size }).case
      const nba = faceModel(S.live, { surface, size }).case
      if (!challenged || !nba) continue
      const at = `${surface} ${size}`
      expect(challenged.meaning, at).toBe('case-challenged')
      expect(nba.meaning, at).toBe('case-nba')
      const [heavy, single] = [challenged.width * (size / 200), nba.width * (size / 200)]
      expect(heavy, at).toBeGreaterThanOrEqual(CHALLENGED_RIM_PX - 1e-9)
      expect(heavy / single, at).toBeGreaterThanOrEqual(WEIGHT_STEP)
      // Inside the 200-unit box as far as the ring band allows.
      const [r] = challenged.radii as [number]
      expect(r - challenged.width / 2, at).toBeGreaterThanOrEqual(RING_BAND_OUTER - 1e-9)
      sizes++
    }
    // The hero's three, game, sheet, inline, story and row: every size that draws a case.
    expect(sizes).toBe(8)
    const px = (surface: FaceSurface, size: number) => {
      const f = faceModel(S.challenged, { surface, size })
      return Math.round((f.case?.width ?? 0) * f.px * 100) / 100
    }
    expect(px('story', 96)).toBe(2)
    expect(px('row', 48)).toBe(2)
    expect(px('hero', 200)).toBe(2)
    expect(px('game', 288)).toBe(2.88)
  })

  it('renders each size from the hero to the button with its marks in the markup', () => {
    const html = render(trading, 'row', 48, false)
    expect(meanings(html)).toEqual(expect.arrayContaining(['case-nba', 'model', 'needle']))
    expect(meanings(html)).not.toContain('stop-pin')
    expect(render(trading, 'button', 40, false)).toContain('data-meaning="wind"')
  })
})

/** A parity sample per DialState: the board's fixtures at 9:08 PM ET. */
const PARITY: Record<DialState, { price: number | null; model: number | null; timeLeft: number }> =
  {
    resolved: { price: 1, model: 0.97, timeLeft: 0 },
    challenged: { price: 0.97, model: 0.99, timeLeft: 0 },
    proposed: { price: 1, model: 0.96, timeLeft: 0 },
    void: { price: null, model: 0.5, timeLeft: 0 },
    halted: { price: 0.62, model: 0.6, timeLeft: 0.4 },
    closed: { price: 0.88, model: 0.9, timeLeft: 0.2 },
    closing: { price: 0.41, model: 0.45, timeLeft: 0.02 },
    live: { price: 0.77, model: 0.74, timeLeft: 0.33 },
    pre: { price: 0.55, model: 0.55, timeLeft: 1 },
  }

describe('parity: the server face against the client Dial, every DialState', () => {
  const points = (s: string | undefined) => (s?.match(/-?[\d.]+/g) ?? []).map(Number)
  const ringTag = (html: string) => /<path [^>]*data-ring[^>]*>/.exec(html)?.[0]
  const attr = (tag: string | undefined, name: string) =>
    tag ? new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] : undefined

  it.each(DIAL_STATES)('%s: needle angle, ▲ position, ring dash and share', (state) => {
    const p = PARITY[state]
    const dial = renderToStaticMarkup(
      <Dial price={p.price} modelProb={p.model} timeLeft={p.timeLeft} state={state} label="x" />,
    )
    const face = render(
      {
        state,
        price: p.price,
        model: p.model,
        timeLeft: p.timeLeft,
        words: { side: 'CLE', now: 0 },
      },
      'game',
      288,
      false,
    )
    expect(needleAt(face)).toBe(needleAt(dial))
    expect(points(/<path d="([^"]+)"[^>]*data-model/.exec(face)?.[1])).toEqual(
      points(/<polygon points="([^"]+)"[^>]*data-model/.exec(dial)?.[1]),
    )
    // The Dial draws an empty path where the face draws none (a final result: ring removed).
    expect(attr(ringTag(face), 'd') ?? '').toBe(attr(ringTag(dial), 'd'))
    expect(attr(ringTag(face), 'stroke-dasharray')).toBe(attr(ringTag(dial), 'stroke-dasharray'))
  })
})

describe('the served ET 11-27 night, every frame of every game (§2.5 Q2)', () => {
  const now = (ATL_BOS.firstFinalReadTs ?? 0) + 12 * 3_600

  it('points every needle, ▲ and CloseIndex at priceToAngle of the API value', () => {
    let frames = 0
    for (const g of NIGHT.games) {
      for (const frame of nightFrames(g)) {
        const m = g.moments[frame]
        const input = faceFromNight(g, frame, now)
        if (!m || !input) throw new Error(`${g.id} ${frame}`)
        const html = render(input, 'hero', 200, false)
        const f = faceModel(input, { surface: 'hero', size: 200 })
        expect(needleAt(html), `${g.id} ${frame}`).toBe(rotateAt(priceToAngle(m.prob)))
        expect(f.model?.angle).toBe(
          priceToAngle(frame === 'open' ? g.openedBps / 10_000 : nightModelAt(g, m.ts)),
        )
        expect(html).toContain(
          `<g transform="${rotateAt(priceToAngle(g.closed ?? -1))}" data-close-index`,
        )
        expect(meanings(html).includes('stop-pin'), `${g.id} ${frame}`).toBe(m.stoodStill)
        frames++
      }
    }
    expect(frames).toBe(
      NIGHT.games.reduce((n, g) => n + Object.values(g.moments).filter(Boolean).length, 0),
    )
  })

  it('opens on ▲: the open frame’s needle and ▲ share the opening price', () => {
    for (const g of NIGHT.games) {
      const f = faceModel(faceFromNight(g, 'open', now) as FaceInput, { surface: 'hero' })
      expect(f.needles[0]?.angle).toBeCloseTo(f.model?.angle ?? Number.NaN, 9)
    }
  })

  it('ATL @ BOS: stood still from Q4 2:37 on its budget; MIA @ NYK on its trades', () => {
    const cap = faceModel(faceFromNight(ATL_BOS, 'cap', now) as FaceInput, { surface: 'hero' })
    expect(cap.lines).toEqual([
      'Result final on chain · ATL won 87–86 · house seed returned',
      'Price stood still from Q4 2:37 · our bot had used its budget for this game',
    ])
    expect(cap.stopPin).not.toBeNull()
    const mia = faceModel(faceFromNight(MIA_NYK, 'cap', now) as FaceInput, { surface: 'hero' })
    expect(mia.lines[1]).toBe(
      'Price stood still from Q3 6:38 · our bot had used its trades for this game',
    )
  })

  it('GSW @ POR: no cap, Open and Final only; a frame with no moment is no face', () => {
    expect(nightFrames(GSW_POR)).toEqual(['open', 'final'])
    expect(faceFromNight(GSW_POR, 'low', now)).toBeNull()
    expect(faceFromNight(GSW_POR, 'cap', now)).toBeNull()
  })
})

describe('glyphs (§8.3): every character in the latin subset, ◆ and ▲ drawn as paths', () => {
  // The Google Fonts latin subset both families ship (next/font `subsets: ['latin']`).
  const LATIN = [
    [0x0000, 0x00ff],
    [0x0131, 0x0131],
    [0x0152, 0x0153],
    [0x02bb, 0x02bc],
    [0x02c6, 0x02c6],
    [0x02da, 0x02da],
    [0x02dc, 0x02dc],
    [0x0304, 0x0304],
    [0x0308, 0x0308],
    [0x0329, 0x0329],
    [0x2000, 0x206f],
    [0x20ac, 0x20ac],
    [0x2122, 0x2122],
    [0x2191, 0x2191],
    [0x2193, 0x2193],
    [0x2212, 0x2212],
    [0x2215, 0x2215],
    [0xfeff, 0xfeff],
    [0xfffd, 0xfffd],
  ]
  const inLatin = (c: string) => {
    const cp = c.codePointAt(0) ?? 0
    return LATIN.some(([a, b]) => cp >= (a as number) && cp <= (b as number))
  }

  it.each(Object.keys(S) as SampleKey[])('%s: no character outside the subset', (key) => {
    for (const surface of Object.keys(FACE_SIZES) as FaceSurface[]) {
      const html = renderToStaticMarkup(
        <KeptFace input={S[key]} surface={surface} caption="CLE's chance" />,
      )
      const text =
        html.replace(/<[^>]*>/g, ' ') + [...html.matchAll(/aria-label="([^"]*)"/g)].join(' ')
      const outside = [...text].filter((c) => !inLatin(c))
      expect(outside, `${key} ${surface}`).toEqual([])
      expect(html).not.toMatch(/[▲◆→]/)
    }
  })

  it('carries "6×", "–", "·" and "…" inside latin', () => {
    for (const c of ['×', '–', '·', '…']) expect(inLatin(c), c).toBe(true)
    expect(render(S.practice)).toContain('6×')
  })
})
