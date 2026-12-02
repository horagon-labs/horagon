import { readFileSync } from 'node:fs'
import type { TradeRow } from '@horagon/db'
import { GAME_MOVES_MAX, GameActivitySchema, REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  BOT_RATE as COUNT_FANS_BOT_RATE,
  isRateBot as countFansIsRateBot,
} from '../../../scripts/count-fans.mjs'
import { BOT_RATE, counterpartyOf, gameActivity, isRateBot, TEAM_WALLETS } from '../src/activity'
import { FLEET_WALLETS, TEAM_WALLET_ROLES } from '../src/team-wallets'

const AGENT = REFERENCE_AGENT_WALLET
/** Another team-burner of docs/metrics-wallets.json. */
const TEAM = '9v2ZmruntFtM4HmUFNq3Nn3rpXhV3uh8FmyRWafVbcHN'
const T0 = 1_795_000_000

let seq = 0
/** One swap row; `secs` after T0, `usdc` in raw mUSDC (6 decimals). */
function row(
  wallet: string,
  over: { secs?: number; usdc?: bigint; botMemo?: boolean | null; direction?: string } = {},
): TradeRow {
  const usdc = over.usdc ?? 1_000_000n
  return {
    sig: `sig${seq++}`,
    ixIndex: 2,
    market: 'MarketOfTheGame',
    wallet,
    direction: over.direction ?? 'usdcToYes',
    usdcAmount: usdc,
    usdcDelta: -usdc,
    yesDelta: usdc,
    noDelta: 0n,
    fee: 0n,
    slot: 1n,
    blockTime: new Date((T0 + (over.secs ?? 0)) * 1000),
    botMemo: over.botMemo === undefined ? false : over.botMemo,
    agentName: null,
  }
}

/** `n` swaps of one wallet, `gap` seconds apart. */
const burst = (wallet: string, n: number, gap: number) =>
  Array.from({ length: n }, (_, i) => row(wallet, { secs: i * gap }))

const zero = { swaps: 0, wallets: 0, volumeUsdc: '0' }

