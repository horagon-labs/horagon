import { describe, expect, it } from 'vitest'
import { zoomView } from '../src/film/clip'
import { sourcesSrt, srtOf, subtitlesSrt } from '../src/film/srt'
import { beatCuts, filmTimeline, markedTime, sentences } from '../src/film/timeline'
import type { Film, FilmScene } from '../src/film/types'
import { filmSpeech, filmStale, filmWords } from '../src/film/voice'
import { pitchCut } from '../src/films/pitch/cut'
import { PITCH_FACTS, PITCH_TOKENS } from '../src/films/pitch/facts'
import { CORNER_TAG, PITCH, PITCH_MAX_SEC, QUESTION } from '../src/films/pitch/script'
import { spoken } from '../src/spoken'
import { steadyClock } from '../src/story/clock'
import { BREATH_MS, LEAD_MS, type LineVoice } from '../src/timeline'
import type { VoiceData } from '../src/voice'
import { problems, timeProblems } from './wording'

const TOKEN = /\{\{[a-z0-9_-]+\}\}/gi
/** The numbers a text shows, outside its {{token}} slots. */
const numbersIn = (text: string) =>
  (
    text
      .replace(TOKEN, '')
      .replace(/"[^"]*"/g, '')
      .replace(/\b(Q\d|OT)\b/g, '')
      .match(/\d[\d,.:]*\d|\d/g) ?? []
  ).map((n) => n.replace(/[.,:]$/, ''))

