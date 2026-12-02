// Scene times in ms, cut to the voice. Each scene lasts as long as its lines take to say: a
// lead-in, each line's measured speech (voice.ts), and a breath after it. It is never shorter than
// its fixed length below, which is the scene's visual minimum and the whole timeline whenever a
// composition has no recorded voice (a new night), so a render never breaks. The faces move with
// the voice, not the voice with the faces: the needle reaches the low as the low line starts,
// holds it while the line is said, and reaches Final as the voice says "Final".

export const FPS = 30

/** From a scene's start to its first line. */
export const LEAD_MS = 200
/** After every line, before the next line or the next scene. */
export const BREATH_MS = 350

export type Span = readonly [number, number]

/** One recorded line: the words the file says, how long the speech lasts, and its pauses. */
export interface LineVoice {
  text: string
  speechMs: number
  /** Silences inside the speech, in ms from the line's start (sentence and clause ends). */
  pausesMs?: Span[]
}

/** A composition's recorded lines, by line id. */
export type Speech = Record<string, LineVoice>

/** The hero face's beats, in ms of the composition (HeroFace's timing, before frames). */
export interface HeroBeats {
  /** The needle starts to fall from the open. */
  start: number
  /** It reaches the winner's low. */
  low: number
  /** It leaves the low. */
  leave: number
  /** It reaches the first Final read. */
  final: number
  /** The result pins the needle at 100. */
  pin: number
}

export interface Timeline<S extends string> {
  scenes: Record<S, Span>
  /** Each line's window: from its start to the end of its speech. */
  lines: Record<string, Span>
  hero: HeroBeats
  durationMs: number
  /** True when cut to a recorded voice, false on the fixed timeline. */
  voiced: boolean
}

// The fixed timeline. Its scene lengths are the visual minimums.
export const PROMO = {
  hook: [0, 3200],
  fall: [3200, 9400],
  comeback: [9400, 13600],
  disclosure: [13600, 16600],
  check: [16600, 21000],
  end: [21000, 24000],
} as const satisfies Record<string, Span>

export const RECAP = {
  title: [0, 3600],
  faces: [3600, 13200],
  hero: [13200, 21600],
  record: [21600, 25200],
  disclosure: [25200, 28800],
  end: [28800, 32000],
} as const satisfies Record<string, Span>

export type PromoScene = keyof typeof PROMO
export type RecapScene = keyof typeof RECAP

/** The fixed recap hero's beats: the face and its captions share them. */
export const RECAP_HERO = {
  start: RECAP.hero[0] + 300,
  low: RECAP.hero[0] + 3400,
  leave: RECAP.hero[0] + 4600,
  final: RECAP.hero[1] - 1900,
  pin: RECAP.hero[1] - 1600,
} as const satisfies HeroBeats

export const PROMO_FIXED: Timeline<PromoScene> = {
  scenes: PROMO,
  lines: {
    hook: [300, 2900],
    game: [PROMO.fall[0] + 200, PROMO.fall[0] + 3500],
    low: [PROMO.fall[0] + 3800, PROMO.fall[1] - 100],
    comeback: [PROMO.comeback[0] + 200, PROMO.comeback[1] - 300],
    disclosure: [PROMO.disclosure[0] + 200, PROMO.disclosure[1] - 200],
    check: [PROMO.check[0] + 200, PROMO.check[1] - 300],
    end: [PROMO.end[0] + 200, PROMO.end[1] - 300],
  },
  hero: {
    start: PROMO.fall[0] + 300,
    low: PROMO.fall[0] + 3800,
    leave: PROMO.fall[1] + 200,
    final: PROMO.comeback[1] - 1500,
    pin: PROMO.comeback[1] - 1200,
  },
  durationMs: PROMO.end[1],
  voiced: false,
}

export const RECAP_FIXED: Timeline<RecapScene> = {
  scenes: RECAP,
  lines: {
    title: [300, RECAP.title[1] - 200],
    faces: [RECAP.faces[0] + 300, RECAP.faces[0] + 4200],
    upsets: [RECAP.faces[0] + 4600, RECAP.faces[1] - 300],
    hero: [RECAP_HERO.start, RECAP_HERO.low - 200],
    heroLow: [RECAP_HERO.low, RECAP_HERO.final - 200],
    heroFinal: [RECAP_HERO.final, RECAP.hero[1] - 300],
    record: [RECAP.record[0] + 300, RECAP.record[1] - 300],
    disclosure: [RECAP.disclosure[0] + 200, RECAP.disclosure[1] - 200],
    end: [RECAP.end[0] + 200, RECAP.end[1] - 300],
  },
  hero: RECAP_HERO,
  durationMs: RECAP.end[1],
  voiced: false,
}

/**
 * The face's own minimums, read off the fixed timeline: how long after its scene starts the
 * needle may begin to fall, how long the fall, the hold at the low and the climb to Final take at
 * the least, the step from Final to the pin, and how long the pinned face stays to its scene's end.
 */
export function motionOf(f: Timeline<string>, heroScene: Span) {
  return {
    startAfter: f.hero.start - heroScene[0],
    fall: f.hero.low - f.hero.start,
    hold: f.hero.leave - f.hero.low,
    climb: f.hero.final - f.hero.leave,
    pin: f.hero.pin - f.hero.final,
    settle: heroScene[1] - f.hero.pin,
  }
}

const PROMO_MOTION = motionOf(PROMO_FIXED, [PROMO.fall[0], PROMO.comeback[1]])
const RECAP_MOTION = motionOf(RECAP_FIXED, RECAP.hero)

