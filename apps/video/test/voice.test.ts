import { describe, expect, it } from 'vitest'
import { bedVolume } from '../src/components/Frame'
import { PITCH_ID } from '../src/films/pitch/script'
import { TECH_ID } from '../src/films/technical/script'
import {
  PROMO_ID,
  promoScript,
  promoWords,
  recapDates,
  recapId,
  recapScript,
  recapWords,
  type Script,
} from '../src/script'
import { spoken } from '../src/spoken'
import {
  BREATH_MS,
  LEAD_MS,
  type LineVoice,
  PROMO,
  PROMO_FIXED,
  phraseAt,
  promoTimeline,
  RECAP,
  RECAP_FIXED,
  recapTimeline,
  type Span,
  type Speech,
} from '../src/timeline'
import { allTracks } from '../src/tracks'
import { measureOf, speechOf, type VoiceData, voiceData, voiceProblems } from '../src/voice'

const length = (s: Span) => s[1] - s[0]

/** Every composition the committed voice data covers, as its timed script. */
function voicedScripts(): Script[] {
  return [promoScript(), ...recapDates().map((d) => recapScript(d))].filter(
    (s) => voiceData.lines[s.composition],
  )
}

/** A speech of the given lengths, with the script's own words. */
function speechFor(words: { id: string; text: string }[], ms: (id: string) => number): Speech {
  return Object.fromEntries(
    words.map((w) => [w.id, { text: spoken(w.text), speechMs: ms(w.id) } satisfies LineVoice]),
  )
}

/** The timing rules every timeline keeps. */
function timingProblems(s: Script, min: Record<string, Span>): string[] {
  const out: string[] = []
  const scenes = Object.entries(s.scenes) as Array<[string, Span]>
  let at = 0
  for (const [id, span] of scenes) {
    if (span[0] !== at) out.push(`${id} does not start where the scene before it ends`)
    const m = min[id]
    if (m && length(span) < length(m)) out.push(`${id} is shorter than its minimum`)
    at = span[1]
  }
  if (at !== s.durationMs) out.push('the last scene does not end the composition')
  let prev = 0
  for (const l of s.lines) {
    if (!(l.endMs > l.startMs)) out.push(`${l.id} ends before it starts`)
    if (l.startMs < prev) out.push(`${l.id} overlaps the line before`)
    if (l.endMs > s.durationMs) out.push(`${l.id} runs past the end`)
    prev = l.endMs
  }
  const h = s.hero
  if (!(h.start < h.low && h.low <= h.leave && h.leave < h.final && h.final < h.pin)) {
    out.push('the hero beats are out of order')
  }
  return out
}

describe('spoken', () => {
  it('reads no-break spaces as spaces, the agent as "horagon bot" and the zone as E T', () => {
    expect(spoken('Q3 6:07. ATL down 12.')).toBe('Q3 6:07. ATL down 12.')
    expect(spoken('Our reference agent, horagon:bot, sent 9 of 10 swaps.')).toBe(
      'Our reference agent, horagon bot, sent 9 of 10 swaps.',
    )
    expect(spoken('November 27, ET. 9 games.')).toBe('November 27, E T. 9 games.')
    expect(spoken('Checked: the evidence hash matches.')).toBe(
      'Checked: the evidence hash matches.',
    )
  })

  it('keeps the no-break spaces on the captions and none in what the voice reads', () => {
    for (const t of Object.values(allTracks())) {
      expect(
        t.captions.some((c) => c.text.includes(' ')),
        t.composition,
      ).toBe(true)
    }
    for (const lines of Object.values(voiceData.lines)) {
      for (const l of Object.values(lines)) {
        expect(l.text).not.toContain(' ')
        expect(l.text).not.toContain('horagon:bot')
      }
    }
  })
})