describe('the pitch script', () => {
  const scenes = PITCH.scenes

  it('passes the wording rules: spoken words, subtitles, captions and cards', () => {
    const texts = [
      QUESTION,
      CORNER_TAG,
      ...scenes.flatMap((s) => [s.tts, s.subtitle, s.title]),
      ...scenes.flatMap((s) => s.captions.map((c) => c.text)),
      ...scenes.flatMap((s) =>
        s.shots.flatMap((x) => {
          const p = x.props as { title?: string; lines?: string[] }
          return [p.title ?? '', ...(p.lines ?? [])]
        }),
      ),
    ]
    expect(texts.flatMap(problems)).toEqual([])
    expect(scenes.flatMap((s) => s.captions.map((c) => c.text)).flatMap(timeProblems)).toEqual([])
    expect([QUESTION].flatMap(timeProblems)).toEqual([])
  })

  it('sends each scene to the voice exactly as written', () => {
    for (const s of scenes) expect(spoken(s.tts)).toBe(s.tts)
    // Numbers are spoken as words; none is typed as a figure in the TTS text.
    for (const s of scenes) expect(s.tts).not.toMatch(/\d/)
  })

  it('reads every caption number from a fact with a named source', () => {
    for (const s of scenes) {
      for (const c of s.captions) {
        expect(c.source.length, c.text).toBeGreaterThan(0)
        const values = c.facts.map((f) => f.value).join(' | ')
        for (const n of numbersIn(c.text)) expect(values, `${c.text}: ${n}`).toContain(n)
      }
    }
    for (const [k, f] of Object.entries(PITCH_FACTS)) {
      expect(f.source.length, k).toBeGreaterThan(0)
      expect(f.value.length, k).toBeGreaterThan(0)
    }
  })

  it('lists every slot a caption still waits for', () => {
    const known = new Set(Object.values(PITCH_TOKENS).map((t) => t.token))
    for (const s of scenes) {
      for (const c of s.captions) {
        const slots = (c.text.match(TOKEN) ?? []).map((t) => t.slice(2, -2))
        expect(slots.sort()).toEqual((c.tokens ?? []).map((t) => t.token).sort())
        for (const t of slots) expect(known.has(t), t).toBe(true)
      }
    }
  })

  it('has a subtitle sentence for every spoken sentence', () => {
    for (const s of scenes) expect(sentences(s.subtitle).length, s.id).toBe(sentences(s.tts).length)
  })

  it('reads the numbers the script quotes from their sources', () => {
    expect(PITCH_FACTS.lowPct.value).toBe('6%')
    expect(PITCH_FACTS.lowClock.value).toBe('Q3 6:07')
    expect(PITCH_FACTS.capClock.value).toBe('Q4 2:37')
    expect(PITCH_FACTS.heldPct.value).toBe('69.5%')
    expect(PITCH_FACTS.botTotal.value).toBe('973')
    expect(PITCH_FACTS.afterCapped.value).toBe('0')
    expect(PITCH_FACTS.bars.value).toBe(
      '15, 25, 16, 28, 10, 21, 20, 37, 23, 20, 30, 44, 55, 19, 18',
    )
    expect(PITCH_FACTS.miaAltClock.value).toBe('Q4 0:10')
    expect(PITCH_FACTS.fanSolBefore.value).toBe('0')
    expect(PITCH_FACTS.fanSolAfter.value).toBe('0')
  })

  it('says in S6 only what the saved reads of 2026-12-03 hold', () => {
    const s6 = scenes.find((s) => s.id === 'S6')
    const F = PITCH_FACTS
    // "On December second, the Magic led the Mavericks by two with four fifty-seven left."
    expect(F.clutchNight.value).toBe('2026-12-02')
    expect(F.clutchGame.value).toBe('ORL @ DAL')
    expect(F.clutchClock.value).toBe('Q4 4:57')
    expect(F.clutchScore.value).toBe('ORL 91 DAL 89')
    expect(F.clutchLead.value).toBe('2')
    // "one thousand of team liquidity", "about a quarter as much", "At the final horn", "the Magic won"
    expect(F.clutchAmount.value).toBe('1,000')
    expect([F.impactBefore.value, F.impactAfter.value, F.impactShare.value]).toEqual([
      '0.85',
      '0.23',
      '27%',
    ])
    expect(F.clutchWithdrawPath.value).toBe('horn')
    expect(F.clutchWinner.value).toBe('ORL')
    expect(F.clutchFinal.value).toBe('ORL 104, DAL 96')
    expect(F.clutchOn.value).toBe('on')
    expect(`${F.clutchFired.value} of ${F.clutchNightGames.value}`).toBe('2 of 11')
    // "On December third, five more disclosed agents went live. ... twenty-seven swaps from four wallets. ...
    // still zero of a hundred."
    expect(F.fleetCountNow.value).toBe('5')
    expect(F.fleetSwapsNow.value).toBe('0')
    expect(F.fleetLiveDate.value).toBe('2026-12-03')
    expect(F.proofSwapsNow.value).toBe('2,024')
    expect([F.proofFansNow.value, F.fanWalletsNow.value]).toEqual(['27', '4'])
    expect([F.fans3Now.value, F.targetNow.value]).toEqual(['0', '100'])
    expect(s6?.tts).toMatch(/Magic led the Mavericks by two with four fifty-seven left/)
    expect(s6?.tts).toMatch(/twenty-seven swaps from four wallets/)
    expect(s6?.tts).not.toMatch(/held back/)
    // The depth is a quote from the pool's state: no trade is said to have moved the price.
    expect(s6?.tts).toMatch(/a small trade would move the price/)
    expect(s6?.tts).not.toMatch(/trade moved/)
    expect(s6?.subtitle).not.toMatch(/trade moved/)
    // Dates, never "today": the film is watched after the day it was cut.
    expect(F.fleetLiveDate.value.slice(8)).toBe('03')
    expect(s6?.tts).toMatch(/On December third, five more disclosed agents went live\./)
    for (const t of [s6?.tts, s6?.subtitle]) expect(t).not.toMatch(/\btoday\b/i)
    // Less came back than went in: the caption says why, from the README.
    expect([F.clutchSpent.value, F.clutchCollected.value]).toEqual(['1,001', '791.118707'])
    expect(F.clutchGap.value).toBe('part of the difference only moved between team wallets')
  })

  it('plans at most 3:00, and cuts to at most 3:00 on the voice recorded now', () => {
    expect(scenes.reduce((a, s) => a + s.plannedSec, 0)).toBeLessThanOrEqual(PITCH_MAX_SEC)
    expect(pitchCut().durationMs).toBeLessThanOrEqual(PITCH_MAX_SEC * 1000)
  })

  it('voices every scene: none is blocked since revision 3.2 (S4 shows the local take)', () => {
    expect(scenes.filter((s) => s.blocked).map((s) => s.id)).toEqual([])
    expect(filmWords(PITCH).map((w) => w.id)).toContain('S4')
    expect(pitchCut().silent).toEqual([])
  })

  it('never shows the local take as production: its clip carries the burned caption', () => {
    const take = scenes.flatMap((s) => s.shots).find((x) => x.id === 'P4-01B')
    const clip = (
      take?.props as { clip?: { burned?: string; url: string; lenSec: number } } | undefined
    )?.clip
    expect(clip?.burned).toMatch(
      /^Local build of [0-9a-f]{7}, mocked upstreams: no chain, no wallet\./,
    )
    expect(clip?.url).not.toMatch(/horagon\.xyz/)
    // It ends on "Recording your call" (7.9 s into the take): its mocked receipt is never shown.
    expect(clip?.lenSec).toBeLessThan(8)
  })
})

