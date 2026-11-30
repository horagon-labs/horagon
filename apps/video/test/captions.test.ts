import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { captionAt, timingProblems } from '../src/captions'
import {
  AGENT_NAME,
  CHECK,
  cellLines,
  DISCLOSURE_HEAD,
  disclosureLines,
  END_CARD,
  finalLine,
  gameEyebrow,
  LEGEND,
  lowChip,
  nightDisclosure,
  RECAP_FACES_HEAD,
  readLine,
  recapTitle,
  recordLines,
  upsetRule,
  whoMoved,
} from '../src/copy'
import { END_LINE, HOOK, promoScript, recapDates, recapScript } from '../src/script'
import { story } from '../src/story'
import { PROMO, RECAP } from '../src/timeline'
import { allTracks } from '../src/tracks'
import { problems } from './wording'

const tracks = allTracks()

/** Every word a composition shows or speaks. */
function allText(): string[] {
  const out = [HOOK, END_LINE, AGENT_NAME, DISCLOSURE_HEAD, RECAP_FACES_HEAD, upsetRule()]
  out.push(...Object.values(END_CARD), ...Object.values(CHECK), LEGEND.model, LEGEND.opened('26%'))
  for (const t of Object.values(tracks)) out.push(...t.captions.map((c) => c.text))
  for (const n of story.nights) {
    out.push(...Object.values(recapTitle(n)), ...nightDisclosure(n))
    out.push(...Object.values(recordLines(n, story.record)), readLine(story.record.source))
    for (const g of n.games) {
      const c = cellLines(g)
      out.push(c.score, c.low, c.tag ?? '', gameEyebrow(g), finalLine(g), lowChip(g), whoMoved(g))
      out.push(...disclosureLines(g, story.nights))
      if (g.result) out.push(g.result.verdict, readLine(g.result.rpc))
    }
  }
  return out
}

describe('captions', () => {
  it('has one track per composition: the promo and every rendered night', () => {
    expect(Object.keys(tracks)).toEqual(['promo', ...recapDates().map((d) => `night-recap-${d}`)])
  })

  it('keeps every track in time order, inside its composition', () => {
    for (const [name, t] of Object.entries(tracks)) expect(timingProblems(t), name).toEqual([])
  })

  it('finds no caption between lines and the right one inside', () => {
    const t = tracks.promo
    if (!t) throw new Error('no promo track')
    expect(captionAt(t, 0)).toBeNull()
    expect(captionAt(t, 1000)?.text).toBe(HOOK)
  })

  it('reports a line out of order', () => {
    const bad = {
      composition: 'x',
      durationMs: 1000,
      captions: [
        { text: 'a', startMs: 0, endMs: 600, timestampMs: null, confidence: null },
        { text: 'b', startMs: 500, endMs: 1200, timestampMs: null, confidence: null },
      ],
    }
    expect(timingProblems(bad)).toEqual([
      '"b" starts before the line before it ends',
      '"b" runs past the end',
    ])
  })

  it('places each line inside its scene', () => {
    const promoScene: Record<string, readonly [number, number]> = {
      hook: PROMO.hook,
      game: PROMO.fall,
      low: PROMO.fall,
      comeback: PROMO.comeback,
      disclosure: PROMO.disclosure,
      check: PROMO.check,
      end: PROMO.end,
    }
    const recapScene: Record<string, readonly [number, number]> = {
      title: RECAP.title,
      faces: RECAP.faces,
      upsets: RECAP.faces,
      hero: RECAP.hero,
      record: RECAP.record,
      disclosure: RECAP.disclosure,
      end: RECAP.end,
    }
    const inside = (
      lines: { id: string; startMs: number; endMs: number }[],
      map: typeof promoScene,
    ) => {
      for (const l of lines) {
        const [a, b] = map[l.id] ?? [Number.NaN, Number.NaN]
        expect(l.startMs, l.id).toBeGreaterThanOrEqual(a)
        expect(l.endMs, l.id).toBeLessThanOrEqual(b)
      }
    }
    inside(promoScript().lines, promoScene)
    for (const d of recapDates()) inside(recapScript(d).lines, recapScene)
  })

  it('matches the committed captions/*.json', () => {
    for (const [name, t] of Object.entries(tracks)) {
      const file = join(__dirname, '..', 'captions', `${name}.json`)
      expect(JSON.parse(readFileSync(file, 'utf8')), name).toEqual(t)
    }
  })
})

describe('wording', () => {
  it('never uses a banned word or an exclamation mark, in any caption, line or frame', () => {
    expect(allText().flatMap(problems)).toEqual([])
  })

  it('catches the banned words', () => {
    const bad = ['Place a bet', 'the odds', 'wager', 'gambling', 'good luck', 'the crowd', 'Wow!']
    for (const w of bad) expect(problems(w), w).not.toEqual([])
    expect(problems('Your call moves the price')).toEqual([])
  })

  it('ends every composition on play money on Solana devnet, and discloses the agent', () => {
    for (const t of Object.values(tracks)) {
      expect(t.captions.at(-1)?.text).toContain('Play money on Solana devnet')
      expect(t.captions.some((c) => c.text.includes('horagon:bot'))).toBe(true)
    }
    expect(END_CARD.playMoney).toBe('Play money on Solana devnet')
    expect(DISCLOSURE_HEAD).toContain('Reference agent (horagon:bot)')
    for (const g of story.nights.flatMap((n) => n.games)) {
      expect(whoMoved(g)).toContain('Reference agent (horagon:bot)')
    }
  })
})
