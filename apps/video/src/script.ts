// The voice-over, as data: one line per beat. The words come first (every number in a line is
// read from the story; none is typed here), then the times: each line is laid on the timeline cut
// to its recorded voice (timeline.ts, voice.ts), or on the fixed timeline where a composition has
// no recorded voice yet. The words follow the house rules: call, price, chance, play money; never
// the words the wording test bans; no exclamation mark.
import {
  dateWords,
  story as defaultStory,
  gameOf,
  heroGame,
  margin,
  nightOf,
  type Story,
  swaps,
} from './story'
import { UPSET_MAX_BPS } from './story/rules'
import {
  type HeroBeats,
  type PromoScene,
  promoTimeline,
  type RecapScene,
  recapTimeline,
  type Span,
  type Timeline,
} from './timeline'
import { speechOf, type VoiceData, voiceData } from './voice'

/** Who speaks: the product (Space Grotesk) or the machine (JetBrains Mono). */
export type Voice = 'product' | 'machine'

export interface Line {
  id: string
  text: string
  startMs: number
  endMs: number
  voice: Voice
}

/** A line before it is timed: what is said, and in which voice. */
export type Words = Omit<Line, 'startMs' | 'endMs'>

export interface Script<S extends string = string> {
  composition: string
  durationMs: number
  lines: Line[]
  /** Each scene's span, in ms of the composition. */
  scenes: Record<S, Span>
  /** The hero face's beats, in ms of the composition. */
  hero: HeroBeats
  /** True when the times follow the recorded voice. */
  voiced: boolean
}

export const END_LINE = 'Game time, kept. Play money on Solana devnet.'
export const HOOK = "What was your team's chance at the low?"

const pctOf = (bps: number) => `${Math.round(bps / 100)}%`

/**
 * Holds a unit together on one caption line: a game clock ("Q2 3:05"), a count ("4 of 10 games"),
 * a date ("November 29"). Its spaces become no-break spaces, which a voice reads as spaces.
 */
export const keep = (s: string) => s.replace(/ /g, '\u00a0')

/** Lays the words on a timeline: each line takes its window, the script its scenes and beats. */
function timed<S extends string>(composition: string, words: Words[], t: Timeline<S>): Script<S> {
  return {
    composition,
    durationMs: t.durationMs,
    lines: words.map((w) => {
      const span = t.lines[w.id]
      if (!span) throw new Error(`${composition}: no time for line ${w.id}`)
      return { ...w, startMs: span[0], endMs: span[1] }
    }),
    scenes: t.scenes,
    hero: t.hero,
    voiced: t.voiced,
  }
}

export const PROMO_ID = 'Promo'
export const recapId = (date: string) => `NightRecap-${date}`

/** The promo's words, untimed. */
export function promoWords(s: Story = defaultStory): Words[] {
  const h = heroGame(s)
  const low = h.low
  const final = h.moments.final
  if (!low || !final || !h.winner || !h.loser || !h.result?.match) {
    throw new Error(`hero ${h.id} lacks a low, a final or a checked result`)
  }
  const calls = swaps(h.calls)
  const product = (id: string, text: string): Words => ({ id, text, voice: 'product' })
  return [
    product('hook', HOOK),
    product(
      'game',
      `${h.away} at ${h.home}, ${keep(dateWords(h.date))}, ET. ${h.winner} opened at ${h.moments.open?.pct ?? low.pct}.`,
    ),
    product(
      'low',
      `${keep(low.clock)}. ${h.winner} ${keep(margin(low))}. Chance to win: ${low.pct}.`,
    ),
    product(
      'comeback',
      `Then the comeback. Final: ${keep(`${h.winner} ${final.winnerScore}`)}, ${keep(`${h.loser} ${final.loserScore}`)}.`,
    ),
    product(
      'disclosure',
      `Our reference agent, horagon:bot, sent ${keep(`${calls.agent} of ${calls.total} swaps`)} on this market.`,
    ),
    product('check', 'Checked: the evidence hash matches the hash on chain.'),
    product('end', END_LINE),
  ]
}

export function promoScript(s: Story = defaultStory, v: VoiceData = voiceData): Script<PromoScene> {
  const words = promoWords(s)
  return timed(PROMO_ID, words, promoTimeline(speechOf(PROMO_ID, words, v)))
}

/** A night recap's words, untimed. */
export function recapWords(date: string, s: Story = defaultStory): Words[] {
  const n = nightOf(date, s)
  if (!n.hero) throw new Error(`no finished game on ET ${date}`)
  const h = gameOf(n.hero, s)
  const low = h.low
  const final = h.moments.final
  if (!low || !final || !h.winner || !h.loser) {
    throw new Error(`night hero ${h.id} lacks a low or a final`)
  }
  const calls = swaps(n.calls)
  const count =
    n.unfinished > 0
      ? `${keep(`${n.finals} of ${n.games.length} games`)} final when we read it.`
      : `${keep(`${n.games.length} games`)}, ${keep(`${n.upsets} ${n.upsets === 1 ? 'upset' : 'upsets'}`)}.`
  const product = (id: string, text: string): Words => ({ id, text, voice: 'product' })
  return [
    product('title', `${keep(dateWords(date))}, ET. ${count}`),
    product('faces', "Each face stops at the winner's lowest chance."),
    product('upsets', `An upset is marked: the winner opened at ${pctOf(UPSET_MAX_BPS)} or less.`),
    // Three lines on the face's own beats: the game while the needle falls, the low only once
    // the face reaches it, the final once the face reads Final.
    product(
      'hero',
      `${h.away} at ${h.home}. ${h.winner} opened at ${h.moments.open?.pct ?? low.pct}.`,
    ),
    product(
      'heroLow',
      `The lowest: ${h.winner} at ${low.pct}, ${keep(low.clock)}, ${keep(margin(low))}.`,
    ),
    product(
      'heroFinal',
      `Final: ${keep(`${h.winner} ${final.winnerScore}`)}, ${keep(`${h.loser} ${final.loserScore}`)}.`,
    ),
    product('record', `${keep(`${n.checked} of ${n.finals} results`)} checked on chain.`),
    product(
      'disclosure',
      `Our reference agent, horagon:bot, sent ${keep(`${calls.agent} of ${calls.total} swaps`)}. Fans sent ${calls.fans}.`,
    ),
    product('end', END_LINE),
  ]
}

export function recapScript(
  date: string,
  s: Story = defaultStory,
  v: VoiceData = voiceData,
): Script<RecapScene> {
  const id = recapId(date)
  const words = recapWords(date, s)
  return timed(id, words, recapTimeline(speechOf(id, words, v)))
}

/** The nights a recap is rendered for: every snapshotted night with a finished game. */
export const recapDates = (s: Story = defaultStory) =>
  s.nights.filter((n) => n.hero !== null).map((n) => n.date)