describe('recorded voice', () => {
  it('records the voice the lines were generated with', () => {
    expect(voiceData.voice).toBe('cjVigY5qzO86Huf0OWal')
    expect(voiceData.model).toBe('eleven_v3')
    expect(voiceData.speed).toBe(1)
  })

  it('has no stale line: every recorded line says what the script reads now', () => {
    const all = [
      { id: PROMO_ID, words: promoWords() },
      ...recapDates().map((d) => ({ id: recapId(d), words: recapWords(d) })),
    ]
    for (const c of all.filter((x) => voiceData.lines[x.id])) {
      expect(voiceProblems(c.id, c.words), c.id).toEqual([])
    }
    // The films' lines are checked against their scripts in film.test.ts and technical.test.ts.
    expect(voicedScripts().map((s) => s.composition)).toEqual(
      Object.keys(voiceData.lines).filter((k) => k !== PITCH_ID && k !== TECH_ID),
    )
    for (const s of voicedScripts()) expect(s.voiced, s.composition).toBe(true)
  })

  it('flags a line whose words changed as stale, and falls back to the fixed timeline', () => {
    const rec = voiceData.lines[PROMO_ID]
    if (!rec?.low) throw new Error('no recorded promo')
    const changed: VoiceData = {
      ...voiceData,
      lines: { ...voiceData.lines, [PROMO_ID]: { ...rec, low: { ...rec.low, text: 'Q3 6:08.' } } },
    }
    const problems = voiceProblems(PROMO_ID, promoWords(), changed)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(`${PROMO_ID}/low: stale`)
    expect(speechOf(PROMO_ID, promoWords(), changed)).toBeNull()
    expect(promoScript(undefined, changed).voiced).toBe(false)
    expect(promoScript(undefined, changed).durationMs).toBe(PROMO_FIXED.durationMs)
  })

  it('flags a missing line and a missing composition', () => {
    const rec = voiceData.lines[PROMO_ID] ?? {}
    const { check: _check, ...rest } = rec
    const v: VoiceData = { ...voiceData, lines: { [PROMO_ID]: rest } }
    expect(voiceProblems(PROMO_ID, promoWords(), v)).toEqual([`${PROMO_ID}/check: no recording`])
    expect(voiceProblems('NightRecap-2000-01-01', [], v)).toEqual([
      'NightRecap-2000-01-01: no recorded voice',
    ])
  })

  it('measures speech to the trailing silence, and the pauses inside it', () => {
    const m = measureOf(
      [
        [0.97, 1.45],
        [1.92, 2.23],
        [4.774, 5.062],
      ],
      5.094,
    )
    expect(m).toEqual({
      speechMs: 4774,
      pausesMs: [
        [970, 1450],
        [1920, 2230],
      ],
    })
    expect(measureOf([], 2.5)).toEqual({ speechMs: 2500, pausesMs: [] })
  })
})

