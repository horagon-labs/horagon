// Where renders and audio live: outside the repo, never committed. The media folder is
// <repo>/../media/video, or HORAGON_MEDIA_DIR; the voice and music sit in its audio/ folder:
//   audio/<composition>/<lineId>.mp3   one file per line (voice.ts)
//   audio/<composition>/<lineId>.txt   the words that file says, for the stale check
//   audio/<composition>/voice.wav      the assembled track (voice-track.ts)
//   audio/music/promo.mp3, recap.mp3   the music beds, when present
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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

/** Every composition with a voice-over, its words and its timed script: the promo, each night. */
export function voicedCompositions(): Array<{ id: string; words: Words[]; script: Script }> {
  return [
    { id: PROMO_ID, words: promoWords(), script: promoScript() },
    ...recapDates().map((d) => ({ id: recapId(d), words: recapWords(d), script: recapScript(d) })),
  ]
}

/** The value after `name` in the arguments, if any. */
export function flagOf(args: readonly string[], name: string): string | undefined {
  const k = args.indexOf(name)
  return k >= 0 ? args[k + 1] : undefined
}