describe('gameActivity (R2b)', () => {
  it.each([
    {
      name: 'no trades: zeros and nulls',
      rows: [],
      memo: [],
      agent: zero,
      fans: zero,
      others: zero,
      lastAgent: null,
      lastFan: null,
    },
    {
      name: 'the agent only',
      rows: [row(AGENT, { secs: 5 }), row(AGENT, { secs: 95, usdc: 2_500_000n })],
      memo: [AGENT],
      agent: { swaps: 2, wallets: 1, volumeUsdc: '3.5' },
      fans: zero,
      others: zero,
      lastAgent: T0 + 95,
      lastFan: null,
    },
    {
      name: 'fans only',
      rows: [row('FanA', { secs: 10 }), row('FanB', { secs: 40 }), row('FanA', { secs: 20 })],
      memo: [],
      agent: zero,
      fans: { swaps: 3, wallets: 2, volumeUsdc: '3' },
      others: zero,
      lastAgent: null,
      lastFan: T0 + 40,
    },
    {
      name: 'a mix: agent, fans, a team wallet, a memo bot and a rate bot',
      rows: [
        row(AGENT, { secs: 300 }),
        row('FanA', { secs: 200, usdc: 4_000_000n }),
        row('FanB', { secs: 100 }),
        row(TEAM, { secs: 400 }),
        row('MemoBot', { secs: 500, botMemo: true }),
        ...burst('RateBot', 20, 15),
      ],
      memo: [AGENT, 'MemoBot'],
      agent: { swaps: 1, wallets: 1, volumeUsdc: '1' },
      fans: { swaps: 2, wallets: 2, volumeUsdc: '5' },
      others: { swaps: 22, wallets: 3, volumeUsdc: '22' },
      lastAgent: T0 + 300,
      lastFan: T0 + 200,
    },
    {
      name: 'a null memo counts as false: the wallet is a fan',
      rows: [row('FanA', { botMemo: null }), row('FanA', { secs: 1, botMemo: null })],
      memo: [],
      agent: zero,
      fans: { swaps: 2, wallets: 1, volumeUsdc: '2' },
      others: zero,
      lastAgent: null,
      lastFan: T0 + 1,
    },
    {
      name: 'a memo swap on another market makes the wallet a bot here',
      rows: [row('Elsewhere', { botMemo: false })],
      memo: ['Elsewhere'],
      agent: zero,
      fans: zero,
      others: { swaps: 1, wallets: 1, volumeUsdc: '1' },
      lastAgent: null,
      lastFan: null,
    },
    {
      name: 'an agent row without the memo is still the agent, and a null one too',
      rows: [row(AGENT, { botMemo: false }), row(AGENT, { secs: 9, botMemo: null })],
      memo: [],
      agent: { swaps: 2, wallets: 1, volumeUsdc: '2' },
      fans: zero,
      others: zero,
      lastAgent: T0 + 9,
      lastFan: null,
    },
    {
      name: 'the agent is never a rate bot',
      rows: burst(AGENT, 25, 1),
      memo: [AGENT],
      agent: { swaps: 25, wallets: 1, volumeUsdc: '25' },
      fans: zero,
      others: zero,
      lastAgent: T0 + 24,
      lastFan: null,
    },
    {
      name: '19 quick swaps are still a fan',
      rows: burst('Quick', 19, 1),
      memo: [],
      agent: zero,
      fans: { swaps: 19, wallets: 1, volumeUsdc: '19' },
      others: zero,
      lastAgent: null,
      lastFan: T0 + 18,
    },
    {
      name: 'a YES<->NO swap counts as a swap and adds 0 volume',
      rows: [row('FanA', { usdc: 0n, direction: 'yesToNo' }), row('FanA', { usdc: 2_000_000n })],
      memo: [],
      agent: zero,
      fans: { swaps: 2, wallets: 1, volumeUsdc: '2' },
      others: zero,
      lastAgent: null,
      lastFan: T0,
    },
    {
      name: 'bigint sums are exact: 0.1 + 0.2 is 0.3',
      rows: [row('FanA', { usdc: 100_000n }), row('FanB', { usdc: 200_000n })],
      memo: [],
      agent: zero,
      fans: { swaps: 2, wallets: 2, volumeUsdc: '0.3' },
      others: zero,
      lastAgent: null,
      lastFan: T0,
    },
  ])('$name', (c) => {
    const a = gameActivity(c.rows, new Set(c.memo))
    expect(a).toEqual({
      // No cap context: the cap is not counted (agent-cap tests in night-facts.test.ts).
      agent: { ...c.agent, wallet: AGENT, cappedAt: null, capKind: null },
      fans: c.fans,
      others: c.others,
      lastAgentTradeTs: c.lastAgent,
      lastFanTradeTs: c.lastFan,
    })
    expect(GameActivitySchema.parse(a)).toEqual(a)
  })

  it('counts a wallet once, with all its swaps, in the first class it meets', () => {
    // A listed team wallet that also sent the memo and a burst is team: others, once.
    const rows = [...burst(TEAM, 20, 1), row(TEAM, { botMemo: true })]
    expect(gameActivity(rows, new Set([TEAM])).others).toEqual({
      swaps: 21,
      wallets: 1,
      volumeUsdc: '21',
    })
  })

  it('takes another agent wallet when given one', () => {
    const a = gameActivity([row('OtherAgent'), row(AGENT)], new Set(), 'OtherAgent')
    expect(a.agent).toEqual({
      swaps: 1,
      wallets: 1,
      volumeUsdc: '1',
      wallet: 'OtherAgent',
      cappedAt: null,
      capKind: null,
    })
    // The default agent is a listed team wallet when it is not the agent.
    expect(a.others.wallets).toBe(1)
  })
})

