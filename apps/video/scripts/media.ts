// Where renders and audio live: outside the repo, never committed. The media folder is
// <repo>/../media/video, or HORAGON_MEDIA_DIR; the voice and music sit in its audio/ folder:
//   audio/<composition>/<lineId>.mp3   one file per line (voice.ts); a film: one per scene
//   audio/<composition>/<lineId>.txt   the words that file says, for the stale check
//   audio/<composition>/voice.wav      the assembled track (voice-track.ts)
//   audio/music/promo.mp3, recap.mp3   the music beds, when present; a film's bed is
//   audio/music/<film id>-bed.mp3, looped into audio/<film id>/music.wav
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { filmWords } from '../src/film/voice'
import { pitchCut } from '../src/films/pitch/cut'
import { PITCH } from '../src/films/pitch/script'
import { techCut } from '../src/films/technical/cut'
import { TECHNICAL } from '../src/films/technical/script'
import {
  PROMO_ID,
  promoScript,
  promoWords,
  recapDates,
  recapId,
  recapScript,
  recapWords,
  type Script,
  type Words,
} from '../src/script'

export const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const repo = resolve(pkg, '..', '..')

export const mediaDir = () =>
  resolve(process.env.HORAGON_MEDIA_DIR ?? join(repo, '..', 'media', 'video'))

export const audioDir = () => join(mediaDir(), 'audio')
export const clipsDir = () => join(mediaDir(), 'clips')
export const filmsDir = () => join(mediaDir(), 'films')

/** A piece of a line file laid at `atMs` (a whole file when `toMs` is null). */
export interface TrackPiece {
  line: string
  fromMs: number
  toMs: number | null
  atMs: number
}

export interface Voiced {
  id: string
  words: Words[]
  /** True for a film: its scenes are measured and voiced one by one, as their files exist. */
  partial: boolean
  track: { durationMs: number; voiced: boolean; pieces: TrackPiece[] }
}

const whole = (s: Script): Voiced['track'] => ({
  durationMs: s.durationMs,
  voiced: s.voiced,
  pieces: s.lines.map((l) => ({ line: l.id, fromMs: 0, toMs: null, atMs: l.startMs })),
})

/** Every composition with a voice-over: the promo, each night, and the films. */
export function voicedCompositions(): Voiced[] {
  const pitch = pitchCut()
  const tech = techCut()
  return [
    { id: PROMO_ID, words: promoWords(), partial: false, track: whole(promoScript()) },
    ...recapDates().map((d) => ({
      id: recapId(d),
      words: recapWords(d),
      partial: false,
      track: whole(recapScript(d)),
    })),
    {
      id: PITCH.id,
      words: filmWords(PITCH).map((w) => ({ ...w, voice: 'product' as const })),
      partial: true,
      track: {
        durationMs: pitch.durationMs,
        voiced: pitch.voiced.length > 0,
        pieces: pitch.segments.map((s) => ({
          line: s.scene,
          fromMs: s.fromMs,
          toMs: s.toMs,
          atMs: s.atMs,
        })),
      },
    },
    {
      id: TECHNICAL.id,
      words: filmWords(TECHNICAL).map((w) => ({ ...w, voice: 'product' as const })),
      partial: true,
      track: {
        durationMs: tech.durationMs,
        voiced: tech.voiced.length > 0,
        pieces: tech.segments.map((s) => ({
          line: s.scene,
          fromMs: s.fromMs,
          toMs: s.toMs,
          atMs: s.atMs,
        })),
      },
    },
  ]
}

/** The value after `name` in the arguments, if any. */
export function flagOf(args: readonly string[], name: string): string | undefined {
  const k = args.indexOf(name)
  return k >= 0 ? args[k + 1] : undefined
}
