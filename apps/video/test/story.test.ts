import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { candidate, deriveStory, replayVerify } from '../src/story/derive'
import { dataDir, loadSnapshot, type Snapshot } from '../src/story/load'
import { pickHero } from '../src/story/rules'
import type { Story } from '../src/story/types'

/** The disclosed reference agent's wallet (memo horagon:bot). */
const REFERENCE_AGENT = '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z'

let snap: Snapshot
let story: Story
beforeAll(async () => {
  snap = loadSnapshot()
  story = await deriveStory(snap)
})

const games = () => story.nights.flatMap((n) => n.games)

describe('the story from the snapshots', () => {
  it('is the committed story.json: renders read a fresh derivation', () => {
    const committed = JSON.parse(
      readFileSync(join(dataDir, '..', 'src', 'data', 'story.json'), 'utf8'),
    ) as Story
    expect(committed).toEqual(story)
  })

  it('keeps every source with its URL and fetch time', () => {
    for (const n of snap.nights) {
      expect(n.night.url).toMatch(/^https:\/\/www\.horagon\.xyz\/api\/v1\/nights\//)
      expect(Number.isNaN(Date.parse(n.night.fetchedAt))).toBe(false)
      for (const g of n.games) {
        expect(g.history.url).toContain(`/games/${g.game.body.id}/history`)
        expect(Number.isNaN(Date.parse(g.history.fetchedAt))).toBe(false)
      }
    }
  })

  it("agrees with the API's own /nights for every final game", () => {
    for (const n of snap.nights) {
      for (const ng of n.night.body.games) {
        const g = games().find((x) => x.id === ng.id)
        expect(g, ng.id).toBeDefined()
        if (!g) continue
        expect(g.winner).toBe(ng.winner)
        expect(g.winnerOpenedBps).toBe(ng.openedBps)
        expect(g.upset).toBe(ng.upset)
        expect(g.closed).toBe(ng.closed)
        // The price low by the same rule /nights serves (from tip-off), when the price moved.
        if (ng.low?.from === 'price' && g.moments.low) {
          expect(g.moments.low.prob).toBe(ng.low.prob)
          expect(g.moments.low.ts).toBe(ng.low.ts)
        }
      }
      const mine = story.nights.find((x) => x.date === n.date)
      expect(mine?.games.filter((g) => g.upset).length).toBe(n.night.body.upsets)
    }
  })

  it('computes the hero by the rule, never by hand', () => {
    const hero = pickHero(games().map(candidate))
    expect(story.hero).toEqual({ date: hero?.date, id: hero?.id })
    const low = hero?.low?.prob ?? 1
    for (const g of games().filter((x) => candidate(x).finished)) {
      expect(g.low?.prob ?? 1).toBeGreaterThanOrEqual(low)
    }
    // Each night's hero follows the same rule over that night.
    for (const n of story.nights) expect(n.hero).toBe(pickHero(n.games.map(candidate))?.id ?? null)
  })

  it("draws the hero's path from real points, through its low", () => {
    const g = games().find((x) => x.id === story.hero.id)
    const path = story.paths[story.hero.id] ?? []
    expect(path.length).toBeGreaterThan(20)
    expect(path.some((p) => p.ts === g?.low?.ts && p.prob === g?.low?.prob)).toBe(true)
    expect(path.at(-1)?.ts).toBe(g?.moments.final?.ts)
    for (let k = 1; k < path.length; k++) {
      const [a, b] = [path[k - 1], path[k]]
      expect(b?.ts ?? 0).toBeGreaterThanOrEqual(a?.ts ?? 0)
    }
  })

  it('checks every proposed result: the evidence sha256 equals the hash on chain', async () => {
    let checked = 0
    for (const n of snap.nights) {
      for (const g of n.games) {
        if (!g.chain || !g.evidence) continue
        const replay = await replayVerify(g.chain)
        expect(replay.verdict).toEqual(g.chain.result.verdict)
        const s = games().find((x) => x.id === g.game.body.id)
        expect(s?.result?.match).toBe(true)
        expect(s?.result?.computedHash).toBe(s?.result?.onChainHash)
        expect(s?.result?.computedHash).toBe(g.evidence.sha256)
        expect(s?.result?.proposeSig).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
        expect(s?.result?.finalizeSig).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
        checked++
      }
    }
    expect(checked).toBe(story.nights.reduce((a, n) => a + n.checked, 0))
  })

  it('ties the proposal and finalize signatures to this GameMarket, read from the chain', () => {
    for (const n of snap.nights) {
      for (const g of n.games) {
        if (!g.chain || !g.evidence) continue
        const res = g.game.body.resolutions.find((r) => r.kind === 'winner')
        const tx = g.chain.transactions?.value ?? []
        for (const sig of [res?.proposeSig, res?.finalizeSig]) {
          const t = tx.find((x) => x.sig === sig)
          expect(t, `${g.game.body.id} ${sig}`).toBeDefined()
          expect(t?.err ?? null).toBeNull()
          expect(t?.accountKeys).toContain(g.chain.input.gameMarket)
        }
        const s = games().find((x) => x.id === g.game.body.id)
        expect(s?.result?.sigOnMarket).toEqual([true, true])
      }
    }
  })

  it('names the disclosed reference agent as the one wallet that moved the prices', () => {
    expect(story.agentWallet).toBe(REFERENCE_AGENT)
  })

  it('marks every upset by the public rule', () => {
    for (const g of games()) {
      if (g.winnerOpenedBps === null) expect(g.upset).toBeNull()
      else expect(g.upset).toBe(g.winnerOpenedBps <= 3_300)
    }
  })
})
