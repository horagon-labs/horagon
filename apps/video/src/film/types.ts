// A film as data: scenes, each one request to the voice, with its subtitle, its beats (silences
// added in the edit at a phrase), its shots and its captions. Both R11 films (the pitch and the
// technical film) are written in this shape, so they share the timeline (film/timeline.ts), the
// voice tools (scripts/voice*.ts), the sidecar SRTs (film/srt.ts) and the shot components
// (film/components). Every number a caption shows comes from a Fact with its named source.

/** A value with where it was read: a file at a commit, an API answer, a chain read, a run. */
export interface Fact {
  value: string
  /** The source, as the sources SRT and the description name it. */
  source: string
  /** When it was read (UTC), when the source is a read. */
  readAt?: string
}

/** A placeholder for a value that cannot be read yet: drawn as a marked slot, listed. */
export interface Token {
  token: string
  /** What fills it, and from where. */
  source: string
}

export interface FilmCaption {
  text: string
  /** Every source behind the caption's numbers (shipped in the sources SRT, never burned in). */
  source: string
  /** The facts its numbers come from: each number in `text` must be one of their values. */
  facts: Fact[]
  /** Planned start, in s from the scene's planned start (the script's table). */
  at: number
  /** Planned end, in s from the scene's planned start. */
  until: number
  /** Starts as the voice says this phrase (of the scene's TTS text), when given. */
  anchor?: string
  /** Tokens it still waits for: drawn as marked slots in a draft. */
  tokens?: Token[]
}

/** A beat: a silence of `ms` inserted in the edit just before `before` is said (negative: that much of the pause there is trimmed). */
export interface Beat {
  before: string
  ms: number
}

export type ShotKind = 'remotion' | 'site-clip' | 'live-clip' | 'code' | 'mcp' | 'user'

export interface FilmShot<P = unknown> {
  id: string
  kind: ShotKind
  /** Planned start, in s from the scene's planned start. */
  at: number
  /** Starts as the voice says this phrase, when given (never before the planned order). */
  anchor?: string
  /** The shortest it may run, in s (its visual minimum). */
  minSec: number
  /** What the shot draws: read by the composition's shot table. */
  props: P
}

export interface FilmScene<P = unknown> {
  id: string
  title: string
  /** Sent to the voice exactly. */
  tts: string
  /** The sidecar subtitle (numbers as figures); one sentence per TTS sentence. */
  subtitle: string
  /** The script's planned length, in s. */
  plannedSec: number
  beats: Beat[]
  shots: FilmShot<P>[]
  captions: FilmCaption[]
  /** Not voiced yet, and why (a take or a read it waits for). */
  blocked?: string
  /**
   * Where a phrase starts in the recording, in ms, read from its waveform: for a phrase the
   * proportional estimate snaps to the wrong pause (S1: "The market on that game" after the
   * question's pause, not after "that game,"). Valid only for the recording it was read from.
   */
  marks?: Record<string, number>
  /** Seconds the scene holds after its last word (the end card's hold). */
  holdSec?: number
}

export interface Film<P = unknown> {
  /** The composition id, and the voice folder. */
  id: string
  /** The hard limit, in s. */
  maxSec: number
  scenes: FilmScene<P>[]
}