// ---- the film timeline, on a made-up film ------------------------------------------------------

const scene = (id: string, extra: Partial<FilmScene> = {}): FilmScene => ({
  id,
  title: id,
  tts: 'One two three. Four five six.',
  subtitle: '1 2 3. 4 5 6.',
  plannedSec: 10,
  beats: [],
  shots: [
    { id: `${id}-a`, kind: 'remotion', at: 0, minSec: 1, props: null },
    { id: `${id}-b`, kind: 'remotion', at: 5, minSec: 1, props: null, anchor: 'Four five' },
  ],
  captions: [
    { text: 'first', source: 's', facts: [], at: 0, until: 4 },
    { text: 'second', source: 's', facts: [], at: 5, until: 9, anchor: 'Four five' },
  ],
  ...extra,
})

const film: Film = {
  id: 'Test',
  maxSec: 60,
  scenes: [scene('A', { beats: [{ before: 'Four five', ms: 500 }] }), scene('B', { blocked: 'x' })],
}
const voice: LineVoice = {
  text: 'One two three. Four five six.',
  speechMs: 3000,
  pausesMs: [[1400, 1600]],
}

describe('filmTimeline', () => {
  it('cuts a voiced scene to its speech, its beats and its breath', () => {
    const cut = filmTimeline(film, { A: { ...voice, pausesMs: [[1400, 1600]] } })
    const a = cut.scenes[0]
    expect(a?.voiced).toBe(true)
    expect(a?.span).toEqual([0, Math.max(2000, LEAD_MS + 3000 + 500 + BREATH_MS)])
    // The beat cuts the file inside the pause and shifts what follows.
    expect(cut.segments).toEqual([
      { scene: 'A', fromMs: 0, toMs: 1500, atMs: LEAD_MS },
      { scene: 'A', fromMs: 1500, toMs: 3000, atMs: LEAD_MS + 1500 + 500 },
    ])
    // The anchored shot and caption start where the voice says their phrase.
    expect(a?.shots[1]?.span[0]).toBe(LEAD_MS + 1600 + 500)
    expect(a?.captions[1]?.span[0]).toBe(LEAD_MS + 1600 + 500)
    expect(a?.subtitles.map((s) => s.text)).toEqual(['1 2 3.', '4 5 6.'])
  })

  it('keeps a blocked or unrecorded scene silent on its planned length', () => {
    const cut = filmTimeline(film, { B: voice })
    expect(cut.silent).toEqual(['A', 'B'])
    const b = cut.scenes[1]?.span ?? [0, 0]
    expect(b[1] - b[0]).toBe(10_000)
    expect(cut.segments).toEqual([])
  })

  it('gives a caption at least 3 s when the scene has room', () => {
    const cut = filmTimeline(film, {})
    for (const c of cut.scenes[0]?.captions ?? []) {
      expect(c.span[1] - c.span[0]).toBeGreaterThanOrEqual(3000)
    }
  })

  it('trims a pause for a negative beat, the voice laid without a gap', () => {
    const f: Film = {
      ...film,
      scenes: [scene('A', { beats: [{ before: 'Four five', ms: -100 }] })],
    }
    const wide: LineVoice = { ...voice, pausesMs: [[1300, 1600]] }
    const cut = filmTimeline(f, { A: wide })
    expect(cut.segments).toEqual([
      { scene: 'A', fromMs: 0, toMs: 1400, atMs: LEAD_MS },
      { scene: 'A', fromMs: 1500, toMs: 3000, atMs: LEAD_MS + 1400 },
    ])
    expect(cut.scenes[0]?.shots[1]?.span[0]).toBe(LEAD_MS + 1600 - 100)
    // A trim that would leave less than 200 ms of the pause is refused.
    const bad = scene('A', { beats: [{ before: 'Four five', ms: -150 }] })
    expect(() => beatCuts(bad, wide)).toThrow(/needs a pause/)
  })

  it('reads a phrase from its measured mark, which must end a pause', () => {
    const s = scene('A', { marks: { 'Four five': 1600 } })
    expect(markedTime(s, voice, 'Four five six')).toBe(1600)
    expect(() => markedTime(scene('A', { marks: { Four: 1500 } }), voice, 'Four')).toThrow()
  })

  it('finds no beat phrase that the text lacks', () => {
    expect(() => beatCuts({ ...scene('C'), beats: [{ before: 'nope', ms: 1 }] }, voice)).toThrow()
  })
})

