// The recorded voice, as measured (data/voice.json, written by `voice:measure`): for each
// composition and line, the words the file says and how long the speech lasts. The timeline
// (timeline.ts) is cut to these lengths. A line whose words no longer match the script is stale:
// its composition falls back to the fixed timeline, and the test fails until it is generated
// and measured again.
import data from '../data/voice.json'
import { spoken } from './spoken'
import type { LineVoice, Span, Speech } from './timeline'

export interface VoiceData {
  /** The voice id the lines were generated with. */
  voice: string
  model: string
  speed: number
  lines: Record<string, Record<string, LineVoice>>
}

export const voiceData = data as unknown as VoiceData

/**
 * Why a composition's recorded voice cannot be used for these lines: a line with no recording,
 * or one whose recorded words differ from what the voice would read now. Empty when it fits.
 */
export function voiceProblems(
  composition: string,
  lines: readonly { id: string; text: string }[],
  v: VoiceData = voiceData,
): string[] {
  const rec = v.lines[composition]
  if (!rec) return [`${composition}: no recorded voice`]
  const out: string[] = []
  for (const l of lines) {
    const r = rec[l.id]
    if (!r) out.push(`${composition}/${l.id}: no recording`)
    else if (r.text !== spoken(l.text)) {
      out.push(
        `${composition}/${l.id}: stale, recorded "${r.text}", script reads "${spoken(l.text)}"`,
      )
    }
  }
  return out
}

/** The composition's measured speech, or null when any line is missing or stale. */
export function speechOf(
  composition: string,
  lines: readonly { id: string; text: string }[],
  v: VoiceData = voiceData,
): Speech | null {
  if (voiceProblems(composition, lines, v).length > 0) return null
  const rec = v.lines[composition] as Record<string, LineVoice>
  return Object.fromEntries(lines.map((l) => [l.id, rec[l.id] as LineVoice]))
}

/**
 * A line's speech length and pauses, from its file's length and silences (in s, as ffmpeg's
 * silencedetect reports them). The silence that reaches the end of the file (within 0.1 s: the
 * encoder pads it) is trailing and ends the speech; the silences inside the speech are its pauses.
 */
export function measureOf(silences: ReadonlyArray<readonly [number, number]>, length: number) {
  const ms = (s: number) => Math.round(s * 1000)
  const tail = silences.find(([, e]) => e >= length - 0.1)
  const speechS = tail ? tail[0] : length
  const pausesMs: Span[] = silences
    .filter(([a, e]) => a > 0 && e < speechS)
    .map(([a, e]) => [ms(a), ms(e)] as const)
  return { speechMs: ms(speechS), pausesMs }
}