/**
 * Where `phrase` starts inside a recorded line, in ms from the line's start. The voice pauses at
 * the line's punctuation: the phrase after the k-th mark starts where the k-th pause ends. After
 * a sentence end, the voice takes its longest breath, so the phrase starts where the longest pause
 * that begins before its place in proportion ends: a voice that also pauses inside a clause
 * ("Then … the comeback.") would otherwise shift the count. With no pause to go by, the place is
 * read in proportion to the characters before it.
 */
export function phraseAt(line: LineVoice, phrase: string): number {
  const k = line.text.indexOf(phrase)
  if (k <= 0) return 0
  const marks = line.text.slice(0, k).match(/[.,:;?](?=\s)/g) ?? []
  const guess = Math.round((line.speechMs * k) / line.text.length)
  const pauses = line.pausesMs ?? []
  if (marks.at(-1) === '.' || marks.at(-1) === '?') {
    let breath: Span | undefined
    for (const p of pauses) {
      if (p[0] < guess && (!breath || p[1] - p[0] > breath[1] - breath[0])) breath = p
    }
    if (breath) return breath[1]
  }
  const pause = marks.length > 0 ? pauses[marks.length - 1] : undefined
  if (pause) return pause[1]
  return guess
}

/** Lays lines one after another on a recorded voice. */
class Cut {
  readonly lines: Record<string, Span> = {}
  constructor(private readonly speech: Speech) {}

  /** Says line `id` from `at`; returns where its speech ends. */
  say(id: string, at: number): number {
    const v = this.speech[id]
    if (!v) throw new Error(`no recorded line ${id}`)
    this.lines[id] = [at, at + v.speechMs]
    return at + v.speechMs
  }

  voice(id: string): LineVoice {
    const v = this.speech[id]
    if (!v) throw new Error(`no recorded line ${id}`)
    return v
  }

  /** A scene of plain lines from `start`, never shorter than `min`'s length. */
  scene(start: number, min: Span, ids: readonly string[]): Span {
    let at = start + LEAD_MS
    for (const id of ids) at = this.say(id, at) + BREATH_MS
    return [start, Math.max(start + min[1] - min[0], at)]
  }
}

/** The promo's timeline: cut to its recorded voice, or the fixed one without it. */
export function promoTimeline(speech: Speech | null): Timeline<PromoScene> {
  if (!speech) return PROMO_FIXED
  const m = PROMO_MOTION
  const c = new Cut(speech)
  const hook = c.scene(0, PROMO.hook, ['hook'])

  // The game while the needle falls; the low line as it reaches the low, held while it is said.
  let s = hook[1]
  const low = c.say('game', s + LEAD_MS) + BREATH_MS
  const lowEnd = c.say('low', low)
  const fall: Span = [s, Math.max(s + PROMO.fall[1] - PROMO.fall[0], lowEnd + BREATH_MS)]
  const start = Math.max(s + m.startAfter, low - m.fall)
  const leave = Math.max(lowEnd, low + m.hold)

  // The comeback line, placed so the face reads Final as the voice says it.
  s = fall[1]
  const toFinal = phraseAt(c.voice('comeback'), 'Final')
  const at = Math.max(s + LEAD_MS, leave + m.climb - toFinal)
  const end = c.say('comeback', at)
  const final = at + toFinal
  const pin = final + m.pin
  const comeback: Span = [
    s,
    Math.max(s + PROMO.comeback[1] - PROMO.comeback[0], end + BREATH_MS, pin + m.settle),
  ]

  const disclosure = c.scene(comeback[1], PROMO.disclosure, ['disclosure'])
  const check = c.scene(disclosure[1], PROMO.check, ['check'])
  const last = c.scene(check[1], PROMO.end, ['end'])
  return {
    scenes: { hook, fall, comeback, disclosure, check, end: last },
    lines: c.lines,
    hero: { start, low, leave, final, pin },
    durationMs: last[1],
    voiced: true,
  }
}

/** A night recap's timeline: cut to that night's recorded voice, or the fixed one without it. */
export function recapTimeline(speech: Speech | null): Timeline<RecapScene> {
  if (!speech) return RECAP_FIXED
  const m = RECAP_MOTION
  const c = new Cut(speech)
  const title = c.scene(0, RECAP.title, ['title'])
  const faces = c.scene(title[1], RECAP.faces, ['faces', 'upsets'])

  // The hero: the game while the needle falls, the low once it is there, the climb back, and
  // the final as the face reads Final.
  const s = faces[1]
  const low = c.say('hero', s + LEAD_MS) + BREATH_MS
  const lowEnd = c.say('heroLow', low)
  const leave = Math.max(lowEnd, low + m.hold)
  const final = Math.max(lowEnd + BREATH_MS, leave + m.climb)
  const end = c.say('heroFinal', final)
  const start = Math.max(s + m.startAfter, low - m.fall)
  const pin = final + m.pin
  const hero: Span = [
    s,
    Math.max(s + RECAP.hero[1] - RECAP.hero[0], end + BREATH_MS, pin + m.settle),
  ]

  const record = c.scene(hero[1], RECAP.record, ['record'])
  const disclosure = c.scene(record[1], RECAP.disclosure, ['disclosure'])
  const last = c.scene(disclosure[1], RECAP.end, ['end'])
  return {
    scenes: { title, faces, hero, record, disclosure, end: last },
    lines: c.lines,
    hero: { start, low, leave, final, pin },
    durationMs: last[1],
    voiced: true,
  }
}

export const toFrame = (ms: number) => Math.round((ms / 1000) * FPS)
