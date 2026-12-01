// A film's recorded voice: one file per scene (<audio dir>/<film id>/<scene id>.mp3), measured
// into data/voice.json under the film's id like every other composition. A scene is voiced when
// its recording says exactly the scene's TTS text; a blocked scene is never voiced.
import type { LineVoice } from '../timeline'
import { type VoiceData, voiceData } from '../voice'
import type { Film } from './types'

/** The scenes the voice reads: every scene not blocked, its id and its exact text. */
export const filmWords = (film: Film) =>
  film.scenes.filter((s) => !s.blocked).map((s) => ({ id: s.id, text: s.tts }))

/** Each scene's measured speech, when its recording is current. */
export function filmSpeech(film: Film, v: VoiceData = voiceData): Record<string, LineVoice> {
  const rec = v.lines[film.id] ?? {}
  const out: Record<string, LineVoice> = {}
  for (const s of film.scenes) {
    const r = rec[s.id]
    if (!s.blocked && r && r.text === s.tts) out[s.id] = r
  }
  return out
}

/** Recordings that no longer say their scene's text. */
export function filmStale(film: Film, v: VoiceData = voiceData): string[] {
  const rec = v.lines[film.id] ?? {}
  return film.scenes
    .filter((s) => rec[s.id] && (rec[s.id] as LineVoice).text !== s.tts)
    .map((s) => `${film.id}/${s.id}`)
}