describe('film voice and sidecars', () => {
  const v: VoiceData = {
    voice: 'x',
    model: 'y',
    speed: 1,
    lines: { Test: { A: voice, B: { ...voice, text: 'old words' } } },
  }

  it('voices a scene only when its recording says its text', () => {
    const f: Film = { ...film, scenes: [scene('A'), scene('B')] }
    expect(Object.keys(filmSpeech(f, v))).toEqual(['A'])
    expect(filmStale(f, v)).toEqual(['Test/B'])
  })

  it('writes SRT cues with their times and sources', () => {
    expect(srtOf([{ text: 'hi', span: [1500, 63_250] }])).toBe(
      '1\n00:00:01,500 --> 00:01:03,250\nhi\n',
    )
    const cut = filmTimeline(film, {})
    expect(subtitlesSrt(cut)).toContain('1 2 3.')
    expect(sourcesSrt(cut)).toContain('Source: s')
  })
})

describe('clip zoom', () => {
  it('starts at the full frame and ends centred on its point, never past an edge', () => {
    expect(zoomView({ to: 2, x: 0.3, y: 0.5 }, 0, 1000, 500)).toEqual({ z: 1, tx: 0, ty: 0 })
    const end = zoomView({ to: 2, x: 0.3, y: 0.5 }, 1, 1000, 500)
    expect(end).toEqual({ z: 2, tx: 500 - 0.3 * 1000 * 2, ty: 250 - 0.5 * 500 * 2 })
    // A point near the edge is clamped so the view stays inside the frame.
    const edge = zoomView({ to: 2, x: 0.95, y: 0.5 }, 1, 1000, 500)
    expect(edge.tx).toBe(500 - 0.75 * 1000 * 2)
  })
})

describe('steadyClock', () => {
  const snap = (period: number, clockSecs: number | null) => ({ period, clockSecs })
  it('drops a post-game read that restarts the clock before Final', () => {
    const reads = [snap(4, 3), snap(4, 0), snap(4, 720), snap(4, null)]
    expect(steadyClock(reads)).toEqual([snap(4, 3), snap(4, 0), snap(4, null)])
  })
  it('keeps a period that really restarts, and every earlier period as served', () => {
    const ot = [snap(4, 0), snap(5, 300), snap(5, 0), snap(5, null)]
    expect(steadyClock(ot)).toEqual(ot)
    const early = [snap(3, 0), snap(3, 720), snap(3, 600)]
    expect(steadyClock(early)).toEqual(early)
  })
})
