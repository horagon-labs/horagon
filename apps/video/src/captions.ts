// The timed captions of each composition: the voice-over lines, in the shape @remotion/captions
// uses ({ text, startMs, endMs, timestampMs, confidence }), so the controller can swap in the
// timings of the generated voice later. `pnpm --filter @horagon/video run captions` writes them
// to apps/video/captions/.
import type { Line, Script } from './script'

export interface Caption {
  text: string
  startMs: number
  endMs: number
  timestampMs: number | null
  confidence: number | null
}

export interface CaptionTrack {
  composition: string
  durationMs: number
  captions: Caption[]
}

export const captionsOf = (script: Script): CaptionTrack => ({
  composition: script.composition,
  durationMs: script.durationMs,
  captions: script.lines.map((l: Line) => ({
    text: l.text,
    startMs: l.startMs,
    endMs: l.endMs,
    timestampMs: null,
    confidence: null,
  })),
})

/** The caption on screen at `ms`, or null between lines. */
export function captionAt(track: CaptionTrack, ms: number): Caption | null {
  return track.captions.find((c) => ms >= c.startMs && ms < c.endMs) ?? null
}

/**
 * Problems with a track's timing: a line that ends before it starts, overlaps the one before, or
 * runs past the composition. Empty when the track is in order.
 */
export function timingProblems(track: CaptionTrack): string[] {
  const out: string[] = []
  let prevEnd = 0
  for (const c of track.captions) {
    if (!(c.endMs > c.startMs)) out.push(`"${c.text}" ends before it starts`)
    if (c.startMs < prevEnd) out.push(`"${c.text}" starts before the line before it ends`)
    if (c.endMs > track.durationMs) out.push(`"${c.text}" runs past the end`)
    prevEnd = c.endMs
  }
  return out
}