describe('timeline from the voice', () => {
  it('keeps every timing rule on the recorded voice and on the fixed timeline', () => {
    for (const s of [promoScript(), ...recapDates().map((d) => recapScript(d))]) {
      const min = s.composition === PROMO_ID ? PROMO : RECAP
      expect(timingProblems(s, min), s.composition).toEqual([])
    }
  })

  it('gives every line its measured speech, a lead-in and a breath after it', () => {
    for (const s of voicedScripts()) {
      const rec = voiceData.lines[s.composition] ?? {}
      for (const [k, l] of s.lines.entries()) {
        expect(l.endMs - l.startMs, `${s.composition} ${l.id}`).toBe(rec[l.id]?.speechMs)
        const next = s.lines[k + 1]
        if (next) expect(next.startMs - l.endMs).toBeGreaterThanOrEqual(BREATH_MS)
      }
      for (const span of Object.values(s.scenes) as Span[]) {
        const inside = s.lines.filter((l) => l.startMs >= span[0] && l.endMs <= span[1])
        const first = inside[0]
        const last = inside.at(-1)
        if (first) expect(first.startMs - span[0]).toBeGreaterThanOrEqual(LEAD_MS)
        if (last) expect(span[1] - last.endMs).toBeGreaterThanOrEqual(BREATH_MS)
      }
    }
  })

  it('cuts recaps of different nights to their own lengths', () => {
    const lengths = voicedScripts()
      .filter((s) => s.composition !== PROMO_ID)
      .map((s) => s.durationMs)
    expect(lengths.length).toBeGreaterThanOrEqual(2)
    expect(new Set(lengths).size).toBe(lengths.length)
  })

  it('moves the face with the voice: the low as the low line starts, Final as it is said', () => {
    for (const s of voicedScripts()) {
      const at = (id: string) => s.lines.find((l) => l.id === id)
      if (s.composition === PROMO_ID) {
        expect(s.hero.low).toBe(at('low')?.startMs)
        expect(s.hero.leave).toBeGreaterThanOrEqual(at('low')?.endMs ?? Number.NaN)
        const comeback = at('comeback')
        const rec = voiceData.lines[PROMO_ID]?.comeback
        if (!comeback || !rec) throw new Error('no comeback')
        expect(s.hero.final).toBe(comeback.startMs + phraseAt(rec, 'Final'))
        // The game is named before the needle falls past the open.
        expect(s.hero.start).toBeGreaterThan(at('game')?.startMs ?? Number.NaN)
      } else {
        expect(s.hero.low).toBe(at('heroLow')?.startMs)
        expect(s.hero.leave).toBeGreaterThanOrEqual(at('heroLow')?.endMs ?? Number.NaN)
        expect(s.hero.final).toBe(at('heroFinal')?.startMs)
      }
      // The fall, the climb and the settle are never quicker than the fixed timeline's.
      const f = s.composition === PROMO_ID ? PROMO_FIXED.hero : RECAP_FIXED.hero
      expect(s.hero.low - s.hero.start).toBeGreaterThanOrEqual(f.low - f.start)
      expect(s.hero.final - s.hero.leave).toBeGreaterThanOrEqual(f.final - f.leave)
      expect(s.hero.pin - s.hero.final).toBe(f.pin - f.final)
    }
  })

  it('stretches a scene to its speech and never shrinks one below its minimum', () => {
    const words = promoWords()
    const short = promoTimeline(speechFor(words, () => 500))
    for (const [id, span] of Object.entries(short.scenes) as Array<[keyof typeof PROMO, Span]>) {
      expect(length(span), id).toBeGreaterThanOrEqual(length(PROMO[id]))
    }
    expect(short.scenes.hook).toEqual(PROMO.hook)
    const long = promoTimeline(speechFor(words, () => 8000))
    expect(length(long.scenes.disclosure)).toBe(LEAD_MS + 8000 + BREATH_MS)
    const recap = recapTimeline(speechFor(recapWords(recapDates()[0] ?? ''), () => 8000))
    expect(length(recap.scenes.faces)).toBe(LEAD_MS + 2 * (8000 + BREATH_MS))
  })

  it('falls back to the fixed timeline where a composition has no recorded voice', () => {
    expect(promoTimeline(null)).toBe(PROMO_FIXED)
    expect(recapTimeline(null)).toBe(RECAP_FIXED)
    const none: VoiceData = { ...voiceData, lines: {} }
    const p = promoScript(undefined, none)
    expect(p.voiced).toBe(false)
    expect(p.scenes).toEqual(PROMO)
    expect(p.durationMs).toBe(PROMO.end[1])
    for (const d of recapDates()) {
      const r = recapScript(d, undefined, none)
      expect(r.voiced, d).toBe(false)
      expect(r.scenes, d).toEqual(RECAP)
      expect(timingProblems(r, RECAP), d).toEqual([])
    }
  })

  it('finds where a phrase starts from the pause after the marks before it', () => {
    const line: LineVoice = {
      text: 'Then the comeback. Final: ATL 87, BOS 86.',
      speechMs: 4774,
      pausesMs: [
        [966, 1454],
        [1915, 2225],
        [3454, 3797],
      ],
    }
    expect(phraseAt(line, 'Final')).toBe(1454)
    expect(phraseAt(line, 'BOS')).toBe(3797)
    expect(phraseAt(line, 'Then')).toBe(0)
    expect(phraseAt({ ...line, pausesMs: [] }, 'Final')).toBe(Math.round((4774 * 19) / 41))
  })

  it('takes the longest breath after a sentence end, even when the voice pauses mid-clause', () => {
    // A read that pauses inside "Then … the comeback." and not after "Final:".
    const line: LineVoice = {
      text: 'Then the comeback. Final: ATL 87, BOS 86.',
      speechMs: 5329,
      pausesMs: [
        [848, 1013],
        [1502, 2123],
        [3277, 3697],
      ],
    }
    expect(phraseAt(line, 'Final')).toBe(2123)
  })
})

describe('music bed', () => {
  it('rises at the start, holds under the voice and fades out before the last frame', () => {
    const frames = 1290
    expect(bedVolume(0, frames, 30, 0.18)).toBe(0)
    expect(bedVolume(300, frames, 30, 0.18)).toBeCloseTo(0.18)
    expect(bedVolume(frames - 18, frames, 30, 0.18)).toBeCloseTo(0.09)
    expect(bedVolume(frames, frames, 30, 0.18)).toBe(0)
  })
})
