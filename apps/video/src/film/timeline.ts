// A film's timeline, cut to its recorded voice, the way the promo's is (../timeline.ts): each
// scene lasts a 200 ms lead-in, its measured speech with the script's beats inserted as silence
// at the phrase they precede, a 350 ms breath and its hold, and never less than its shots' visual
// minimums. The voice is never sped up or squeezed. A scene with no current recording (blocked,
// or not generated yet) keeps the script's planned length and plays silent.
//
// Inside a scene, shots and captions keep the script's planned order and proportions; one with
// an anchor phrase starts as the voice says that phrase. Subtitles (the sidecar SRT) are timed
// one sentence at a time, each starting where the voice starts its sentence.
import { BREATH_MS, LEAD_MS, type LineVoice, phraseAt, type Span } from '../timeline'
import type { Film, FilmCaption, FilmScene } from './types'

/** A piece of a scene's voice file, laid at `atMs` of the film. */
export interface VoiceSegment {
  scene: string
  /** From and to, in ms of the scene's file. */
  fromMs: number
  toMs: number
  /** Where it starts in the film, in ms. */
  atMs: number
}

export interface SceneCut {
  id: string
  span: Span
  voiced: boolean
  shots: Array<{ id: string; span: Span }>
  captions: Array<{ caption: FilmCaption; span: Span }>
  subtitles: Array<{ text: string; span: Span }>
}

export interface FilmCut {
  durationMs: number
  scenes: SceneCut[]
  segments: VoiceSegment[]
  /** Scene ids voiced by a current recording. */
  voiced: string[]
  /** Scene ids that play silent, on their planned length. */
  silent: string[]
}

/** Sentences, split after a full stop or question mark before a letter or a figure. */
export const sentences = (text: string) => text.split(/(?<=[.?])\s+(?=[A-Za-z0-9"])/)

/** Where in the scene's file each beat cuts: inside the pause before its phrase. */
export function beatCuts(scene: FilmScene, v: LineVoice): Array<{ cutMs: number; ms: number }> {
  return scene.beats
    .map((b) => {
      if (!scene.tts.includes(b.before)) throw new Error(`${scene.id}: no phrase "${b.before}"`)
      const t = phraseAt(v, b.before)
      const pause = (v.pausesMs ?? []).find((p) => p[1] === t)
      return {
        cutMs: pause ? Math.round((pause[0] + pause[1]) / 2) : Math.max(0, t - 30),
        ms: b.ms,
      }
    })
    .sort((a, b) => a.cutMs - b.cutMs)
}

/** A phrase's time in the film, for a voiced scene laid from `start`. */
function voiceClock(start: number, cuts: Array<{ cutMs: number; ms: number }>) {
  return (fileMs: number) =>
    start + LEAD_MS + fileMs + cuts.filter((c) => c.cutMs <= fileMs).reduce((a, c) => a + c.ms, 0)
}

function cutScene(
  scene: FilmScene,
  start: number,
  v: LineVoice | null,
): { cut: SceneCut; segments: VoiceSegment[] } {
  const minMs = scene.shots.reduce((a, s) => a + s.minSec * 1000, 0)
  const plannedMs = scene.plannedSec * 1000
  let length: number
  let at: (phrase: string) => number | null
  const segments: VoiceSegment[] = []
  let speechEnd = start + plannedMs
  if (v) {
    const cuts = beatCuts(scene, v)
    const clock = voiceClock(start, cuts)
    const beats = cuts.reduce((a, c) => a + c.ms, 0)
    length = Math.max(minMs, LEAD_MS + v.speechMs + beats + BREATH_MS + (scene.holdSec ?? 0) * 1000)
    at = (phrase) => (scene.tts.includes(phrase) ? clock(phraseAt(v, phrase)) : null)
    const edges = [0, ...cuts.map((c) => c.cutMs), v.speechMs]
    for (let i = 0; i < edges.length - 1; i++) {
      const from = edges[i] as number
      segments.push({
        scene: scene.id,
        fromMs: from,
        toMs: edges[i + 1] as number,
        atMs: clock(from),
      })
    }
    speechEnd = clock(v.speechMs)
  } else {
    length = Math.max(minMs, plannedMs)
    at = () => null
  }
  const end = start + length
  const scale = length / plannedMs

  // Shots: planned order and proportion, or their anchor; each at least 1 s after the last.
  const starts: number[] = []
  for (const [i, s] of scene.shots.entries()) {
    const planned = start + s.at * 1000 * scale
    const anchored = s.anchor ? at(s.anchor) : null
    const prev = starts[i - 1]
    let t = i === 0 ? start : (anchored ?? planned)
    if (prev !== undefined) t = Math.max(t, prev + 1000)
    starts.push(Math.min(t, end - 500))
  }
  const shots = scene.shots.map((s, i) => ({
    id: s.id,
    span: [starts[i] as number, (starts[i + 1] ?? end) as number] as const,
  }))

  // Captions: their anchor or planned place; at least 3 s, never over the next one or the end.
  const capStarts = scene.captions.map((c) => {
    const anchored = c.anchor ? at(c.anchor) : null
    return anchored ?? start + c.at * 1000 * scale
  })
  const captions = scene.captions.map((c, i) => {
    const s = capStarts[i] as number
    const next = capStarts[i + 1] ?? end
    const planned = start + c.until * 1000 * scale
    const e = Math.min(next, end, Math.max(planned, s + 3000))
    return { caption: c, span: [s, e] as const }
  })

  // Subtitles: sentence by sentence on the voice, or in proportion to the characters.
  const subs = sentences(scene.subtitle)
  const said = sentences(scene.tts)
  if (subs.length !== said.length) {
    throw new Error(`${scene.id}: ${subs.length} subtitle sentences for ${said.length} spoken`)
  }
  const total = scene.tts.length
  let chars = 0
  const subStarts = said.map((s) => {
    const k = chars
    chars += s.length + 1
    const t = v ? (k === 0 ? start + LEAD_MS : at(s)) : null
    return t ?? start + LEAD_MS + ((speechEnd - start - LEAD_MS) * k) / total
  })
  const subtitles = subs.map((text, i) => ({
    text,
    span: [subStarts[i] as number, (subStarts[i + 1] ?? speechEnd) as number] as const,
  }))

  return {
    cut: { id: scene.id, span: [start, end], voiced: v !== null, shots, captions, subtitles },
    segments,
  }
}

/** The film's timeline, from the measured speech of its voiced scenes (by scene id). */
export function filmTimeline(film: Film, speech: Record<string, LineVoice | undefined>): FilmCut {
  let t = 0
  const scenes: SceneCut[] = []
  const segments: VoiceSegment[] = []
  for (const s of film.scenes) {
    const v = s.blocked ? null : (speech[s.id] ?? null)
    const r = cutScene(s, t, v)
    scenes.push(r.cut)
    segments.push(...r.segments)
    t = r.cut.span[1]
  }
  return {
    durationMs: t,
    scenes,
    segments,
    voiced: scenes.filter((s) => s.voiced).map((s) => s.id),
    silent: scenes.filter((s) => !s.voiced).map((s) => s.id),
  }
}