describe('gameActivity: outside agents (W3)', () => {
  const pk = (seed: number) => Keypair.fromSeed(new Uint8Array(32).fill(seed)).publicKey.toBase58()
  const OUT1 = pk(1)
  const OUT2 = pk(2)
  const BOT = pk(3)
  const FAN = pk(4)

  it('picks the named bots out of others, a part of them, newest first', () => {
    const rows = [
      row(AGENT, { secs: 1, botMemo: true }),
      row(OUT1, { secs: 2, botMemo: true, usdc: 25_000_000n }),
      row(OUT1, { secs: 30, botMemo: true, usdc: 5_000_000n }),
      row(OUT2, { secs: 40, botMemo: true, usdc: 2_500_000n }),
      row(BOT, { secs: 5, botMemo: true }),
      row(FAN, { secs: 6 }),
    ]
    const names = new Map([
      [OUT1, 'follow-model'],
      [OUT2, 'fade-extreme'],
    ])
    const a = gameActivity(rows, new Set([AGENT, OUT1, OUT2, BOT]), undefined, undefined, names)
    // The buckets and the total are what they were without names.
    const plain = gameActivity(rows, new Set([AGENT, OUT1, OUT2, BOT]))
    expect({ ...a, outsideAgents: undefined }).toEqual({ ...plain, outsideAgents: undefined })
    expect(a.agent.swaps + a.fans.swaps + a.others.swaps).toBe(rows.length)
    expect(a.outsideAgents).toEqual({
      swaps: 3,
      wallets: 2,
      volumeUsdc: '32.5',
      agents: [
        { name: 'fade-extreme', wallet: OUT2, swaps: 1, volumeUsdc: '2.5', lastTs: T0 + 40 },
        { name: 'follow-model', wallet: OUT1, swaps: 2, volumeUsdc: '30', lastTs: T0 + 30 },
      ],
    })
    const outside = a.outsideAgents as NonNullable<typeof a.outsideAgents>
    expect(outside.swaps).toBeLessThanOrEqual(a.others.swaps)
    expect(outside.wallets).toBeLessThanOrEqual(a.others.wallets)
    expect(GameActivitySchema.parse(a)).toEqual(a)
  })

  it('never counts the reference agent or a team wallet as an outside agent, whatever its memo', () => {
    const rows = [row(AGENT, { botMemo: true }), row(TEAM, { botMemo: true })]
    const names = new Map([
      [AGENT, 'not-the-agent'],
      [TEAM, 'not-team'],
    ])
    const a = gameActivity(rows, new Set([AGENT, TEAM]), undefined, undefined, names)
    expect(a.outsideAgents).toBeUndefined()
    expect(a.agent.swaps).toBe(1)
    expect(a.others).toEqual({ swaps: 1, wallets: 1, volumeUsdc: '1' })
  })

  it('leaves outsideAgents out when no outside agent traded, or without names', () => {
    const rows = [row(BOT, { botMemo: true }), row(FAN)]
    expect(gameActivity(rows, new Set([BOT]), undefined, undefined, new Map())).not.toHaveProperty(
      'outsideAgents',
    )
    expect(gameActivity(rows, new Set([BOT]))).not.toHaveProperty('outsideAgents')
  })

  it('keeps outsideAgents within others on any rows', () => {
    const wallets = [AGENT, TEAM, OUT1, OUT2, BOT, FAN]
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            w: fc.constantFrom(...wallets),
            secs: fc.integer({ min: 0, max: 600 }),
            memo: fc.boolean(),
          }),
          { maxLength: 60 },
        ),
        fc.subarray(wallets),
        (spec, named) => {
          const rows = spec.map((x) => row(x.w, { secs: x.secs, botMemo: x.memo }))
          const memo = new Set(spec.filter((x) => x.memo).map((x) => x.w))
          const names = new Map(named.map((w) => [w, `n-${w.length}`] as const))
          const a = gameActivity(rows, memo, undefined, undefined, names)
          expect(a.agent.swaps + a.fans.swaps + a.others.swaps).toBe(rows.length)
          const o = a.outsideAgents ?? { swaps: 0, wallets: 0, agents: [] }
          expect(o.swaps).toBeLessThanOrEqual(a.others.swaps)
          expect(o.wallets).toBeLessThanOrEqual(a.others.wallets)
          for (const x of o.agents) {
            expect(x.wallet).not.toBe(AGENT)
            expect(TEAM_WALLETS.has(x.wallet)).toBe(false)
          }
        },
      ),
    )
  })
})

