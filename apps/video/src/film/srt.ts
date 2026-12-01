// The sidecar files a film ships with: the voice-over subtitles, and the sources of every caption,
// timed with the captions (per-caption sources are never burned into the frame).
import type { FilmCut } from './timeline'

const stamp = (ms: number) => {
  const t = Math.max(0, Math.round(ms))
  const h = Math.floor(t / 3_600_000)
  const m = Math.floor(t / 60_000) % 60
  const s = Math.floor(t / 1000) % 60
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(t % 1000, 3)}`
}

export function srtOf(cues: Array<{ text: string; span: readonly [number, number] }>): string {
  return cues
    .map((c, i) => `${i + 1}\n${stamp(c.span[0])} --> ${stamp(c.span[1])}\n${c.text}\n`)
    .join('\n')
}

/** The voice-over, one sentence per cue. */
export const subtitlesSrt = (cut: FilmCut) => srtOf(cut.scenes.flatMap((s) => s.subtitles))

/** Each caption with its sources, on the caption's own times. */
export const sourcesSrt = (cut: FilmCut) =>
  srtOf(
    cut.scenes.flatMap((s) =>
      s.captions.map((c) => ({
        text: `${c.caption.text}\nSource: ${c.caption.source}`,
        span: c.span,
      })),
    ),
  )
