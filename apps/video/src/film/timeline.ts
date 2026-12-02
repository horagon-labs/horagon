// A film's timeline, cut to its recorded voice, the way the promo's is (../timeline.ts): each
// scene lasts a 200 ms lead-in, its measured speech with the script's beats inserted as silence
// at the phrase they precede, a 350 ms breath and its hold, and never less than its shots' visual
// minimums. The voice is never sped up or squeezed. A scene with no current recording (blocked,
// or not generated yet) keeps the script's planned length and plays silent.
//
// Inside a scene, shots and captions keep the script's planned order and proportions; one with
// an anchor phrase starts as the voice says that phrase. Subtitles (the sidecar SRT) are timed
// one sentence at a time, each starting where the voice starts its sentence.
import { BREATH_MS, LEAD_MS, type LineVoice, type Span } from '../timeline'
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

/** How far a pause may sit from the estimate and still be the one before the phrase. */
const SNAP_MS = 1500

/**
 * Where `phrase` starts in a scene's recording, in ms. A scene is a long line, so the place is
 * first read in proportion to the characters before it over the speaking time (the pauses
 * between are kept as they fall); a phrase that follows a punctuation mark then snaps to the end
 * of the nearest pause, where the voice took that breath.
 */
export function phraseTime(v: LineVoice, phrase: string): number {
  const k = v.text.indexOf(phrase)
  if (k <= 0) return 0
  const pauses = [...(v.pausesMs ?? [])].sort((a, b) => a[0] - b[0])
  const speaking = v.speechMs - pauses.reduce((a, p) => a + (p[1] - p[0]), 0)
  let left = (speaking * k) / v.text.length
  let t = 0
  for (const p of pauses) {
    if (p[0] - t >= left) break
    left -= p[0] - t
    t = p[1]
  }
  const guess = Math.round(t + left)
  if (!/[.,:;?]\s*$/.test(v.text.slice(0, k))) return guess
  let best: Span | undefined
  for (const p of pauses) {
    if (Math.abs(p[1] - guess) > SNAP_MS) continue
    if (!best || Math.abs(p[1] - guess) < Math.abs(best[1] - guess)) best = p
  }
  return best ? best[1] : guess
}

/**
 * Where `phrase` starts in the scene's recording: the scene's measured mark for it (a mark whose
 * phrase starts it, or that it starts), else phraseTime's estimate.
 */
export function markedTime(scene: FilmScene, v: LineVoice, phrase: string): number {
  const marks = Object.entries(scene.marks ?? {})
  const m = marks.find(([k]) => phrase.startsWith(k) || k.startsWith(phrase))
  if (!m) return phraseTime(v, phrase)
  if (!(v.pausesMs ?? []).some((p) => p[1] === m[1])) {
    throw new Error(
      `${scene.id}: the mark of "${m[0]}" (${m[1]} ms) ends no pause of the recording`,
    )
  }
  return m[1]
}

/** Where in the scene's file each beat cuts: inside the pause before its phrase. */
export function beatCuts(scene: FilmScene, v: LineVoice): Array<{ cutMs: number; ms: number }> {
  return scene.beats
    .map((b) => {
      if (!scene.tts.includes(b.before)) throw new Error(`${scene.id}: no phrase "${b.before}"`)
      const t = markedTime(scene, v, b.before)
      const pause = (v.pausesMs ?? []).find((p) => p[1] === t)
      if (b.ms < 0 && (!pause || pause[1] - pause[0] + b.ms < 200)) {
        throw new Error(
          `${scene.id}: a ${b.ms} ms trim before "${b.before}" needs a pause 200 ms longer`,
        )
      }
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
    at = (phrase) => (scene.tts.includes(phrase) ? clock(markedTime(scene, v, phrase)) : null)
    // A beat of negative ms trims that much of the pause's middle: the piece before ends half
    // of it early, the next starts half of it late, and the clock closes the gap.
    let from = 0
    for (const c of [...cuts, { cutMs: v.speechMs, ms: 0 }]) {
      const trim = Math.max(0, -c.ms) / 2
      segments.push({ scene: scene.id, fromMs: from, toMs: c.cutMs - trim, atMs: clock(from) })
      from = c.cutMs + trim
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
  // Starts keep the script order: each 3 s after the one before (1 s for an anchored one), and 1.5 s before the end.
  const capStarts: number[] = []
  for (const c of scene.captions) {
    const anchored = c.anchor ? at(c.anchor) : null
    const prev = capStarts[capStarts.length - 1]
    let t = anchored ?? start + c.at * 1000 * scale
    if (prev !== undefined) t = Math.max(t, prev + (anchored === null ? 3000 : 1000))
    capStarts.push(Math.max(start, Math.min(t, end - 1500)))
  }
  // Too many for the room left: pull the crowded ones back, 2.5 s apart, never before the start.
  for (let i = capStarts.length - 2; i >= 0; i--) {
    const next = capStarts[i + 1] as number
    capStarts[i] = Math.max(start, Math.min(capStarts[i] as number, next - 2500))
  }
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