describe('counterpartyOf: reference agent > team > outside agent > bot > fan', () => {
  const names = new Map([
    [AGENT, 'x1'],
    [TEAM, 'x2'],
    ['Named', 'follow-model'],
  ])
  const memo = new Set([AGENT, TEAM, 'Named', 'MemoBot'])

  it.each([
    ['the reference agent, even named', AGENT, [row(AGENT)], 'reference-agent', null],
    ['a team wallet, even named', TEAM, [row(TEAM)], 'team', null],
    ['a named bot', 'Named', [row('Named', { botMemo: true })], 'outside-agent', 'follow-model'],
    ['a memo bot', 'MemoBot', [row('MemoBot')], 'bot', null],
    ['a memo on this game', 'Here', [row('Here', { botMemo: true })], 'bot', null],
    ['a rate bot', 'Fast', burst('Fast', 20, 1), 'bot', null],
    ['a fan', 'Fan', [row('Fan')], 'fan', null],
  ] as const)('%s', (_label, wallet, swaps, kind, name) => {
    expect(counterpartyOf(wallet, [...swaps], memo, names)).toEqual({ kind, name })
  })
})

describe('gameActivity moves (M4): one per swap on the winner market, by who sent it', () => {
  const cap = { market: 'MarketOfTheGame', tipoff: T0, period: 4 }

  it('lists every winner-market swap oldest first, classed as the tallies are', () => {
    const rows = [
      row(AGENT, { secs: 30 }),
      row('FanWallet1111111111111111111111111111111111', { secs: 10 }),
      row(TEAM, { secs: 20 }),
      row(AGENT, { secs: 40 }),
      // Another market of the game: counted in the tallies, never a tick on the winner's dial.
      { ...row('FanWallet1111111111111111111111111111111111', { secs: 50 }), market: 'Other' },
    ]
    const a = gameActivity(rows, new Set(), undefined, cap)
    expect(a.moves).toEqual([
      { ts: T0 + 10, by: 'fan' },
      { ts: T0 + 20, by: 'other' },
      { ts: T0 + 30, by: 'agent' },
      { ts: T0 + 40, by: 'agent' },
    ])
    // With one winner market the ticks are the tallies, move for move.
    const winnerOnly = gameActivity(rows.slice(0, 4), new Set(), undefined, cap)
    const by = (k: string) => winnerOnly.moves?.filter((m) => m.by === k).length
    expect([by('agent'), by('fan'), by('other')]).toEqual([
      winnerOnly.agent.swaps,
      winnerOnly.fans.swaps,
      winnerOnly.others.swaps,
    ])
    expect(GameActivitySchema.parse(a)).toEqual(a)
  })

  it('classes a whole bot wallet as other, its first swap included', () => {
    const a = gameActivity(burst('BurstWallet', 20, 1), new Set(), undefined, cap)
    expect(new Set(a.moves?.map((m) => m.by))).toEqual(new Set(['other']))
    expect(a.moves).toHaveLength(20)
  })

  it('keeps the newest GAME_MOVES_MAX moves and counts the rest, the tallies whole', () => {
    const n = GAME_MOVES_MAX + 25
    // A fan's swap every 30 s (never 20 within 300 s, so a fan), and the agent's last.
    const fans = Array.from({ length: n - 1 }, (_, i) =>
      row(`Fan${String(i).padStart(40, '1')}`, { secs: i * 30 }),
    )
    const rows = [...fans, row(AGENT, { secs: n * 30 })]
    const a = gameActivity(rows, new Set(), undefined, cap)
    expect(a.moves).toHaveLength(GAME_MOVES_MAX)
    expect(a.movesOmitted).toBe(25)
    // Oldest first, from the 26th swap on; the newest (the agent's) last, so who moved it last holds.
    expect(a.moves?.[0]).toEqual({ ts: T0 + 25 * 30, by: 'fan' })
    expect(a.moves?.at(-1)).toEqual({ ts: T0 + n * 30, by: 'agent' })
    expect(a.fans.swaps + a.agent.swaps).toBe(n)
    expect(GameActivitySchema.parse(a)).toEqual(a)
  })

  it("names no omitted count at or under the cap, and reads an older API's longer list", () => {
    const rows = Array.from({ length: GAME_MOVES_MAX }, (_, i) => row(AGENT, { secs: i * 30 }))
    const a = gameActivity(rows, new Set(), undefined, cap)
    expect(a.moves).toHaveLength(GAME_MOVES_MAX)
    expect('movesOmitted' in a).toBe(false)
    // Backward compatible both ways: no length bound in the schema, the new key optional.
    const older = { ...a, moves: [...(a.moves ?? []), { ts: T0 + 99_999, by: 'fan' as const }] }
    expect(GameActivitySchema.parse(older).moves).toHaveLength(GAME_MOVES_MAX + 1)
  })

  it('lists none without a winner market to read', () => {
    expect(gameActivity([row(AGENT)], new Set()).moves).toBeUndefined()
    expect(gameActivity([], new Set(), undefined, cap).moves).toEqual([])
  })
})

