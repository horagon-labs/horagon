import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sentences } from '../src/film/timeline'
import { filmWords } from '../src/film/voice'
import { codeOf } from '../src/films/technical/code'
import { techCut } from '../src/films/technical/cut'
import { TECH_FACTS } from '../src/films/technical/facts'
import { type PanelSpec, TECH_CORNER, TECH_MAX_SEC, TECHNICAL } from '../src/films/technical/script'
import { type SavedTx, seedReturns } from '../src/films/technical/seed-math'
import { SEED_RETURNS } from '../src/films/technical/seeds'
import { spoken } from '../src/spoken'
import { problems, timeProblems } from './wording'

const pkg = join(__dirname, '..')
const scenes = TECHNICAL.scenes
/** The numbers a text shows, outside its "quotes" and game-clock periods. */
const numbersIn = (text: string) =>
  (
    text
      .replace(/"[^"]*"/g, '')
      .replace(/\b(Q\d|OT)\b/g, '')
      .match(/\d[\d,.:]*\d|\d/g) ?? []
  ).map((n) => n.replace(/[.,:]$/, ''))

describe('the technical script', () => {
  it('passes the wording rules: spoken words, subtitles, captions and the corner tag', () => {
    const texts = [
      TECH_CORNER,
      ...scenes.flatMap((s) => [s.tts, s.subtitle, s.title]),
      ...scenes.flatMap((s) => s.captions.map((c) => c.text)),
    ]
    expect(texts.flatMap(problems)).toEqual([])
    expect(scenes.flatMap((s) => s.captions.map((c) => c.text)).flatMap(timeProblems)).toEqual([])
    expect(TECH_CORNER).toBe('Play-money on devnet. No real value. No prizes.')
  })

  it('sends each scene to the voice exactly as written, numbers spoken as words', () => {
    for (const s of scenes) expect(spoken(s.tts)).toBe(s.tts)
    for (const s of scenes) expect(s.tts, s.id).not.toMatch(/\d/)
  })

  it('stays inside the voice budget of 3,900 characters', () => {
    expect(scenes.reduce((a, s) => a + s.tts.length, 0)).toBeLessThanOrEqual(3900)
  })

  it('reads every caption number from a fact with a named source', () => {
    for (const s of scenes) {
      for (const c of s.captions) {
        expect(c.source.length, c.text).toBeGreaterThan(0)
        const values = c.facts.map((f) => f.value).join(' | ')
        for (const n of numbersIn(c.text)) expect(values, `${c.text}: ${n}`).toContain(n)
      }
    }
    for (const [k, f] of Object.entries(TECH_FACTS)) {
      expect(f.source.length, k).toBeGreaterThan(0)
      expect(f.value.length, k).toBeGreaterThan(0)
    }
  })

  it('has a subtitle sentence for every spoken sentence', () => {
    for (const s of scenes) expect(sentences(s.subtitle).length, s.id).toBe(sentences(s.tts).length)
  })

  it('quotes code that exists at its commit, its lit lines inside its ranges', () => {
    for (const s of scenes) {
      for (const x of s.shots) {
        const p = x.props as { draw: string; panels?: PanelSpec[] }
        if (p.draw !== 'code') continue
        for (const panel of p.panels ?? []) {
          const f = codeOf(panel.commit, panel.path)
          for (const [a, b] of panel.ranges) {
            expect(a, `${x.id} ${panel.path}`).toBeGreaterThan(0)
            expect(b, `${x.id} ${panel.path}`).toBeLessThanOrEqual(f.lines.length)
          }
          for (const n of panel.lit) {
            expect(
              panel.ranges.some(([a, b]) => n >= a && n <= b),
              `${x.id} ${panel.path}:${n}`,
            ).toBe(true)
          }
          const lit = panel.lit.map((n) => f.lines[n - 1] ?? '')
          expect(
            lit.some((l) => l.includes(panel.expect)),
            `${x.id} ${panel.path}: no lit line has "${panel.expect}"`,
          ).toBe(true)
        }
      }
    }
  })

  it('reads the numbers it states from their sources', () => {
    expect(TECH_FACTS.codeCommit.value).toBe('afc48a6')
    expect(TECH_FACTS.firstNightCapped.value).toBe('7')
    expect(TECH_FACTS.firstNightGames.value).toBe('11')
    expect(TECH_FACTS.clutchMargin.value).toBe('6')
    expect(TECH_FACTS.clutchAmount.value).toBe('1,000')
    expect(TECH_FACTS.bandPct.value).toBe('90')
    expect(TECH_FACTS.fleetCount.value).toBe('5')
    expect(TECH_FACTS.fleetSwaps.value).toBe('0')
    expect(TECH_FACTS.clutchFlag.value).toBe('off')
    expect(TECH_FACTS.tickSec.value).toBe('5')
    expect(TECH_FACTS.espnSec.value).toBe('15')
    expect(TECH_FACTS.fanLag.value).toBe('90')
    expect(Number(TECH_FACTS.testsPassed.value.replace(/,/g, ''))).toBeGreaterThan(4000)
    expect(TECH_FACTS.evidenceSha.value).toMatch(/^e6f6fff2.*0201$/)
  })

  it('recomputes the seeds table from the raw devnet reads', () => {
    const markets = ['2026-11-27', '2026-11-28', '2026-11-29'].flatMap((d) => {
      const dir = join(pkg, 'data', d, 'game')
      return readdirSync(dir)
        .sort()
        .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')).body)
    })
    const txOf = (sig: string) =>
      JSON.parse(
        readFileSync(join(pkg, 'data', 'films', 'chain', `${sig}.json`), 'utf8'),
      ) as SavedTx
    expect(seedReturns(markets, txOf)).toEqual(SEED_RETURNS)
    expect(SEED_RETURNS).toHaveLength(26)
  })

  it('never shows the local take as production: its clip carries the burned caption', () => {
    const take = scenes.flatMap((s) => s.shots).find((x) => x.id === 'T8-02B')
    const clip = (
      take?.props as { clip?: { burned?: string; url: string; lenSec: number } } | undefined
    )?.clip
    expect(clip?.burned).toMatch(
      /^Local build of [0-9a-f]{7}, mocked upstreams: no chain, no wallet\./,
    )
    expect(clip?.url).not.toMatch(/horagon\.xyz/)
    // It ends on "Recording your call" (7.9 s into the take): its mocked receipt is never shown.
    expect(clip?.lenSec).toBeLessThan(8)
  })

  it('plans at most 5:00, and cuts to at most 5:00 on the voice recorded now', () => {
    expect(scenes.reduce((a, s) => a + s.plannedSec, 0)).toBeLessThanOrEqual(TECH_MAX_SEC)
    expect(techCut().durationMs).toBeLessThanOrEqual(TECH_MAX_SEC * 1000)
    expect(filmWords(TECHNICAL).map((w) => w.id)).toContain('TB')
    // Every scene's recording says its text now: none falls back to silence.
    expect(techCut().silent).toEqual([])
  })
})
