// The voice-over, as data: one line per beat, each with its target time inside its scene
// (timeline.ts), so the voice can be generated later and laid on these times. Every number in a
// line is read from the story; none is typed here. The words follow the house rules: call, price,
// chance, play money; never the words the wording test bans; no exclamation mark.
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
import { PROMO, RECAP } from './timeline'

/** Who speaks: the product (Space Grotesk) or the machine (JetBrains Mono). */
export type Voice = 'product' | 'machine'

export interface Line {
  id: string
  text: string
  startMs: number
  endMs: number
  voice: Voice
}

export interface Script {
  composition: string
  durationMs: number
  lines: Line[]
}

export const END_LINE = 'Game time, kept. Play money on Solana devnet.'
export const HOOK = "What was your team's chance at the low?"

const pctOf = (bps: number) => `${Math.round(bps / 100)}%`

export function promoScript(s: Story = defaultStory): Script {
  const h = heroGame(s)
  const low = h.low
  const final = h.moments.final
  if (!low || !final || !h.winner || !h.loser || !h.result?.match) {
    throw new Error(`hero ${h.id} lacks a low, a final or a checked result`)
  }
  const calls = swaps(h.calls)
  return {
    composition: 'Promo',
    durationMs: PROMO.end[1],
    lines: [
      { id: 'hook', text: HOOK, startMs: 300, endMs: 2900, voice: 'product' },
      {
        id: 'game',
        text: `${h.away} at ${h.home}, ${dateWords(h.date)}, ET. ${h.winner} opened at ${h.moments.open?.pct ?? low.pct}.`,
        startMs: PROMO.fall[0] + 200,
        endMs: PROMO.fall[0] + 3500,
        voice: 'product',
      },
      {
        id: 'low',
        text: `${low.clock}. ${h.winner} ${margin(low)}. Chance to win: ${low.pct}.`,
        startMs: PROMO.fall[0] + 3800,
        endMs: PROMO.fall[1] - 100,
        voice: 'product',
      },
      {
        id: 'comeback',
        text: `Then the comeback. Final: ${h.winner} ${final.winnerScore}, ${h.loser} ${final.loserScore}.`,
        startMs: PROMO.comeback[0] + 200,
        endMs: PROMO.comeback[1] - 300,
        voice: 'product',
      },
      {
        id: 'disclosure',
        text: `Our reference agent, horagon:bot, sent ${calls.agent} of ${calls.total} swaps on this market.`,
        startMs: PROMO.disclosure[0] + 200,
        endMs: PROMO.disclosure[1] - 200,
        voice: 'product',
      },
      {
        id: 'check',
        text: 'Checked: the evidence hash matches the hash on chain.',
        startMs: PROMO.check[0] + 200,
        endMs: PROMO.check[1] - 300,
        voice: 'product',
      },
      {
        id: 'end',
        text: END_LINE,
        startMs: PROMO.end[0] + 200,
        endMs: PROMO.end[1] - 300,
        voice: 'product',
      },
    ],
  }
}

export function recapScript(date: string, s: Story = defaultStory): Script {
  const n = nightOf(date, s)
  if (!n.hero) throw new Error(`no finished game on ET ${date}`)
  const h = gameOf(n.hero, s)
  const low = h.low
  const final = h.moments.final
  if (!low || !final || !h.winner) throw new Error(`night hero ${h.id} lacks a low or a final`)
  const calls = swaps(n.calls)
  const count =
    n.unfinished > 0
      ? `${n.finals} of ${n.games.length} games final when we read it.`
      : `${n.games.length} games, ${n.upsets} ${n.upsets === 1 ? 'upset' : 'upsets'}.`
  return {
    composition: `NightRecap-${date}`,
    durationMs: RECAP.end[1],
    lines: [
      {
        id: 'title',
        text: `${dateWords(date)}, ET. ${count}`,
        startMs: 300,
        endMs: RECAP.title[1] - 200,
        voice: 'product',
      },
      {
        id: 'faces',
        text: "Each face stops at the winner's lowest chance.",
        startMs: RECAP.faces[0] + 300,
        endMs: RECAP.faces[0] + 4200,
        voice: 'product',
      },
      {
        id: 'upsets',
        text: `An upset is marked: the winner opened at ${pctOf(UPSET_MAX_BPS)} or less.`,
        startMs: RECAP.faces[0] + 4600,
        endMs: RECAP.faces[1] - 300,
        voice: 'product',
      },
      {
        id: 'hero',
        text: `The lowest: ${h.winner} at ${low.pct}, ${low.clock}, ${margin(low)}. Final: ${final.winnerScore}–${final.loserScore}.`,
        startMs: RECAP.hero[0] + 300,
        endMs: RECAP.hero[1] - 300,
        voice: 'product',
      },
      {
        id: 'record',
        text: `${n.checked} of ${n.finals} results checked on chain.`,
        startMs: RECAP.record[0] + 300,
        endMs: RECAP.record[1] - 300,
        voice: 'product',
      },
      {
        id: 'disclosure',
        text: `Our reference agent, horagon:bot, sent ${calls.agent} of ${calls.total} swaps. Fans sent ${calls.fans}.`,
        startMs: RECAP.disclosure[0] + 200,
        endMs: RECAP.disclosure[1] - 200,
        voice: 'product',
      },
      {
        id: 'end',
        text: END_LINE,
        startMs: RECAP.end[0] + 200,
        endMs: RECAP.end[1] - 300,
        voice: 'product',
      },
    ],
  }
}

/** The nights a recap is rendered for: every snapshotted night with a finished game. */
export const recapDates = (s: Story = defaultStory) =>
  s.nights.filter((n) => n.hero !== null).map((n) => n.date)