describe('isRateBot: the same answer as scripts/count-fans.mjs', () => {
  const at = (...gaps: number[]) => gaps.map((g, i) => 1_000 + i * g)
  const spread = (n: number, span: number) =>
    Array.from({ length: n }, (_, i) => 1_000 + (i === n - 1 ? span : i))

  it.each([
    { name: '19 swaps in 10 s', times: spread(19, 10), want: false },
    { name: '20 swaps in 10 s', times: spread(20, 10), want: true },
    { name: '20 swaps over 299 s', times: spread(20, 299), want: true },
    { name: '20 swaps over 300 s', times: spread(20, 300), want: false },
    { name: '20 swaps, 16 s apart', times: at(...Array(20).fill(16)), want: false },
    { name: '20 swaps, 15 s apart', times: at(...Array(20).fill(15)), want: true },
    { name: 'unsorted', times: spread(20, 299).reverse(), want: true },
    { name: 'none', times: [], want: false },
  ])('$name', ({ times, want }) => {
    expect(isRateBot(times)).toBe(want)
    expect(countFansIsRateBot(times)).toBe(want)
  })

  it('agrees on any list of block times', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2_000 }), { maxLength: 60 }), (times) => {
        expect(isRateBot(times)).toBe(countFansIsRateBot(times))
      }),
      { numRuns: 500 },
    )
  })

  it('uses the same rate as count-fans', () => {
    expect(BOT_RATE).toEqual(COUNT_FANS_BOT_RATE)
  })
})

describe('TEAM_WALLETS: docs/metrics-wallets.json, imported at build time', () => {
  const file = JSON.parse(
    readFileSync(new URL('../../../docs/metrics-wallets.json', import.meta.url), 'utf8'),
  ) as { teamWallets: Array<{ pubkey: string; role: string }> }

  it('holds exactly the listed team wallets', () => {
    expect(new Set(TEAM_WALLETS)).toEqual(new Set(file.teamWallets.map((w) => w.pubkey)))
  })

  it('holds every role, and the fleet as exactly the pubkeys of docs/fleet-wallets.json', () => {
    expect(new Map(TEAM_WALLET_ROLES)).toEqual(
      new Map(file.teamWallets.map((w) => [w.pubkey, w.role])),
    )
    const fleet = JSON.parse(
      readFileSync(new URL('../../../docs/fleet-wallets.json', import.meta.url), 'utf8'),
    ) as { agents: Array<{ pubkey: string }> }
    expect([...FLEET_WALLETS]).toEqual(fleet.agents.map((a) => a.pubkey))
    expect(FLEET_WALLETS.size).toBeGreaterThan(0)
    for (const w of FLEET_WALLETS) expect(TEAM_WALLETS.has(w)).toBe(true)
  })

  it('lists the reference agent as team-burner', () => {
    expect(file.teamWallets.filter((w) => w.pubkey === REFERENCE_AGENT_WALLET)).toEqual([
      { pubkey: REFERENCE_AGENT_WALLET, role: 'team-burner', addedAt: expect.any(String) },
    ])
  })
})
