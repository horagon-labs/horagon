import { describe, expect, it } from 'vitest'
import {
  clockOrder,
  type HeroCandidate,
  isUpset,
  pickHero,
  UPSET_MAX_BPS,
} from '../src/story/rules'

const game = (
  id: string,
  prob: number,
  period: number,
  clockSecs: number | null,
  finished = true,
  ts = 0,
): HeroCandidate => ({ date: '2026-11-27', id, finished, low: { prob, period, clockSecs, ts } })

describe('the hero rule', () => {
  it("picks the finished game whose winner's low was lowest", () => {
    const hero = pickHero([
      game('a', 0.2, 2, 300),
      game('b', 0.059, 3, 367),
      game('c', 0.12, 4, 30),
    ])
    expect(hero?.id).toBe('b')
  })

  it('skips a game that is not finished, however low', () => {
    const hero = pickHero([game('live', 0.01, 3, 100, false), game('done', 0.3, 1, 600)])
    expect(hero?.id).toBe('done')
  })

  it('breaks a tie by the later game clock: a later period first', () => {
    expect(pickHero([game('q2', 0.1, 2, 10), game('q4', 0.1, 4, 600)])?.id).toBe('q4')
    expect(pickHero([game('q4', 0.1, 4, 600), game('q2', 0.1, 2, 10)])?.id).toBe('q4')
  })

  it('breaks a tie in one period by less time left on the clock', () => {
    expect(pickHero([game('early', 0.1, 4, 400), game('late', 0.1, 4, 35)])?.id).toBe('late')
    expect(pickHero([game('late', 0.1, 4, 35), game('early', 0.1, 4, 400)])?.id).toBe('late')
  })

  it('orders a moment with no clock (a Final read) last in its period', () => {
    expect(
      clockOrder(
        { prob: 0, period: 4, clockSecs: null, ts: 0 },
        { prob: 0, period: 4, clockSecs: 0, ts: 0 },
      ),
    ).toBeGreaterThan(0)
  })

  it('returns null when nothing is finished', () => {
    expect(pickHero([game('x', 0.1, 1, 1, false)])).toBeNull()
    expect(pickHero([])).toBeNull()
  })
})

describe('the upset rule', () => {
  it('is an upset when the winner opened at 33% or less', () => {
    expect(UPSET_MAX_BPS).toBe(3_300)
    // YES is the home side: a home win opened at its own price, an away win at the complement.
    expect(isUpset(3_300, true)).toBe(true)
    expect(isUpset(3_301, true)).toBe(false)
    expect(isUpset(6_700, false)).toBe(true)
    expect(isUpset(6_699, false)).toBe(false)
  })
})
