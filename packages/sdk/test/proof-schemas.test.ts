// GET /proof and GET /agents on the wire (docs/fleet-and-proof.md 4.3, 4.4): the client asks the
// right path and parses the answer; a body whose swaps by sender do not sum, or a board with a
// method it does not know, is refused.
import { describe, expect, it } from 'vitest'
import { HoragonClient } from '../src/client'
import { AgentsBoardSchema, ProofSchema } from '../src/schemas'

const SIG = '5'.repeat(88)
const WALLET = '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z'

const PROOF = {
  asOf: 1_796_000_000,
  markets: { created: 60, final: 51 },
  nights: { count: 6, first: '2026-11-27', last: '2026-12-01' },
  txs: { total: 609, creates: 61, halts: 55, proposals: 52, finals: 51, recycles: 3, swaps: 387 },
  swaps: { referenceAgent: 360, fleet: 20, outsideAgents: 3, otherTeam: 2, bots: 1, fans: 1 },
  volumeUsdc: { total: '20000.5', agents: '19980', fans: '12.5' },
  fans: { wallets: 1 },
  agents: { trading: 3, fleet: 1, outside: 1 },
  tape: [
    {
      sig: SIG,
      ts: 1_795_999_000,
      gameId: 'nba-401910007',
      home: 'BOS',
      away: 'ATL',
      kind: 'swap',
      actor: { kind: 'fleet-agent', name: 'fleet-steady', wallet: WALLET },
      side: 'home',
      action: 'bought',
      usdc: '25',
      outcome: null,
    },
    {
      sig: SIG,
      ts: 1_795_998_000,
      gameId: 'nba-401910007',
      home: 'BOS',
      away: 'ATL',
      kind: 'finalize',
      actor: { kind: 'keeper', name: null, wallet: null },
      side: null,
      action: null,
      usdc: null,
      outcome: 'away',
    },
  ],
}

const BOARD = {
  asOf: 1_796_000_000,
  method: 'brier-before-after-v1',
  agents: [
    {
      wallet: WALLET,
      name: 'horagon:bot',
      kind: 'reference-agent',
      title: 'Win model',
      strategy: 'Trades toward our win model.',
      swaps: 360,
      games: 51,
      volumeUsdc: '19000',
      firstTs: 1_795_000_000,
      lastTs: 1_795_999_000,
      calibration: { scored: 2, brierBefore: 0.342, brierAfter: 0.337 },
    },
    {
      wallet: null,
      name: 'fleet-steady',
      kind: 'fleet-agent',
      title: 'Slow model',
      strategy: 'Follows our win model.',
      swaps: 0,
      games: 0,
      volumeUsdc: '0',
      firstTs: null,
      lastTs: null,
      calibration: { scored: 0, brierBefore: null, brierAfter: null },
    },
  ],
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

function client(body: unknown) {
  const urls: string[] = []
  const c = new HoragonClient({
    baseUrl: 'https://h.test/api/v1',
    retries: 0,
    fetch: (async (url: string) => {
      urls.push(url)
      return json(body)
    }) as typeof fetch,
  })
  return { c, urls }
}

describe('HoragonClient.proof and .agents', () => {
  it('asks /proof and parses it', async () => {
    const { c, urls } = client(PROOF)
    await expect(c.proof()).resolves.toEqual(PROOF)
    expect(urls).toEqual(['https://h.test/api/v1/proof'])
  })

  it('asks /agents and parses it', async () => {
    const { c, urls } = client(BOARD)
    await expect(c.agents()).resolves.toEqual(BOARD)
    expect(urls).toEqual(['https://h.test/api/v1/agents'])
  })

  it('refuses swaps by sender that do not sum to the swap count', async () => {
    const bad = { ...PROOF, swaps: { ...PROOF.swaps, fans: 2 } }
    expect(ProofSchema.safeParse(bad).success).toBe(false)
    await expect(client(bad).c.proof()).rejects.toMatchObject({ code: 'NETWORK' })
  })

  it('refuses more finals than markets, an unknown actor, and a tape over 12', () => {
    expect(ProofSchema.safeParse({ ...PROOF, markets: { created: 1, final: 2 } }).success).toBe(
      false,
    )
    const tape0 = PROOF.tape[0] as (typeof PROOF.tape)[number]
    const odd = { ...tape0, actor: { ...tape0.actor, kind: 'whale' } }
    expect(ProofSchema.safeParse({ ...PROOF, tape: [odd] }).success).toBe(false)
    expect(
      ProofSchema.safeParse({ ...PROOF, tape: Array.from({ length: 13 }, () => tape0) }).success,
    ).toBe(false)
  })

  it('refuses a board with another method or a score outside 0..1', () => {
    expect(AgentsBoardSchema.safeParse({ ...BOARD, method: 'profit' }).success).toBe(false)
    const a0 = BOARD.agents[0] as (typeof BOARD.agents)[number]
    const off = { ...a0, calibration: { scored: 1, brierBefore: 1.5, brierAfter: 0 } }
    expect(AgentsBoardSchema.safeParse({ ...BOARD, agents: [off] }).success).toBe(false)
  })
})
