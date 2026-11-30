import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import fadeExtreme from '../examples/fade-extreme'
import followModel from '../examples/follow-model'
import { CEILINGS, COOLDOWN_SECS, runConfig } from '../src/config'
import { BUNDLED_FIXTURES, loadRecordedGames, replay, replayGame } from '../src/replay'
import type { Strategy, StrategyInput } from '../src/strategy'

const KEEPER_FIXTURES = fileURLToPath(
  new URL('../../../apps/keeper/test/fixtures/agent-sim/2026-11-27/', import.meta.url),
)

describe('the bundled recorded games', () => {
  it('are three files copied verbatim from the keeper fixtures', () => {
    const files = readdirSync(BUNDLED_FIXTURES).sort()
    expect(files).toEqual(['nba-401909327.json', 'nba-401909328.json', 'nba-401909329.json'])
    for (const f of files) {
      expect(readFileSync(join(BUNDLED_FIXTURES, f))).toEqual(
        readFileSync(join(KEEPER_FIXTURES, f)),
      )
    }
  })

  it('read with the kit schema, and record no fan trade', () => {
    const games = loadRecordedGames()
    expect(games.map((g) => g.gameId)).toEqual(['nba-401909327', 'nba-401909328', 'nba-401909329'])
    for (const g of games) {
      expect(g.fanTrades).toEqual([])
      expect(g.activity.fanSwaps).toBe(0)
    }
  })
})

/** A strategy wrapped to keep every input it was asked about and what it answered. */
function watched(s: Strategy) {
  const seen: Array<{ input: StrategyInput; called: boolean }> = []
  return {
    seen,
    strategy: {
      name: s.name,
      async decide(input: StrategyInput) {
        const out = await s.decide(input)
        seen.push({ input, called: out !== null })
        return out
      },
    } satisfies Strategy,
  }
}

describe.each([
  ['follow-model', followModel],
  ['fade-extreme', fadeExtreme],
])('replay of %s', (_name, example) => {
  const config = runConfig()

  it('is deterministic: the same calls each time (snapshot of calls per game)', async () => {
    const games = loadRecordedGames()
    const run = async () =>
      Promise.all(games.map((g) => replayGame(g, example, config))).then((rs) =>
        rs.map((r) => ({
          gameId: r.gameId,
          totalUsdc: r.totalUsdc,
          calls: r.calls.map((c) => `${c.clock} ${c.side} ${c.usdc} @${c.price.toFixed(3)}`),
        })),
      )
    const first = await run()
    expect(await run()).toEqual(first)
    expect(first).toMatchSnapshot()
  })

  it('never asks the strategy in a guarded frame, and never passes the caps', async () => {
    const tight = runConfig({ perSwap: 20, perGame: 60, swapsPerGame: 3 })
    for (const g of loadRecordedGames()) {
      const w = watched(example)
      const r = await replayGame(g, w.strategy, tight)
      for (const { input } of w.seen) {
        expect(input.game.status).toBe('live')
        expect(input.now).toBeGreaterThanOrEqual(input.game.tipoff)
        expect(input.game.period >= 4 && input.game.clockSecs === 0).toBe(false)
        expect(input.timeLeft.marketSecs).toBeGreaterThan(120)
        expect(input.model.home).not.toBeNull()
        expect(input.model.ageSecs as number).toBeLessThanOrEqual(120)
        if (input.game.period >= 4) {
          expect(input.model.home as number).toBeGreaterThan(0.001)
          expect(input.model.home as number).toBeLessThan(0.999)
        }
        if (input.position.lastSwapAt !== null) {
          expect(input.now - input.position.lastSwapAt).toBeGreaterThanOrEqual(COOLDOWN_SECS)
        }
        expect(input.caps.swapsLeft).toBeGreaterThan(0)
      }
      expect(r.calls.length).toBeLessThanOrEqual(3)
      expect(r.totalUsdc).toBeLessThanOrEqual(60)
      for (const c of r.calls) expect(c.usdc).toBeLessThanOrEqual(20)
    }
  })

  it('stays within the ceilings with the widest config', async () => {
    const widest = runConfig({ ...CEILINGS })
    for (const g of loadRecordedGames()) {
      const r = await replayGame(g, example, widest)
      expect(r.calls.length).toBeLessThanOrEqual(CEILINGS.swapsPerGame)
      expect(r.totalUsdc).toBeLessThanOrEqual(CEILINGS.perGame)
    }
  })
})

describe('replay output', () => {
  it('prints each call and per-game totals, and no profit or loss', async () => {
    const lines: string[] = []
    await replay(loadRecordedGames(), followModel, runConfig(), (l) => lines.push(l))
    expect(lines.filter((l) => /^ {2}\d+ calls, [\d.]+ mUSDC$/.test(l))).toHaveLength(3)
    expect(
      lines.some((l) => /^ {2}Q\d \d\d:\d\d {2}(home|away) 25 mUSDC, \1 price 0\.\d{3}: /.test(l)),
    ).toBe(true)
    const text = lines.join('\n')
    expect(text).not.toMatch(/p&l|pnl|\bprofit\b(?! or loss)|\bloss\b(?<!profit or loss)/i)
    expect(lines.at(-1)).toContain('shows no profit or loss')
    expect(lines.at(-1)).toContain('horagon:bot')
  })
})
