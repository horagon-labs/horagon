// First-screen v2 S7, "The kept face engine": `faceModel` (lib/chrono/face.ts) and the server
// `KeptFace`. One test per row of the §2.3 map (its data-* signature and its words), the pairwise
// shape grammar of §2.2, the density budget of §2.4 at every size, the parity with the client
// Dial on every DialState, the served ET 11-27 night drawn frame by frame, and the glyphs.
import { readFileSync } from 'node:fs'
import { type NightGame, NightSchema } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Dial } from '../components/chrono/dial'
import { KeptFace } from '../components/chrono/kept-face'
import {
  BOT_SETS_PRICE,
  FACE_DENSITY,
  FACE_SIZES,
  type FaceInput,
  type FaceMark,
  type FaceModel,
  type FaceSurface,
  faceModel,
  faceShapes,
  MIN_MARK_PX,
  MIN_STROKE_PX,
  PRACTICE_FACE_LINE,
  rotateAt,
  STALE_LINE,
  WEDGE_MIN_GAP,
} from '../lib/chrono/face'
import { faceFromNight, frozenShare, nightFrames, nightModelAt } from '../lib/chrono/face-data'
import { faceSamples, type SampleKey } from '../lib/chrono/face-samples'
import { priceToAngle } from '../lib/chrono/geometry'
import { DIAL_STATES, type DialState } from '../lib/chrono/state'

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
    expect(sigOf(html, 'tick-before')).toBe('inner|bar|hollow')
    expect(sigOf(html, 'tick-after')).toBe('inner|bar|filled')
    expect(sigOf(html, 'entry')).toBe('marks|path|diamond')
    expect(lines[0]).toBe('Call recorded')
  })

  it('11 halted: the dashed 3 3 ring', () => {
    const { html, lines } = row('halted')
    expect(sigOf(html, 'ring-halted')).toBe('ring|stroke|dash-3-3')
    expect(html).toMatch(/stroke-dasharray="3 3"[^>]*data-ring/)
    expect(lines[0]).toBe('Trading halted')
  })

  it('12 closed: muted needle, CloseIndex at the close, the halt 4 s after the first Final read', () => {
    const { html, m, lines } = row('closed')
    expect(m).toContain('close-index')
    expect(html).toMatch(/class="stroke-ink-muted" data-needle="price"/)
    expect(lines[0]).toBe('Closed on chain 4 s after our first read of the final')
    // The frozen share: a hairline ring where trading stopped, with its time limit in words.
    const end = (ATL_BOS.closedAt?.ts ?? 0) + 35 * 60
    const start = end - 3 * 3_600
    const frozen = faceModel(
      {
        ...S.closed,
        timeLeft: frozenShare(start, end, ATL_BOS.closedAt?.ts ?? 0),
        words: { ...S.closed.words, endTs: end },
      },
      { surface: 'game' },
    )
    expect(frozen.ring).toMatchObject({ meaning: 'ring-frozen', form: 'hairline', tone: 'muted' })
    expect(frozen.ring?.share).toBeCloseTo(35 / 180, 6)
    expect(frozen.lines[0]).toBe(
      'Closed on chain 4 s after our first read of the final · 35 min before its time limit',
    )
    // No halt block time: the close is the first Final read, said as such (S8 degrade).
    const degraded = faceModel(
      { ...S.closed, words: { ...S.closed.words, closedAt: { ts: 1, from: 'final-read' } } },
      { surface: 'game' },
    )
    expect(degraded.lines[0]).toBe('Closed at our first read of the final')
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
    const share = faceModel({ ...S.proposed, challengeLeft: 0.25 }, { surface: 'game' }).ring
    expect(share?.share).toBe(0.25)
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
  })
})

describe('the shape grammar (§2.2): one geometry per meaning', () => {
  const all = (Object.keys(FACE_SIZES) as FaceSurface[]).flatMap((surface) =>
    Object.values(S).flatMap((input) =>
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
        'model',
        'model-arc',
        'needle',
        'needle-proposed',
        'pending',
        'ring-challenge',
        'ring-closing',
        'ring-halted',
        'ring-live',
        'scale',
        'stale',
        'stood-still',
        'stop-pin',
        'tick-after',
        'tick-before',
        'unsure',
        'ring-frozen',
      ].sort(),
    )
  })

  it('gives each meaning one form, at every size and in every row', () => {
    for (const [meaning, sigs] of byMeaning) expect([...sigs], meaning).toHaveLength(1)
  })

  it('never gives two meanings the same band, primitive and form', () => {
    for (const [sig, ms] of bySig) expect([...ms], sig).toHaveLength(1)
  })

  it('keeps the ring forms apart by dash or weight, never by colour alone', () => {
    const ring = [...bySig].filter(([sig]) => sig.startsWith('ring|')).map(([sig]) => sig)
    expect(ring.sort()).toEqual(
      [
        'ring|stroke|dash-1.5-3',
        'ring|stroke|dash-3-3',
        'ring|stroke|heavy',
        'ring|stroke|solid',
        'ring|stroke|hairline',
      ].sort(),
    )
    const frozen = faceModel({ ...S.closed, timeLeft: 0.2 }, { surface: 'game' }).ring
    expect(frozen && `${frozen.band}|${frozen.primitive}|${frozen.form}`).toBe(
      'ring|stroke|hairline',
    )
    expect(frozen?.width).toBe(1.5)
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

  it.each(cases)('%s at %i px draws exactly its marks', (surface, size) => {
    const faces = [trading, stopped].map((i) => faceModel(i, { surface, size }))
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
          ...f.receiptTicks.map((t) => t.width),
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
        ].filter((e): e is number => typeof e === 'number')
        for (const e of marks) expect(px(e)).toBeGreaterThanOrEqual(MIN_MARK_PX - 1e-9)
      }
    },
  )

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
