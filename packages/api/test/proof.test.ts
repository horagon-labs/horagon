// GET /proof and GET /agents (docs/fleet-and-proof.md sections 4.2 to 4.5): every wallet classed
// once in the count's order, swaps by sender summing to the swap count, Practice never counted,
// and the calibration measure exactly as the spec's worked example. The wallets file lists no
// fleet agent yet, so the team list is replaced here with one that holds two.
import {
  insertPricePoint,
  insertTrades,
  type TradeRow,
  upsertMarket,
  upsertScheduledGames,
  type WalletSwaps,
} from '@horagon/db'
import { AgentsBoardSchema, FLEET_AGENTS, ProofSchema, REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const W = vi.hoisted(() => ({
  BURNER: '9v2ZmruntFtM4HmUFNq3Nn3rpXhV3uh8FmyRWafVbcHN',
  FLEET_A: 'BpVRxrimzWvLcYr5tPDReybKKLJdgiJXXRRCZhn3f3dc',
  FLEET_B: 'BqwvXe6H4ZgCgg6D2dSDVFkCrN79X8C6ZC6RDXB5soo',
  REF: '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z',
}))

vi.mock('../src/team-wallets', () => ({
  TEAM_WALLETS: new Set([W.REF, W.BURNER, W.FLEET_A, W.FLEET_B]),
  TEAM_AGENT_WALLETS: new Set([W.FLEET_A, W.FLEET_B]),
  TEAM_WALLET_ROLES: new Map([
    [W.REF, 'team-burner'],
    [W.BURNER, 'team-burner'],
    [W.FLEET_A, 'team-agent'],
    [W.FLEET_B, 'team-agent'],
  ]),
}))

const { createApp } = await import('../src/app')
const { buildProof, classifyWallet, fleetTally, rateCandidates, tapeEvent } = await import(
  '../src/proof'
)
const { buildAgentsBoard, calibrationOf } = await import('../src/agents-board')
const { nightGame } = await import('../src/nights')
const { makeEnv } = await import('./helpers')
type TestEnv = Awaited<ReturnType<typeof makeEnv>>

const FAN = Keypair.generate().publicKey.toBase58()
const FAN2 = Keypair.generate().publicKey.toBase58()
const OUTSIDE = Keypair.generate().publicKey.toBase58()
const MEMO_BOT = Keypair.generate().publicKey.toBase58()
const RATE_BOT = Keypair.generate().publicKey.toBase58()

const ws = (wallet: string, o: Partial<WalletSwaps> = {}): WalletSwaps => ({
  wallet,
  swaps: 1,
  volume: 1_000_000n,
  botMemo: false,
  agentName: null,
  first: 1000,
  last: 1000,
  games: 1,
  ...o,
})

describe('classifyWallet (section 4.2 order)', () => {
  it('picks the reference agent by its wallet, whatever its memo', () => {
    expect(classifyWallet(ws(REFERENCE_AGENT_WALLET, { botMemo: true }))).toBe('reference-agent')
    expect(classifyWallet(ws(REFERENCE_AGENT_WALLET))).toBe('reference-agent')
  })

  it('classes a fleet wallet as fleet, never bot, outside agent or fan', () => {
    expect(classifyWallet(ws(W.FLEET_A, { botMemo: true, agentName: 'fleet-fade' }))).toBe(
      'fleet-agent',
    )
    expect(classifyWallet(ws(W.FLEET_A))).toBe('fleet-agent')
    const burst = Array.from({ length: 30 }, (_, i) => i * 5)
    expect(classifyWallet(ws(W.FLEET_B), burst)).toBe('fleet-agent')
  })

  it('never classes another team wallet as a fan or an outside agent', () => {
    expect(classifyWallet(ws(W.BURNER))).toBe('team')
    expect(classifyWallet(ws(W.BURNER, { botMemo: true, agentName: 'x' }))).toBe('team')
  })

  it('tells outside agents, memo bots, rate bots and fans apart', () => {
    expect(classifyWallet(ws(OUTSIDE, { botMemo: true, agentName: 'my-agent' }))).toBe(
      'outside-agent',
    )
    expect(classifyWallet(ws(MEMO_BOT, { botMemo: true }))).toBe('bot')
    const burst = Array.from({ length: 20 }, (_, i) => i * 10)
    expect(classifyWallet(ws(RATE_BOT), burst)).toBe('bot')
    expect(classifyWallet(ws(FAN), [0, 400, 800])).toBe('fan')
    expect(classifyWallet(ws(FAN))).toBe('fan')
  })

  it('asks block times only of wallets that are neither team nor memo bots', () => {
    expect(
      rateCandidates([
        ws(REFERENCE_AGENT_WALLET),
        ws(W.FLEET_A),
        ws(W.BURNER),
        ws(MEMO_BOT, { botMemo: true }),
        ws(FAN),
      ]),
    ).toEqual([FAN])
  })
})

const NOW = 1_796_000_000
const DAY = 86_400

describe('buildProof (pure)', () => {
  const rows = [
    ws(REFERENCE_AGENT_WALLET, { swaps: 300, volume: 9_000_000_000n, last: NOW - 3600 }),
    ws(W.FLEET_A, { swaps: 20, volume: 600_000_000n, agentName: 'fleet-steady', last: NOW - 60 }),
    ws(W.FLEET_B, { swaps: 4, volume: 80_000_000n, agentName: 'fleet-fade', last: NOW - 8 * DAY }),
    ws(W.BURNER, { swaps: 2, volume: 10_000_000n }),
    ws(OUTSIDE, { swaps: 3, volume: 75_000_000n, botMemo: true, agentName: 'my-agent', last: NOW }),
    ws(MEMO_BOT, { swaps: 5, volume: 5_000_000n, botMemo: true }),
    ws(FAN, { swaps: 1, volume: 12_500_000n }),
  ]
  const classOf = new Map(rows.map((r) => [r.wallet, classifyWallet(r)]))
  const counts = {
    created: 60,
    final: 51,
    creates: 61,
    halts: 55,
    proposals: 52,
    finals: 51,
    recycles: 3,
    nights: 6,
    firstNight: '2026-11-27',
    lastFinalNight: '2026-12-01',
  }

  it('splits swaps by sender, summing to the swap count, and counts every transaction', () => {
    const p = buildProof(counts, { rows, classOf }, [], NOW)
    expect(p.swaps).toEqual({
      referenceAgent: 300,
      fleet: 24,
      outsideAgents: 3,
      otherTeam: 2,
      bots: 5,
      fans: 1,
    })
    expect(p.txs).toEqual({
      total: 61 + 55 + 52 + 51 + 3 + 335,
      creates: 61,
      halts: 55,
      proposals: 52,
      finals: 51,
      recycles: 3,
      swaps: 335,
    })
    expect(p.volumeUsdc).toEqual({ total: '9782.5', agents: '9755', fans: '12.5' })
    expect(p.fans).toEqual({ wallets: 1 })
    // FLEET_B's last swap is 8 days old: not trading.
    expect(p.agents).toEqual({ trading: 3, fleet: 1, outside: 1 })
    expect(p.markets).toEqual({ created: 60, final: 51 })
    expect(p.nights).toEqual({ count: 6, first: '2026-11-27', last: '2026-12-01' })
    expect(ProofSchema.safeParse({ ...p, tape: [] }).success).toBe(true)
  })

  it('names each actor on the tape by class, and the keeper for results', () => {
    const names = new Map(rows.map((r) => [r.wallet, r.agentName]))
    const base = { ts: NOW, gameId: 'nba-1', home: 'BOS', away: 'ATL' }
    const maybe = (wallet: string, direction: string, agentName: string | null = null) =>
      tapeEvent(
        { ...base, kind: 'swap', sig: 'S', wallet, direction, usdc: 25_000_000n, agentName },
        classOf,
        names,
      )
    const swap = (wallet: string, direction: string, agentName: string | null = null) => {
      const e = maybe(wallet, direction, agentName)
      if (e === null) throw new Error(`${wallet} is off the tape`)
      return e
    }
    expect(swap(REFERENCE_AGENT_WALLET, 'usdcToYes')).toMatchObject({
      actor: { kind: 'reference-agent', name: 'horagon:bot', wallet: REFERENCE_AGENT_WALLET },
      side: 'home',
      action: 'bought',
      usdc: '25',
      outcome: null,
    })
    expect(swap(W.FLEET_A, 'usdcToNo', 'fleet-steady').actor).toEqual({
      kind: 'fleet-agent',
      name: 'fleet-steady',
      wallet: W.FLEET_A,
    })
    // No memo name on this swap: the wallet's newest name.
    expect(swap(W.FLEET_B, 'noToUsdc').actor.name).toBe('fleet-fade')
    expect(swap(W.FLEET_B, 'noToUsdc')).toMatchObject({ side: 'away', action: 'sold' })
    expect(swap(OUTSIDE, 'yesToNo').actor).toMatchObject({
      kind: 'outside-agent',
      name: 'my-agent',
    })
    expect(swap(MEMO_BOT, 'yesToUsdc').actor).toMatchObject({ kind: 'bot', name: null })
    expect(swap(W.BURNER, 'usdcToYes').actor).toMatchObject({ kind: 'team', name: null })
    expect(swap(FAN, 'usdcToYes').actor).toMatchObject({ kind: 'fan', name: null })
    // A wallet whose first swap landed after the classing read: classed by the team lists and its
    // memo name, never shown as a fan.
    const NEW = Keypair.generate().publicKey.toBase58()
    expect(classOf.has(NEW)).toBe(false)
    const unclassed = new Map([...classOf].filter(([w]) => w !== W.FLEET_A))
    expect(
      tapeEvent(
        {
          ...base,
          kind: 'swap',
          sig: 'S',
          wallet: W.FLEET_A,
          direction: 'usdcToYes',
          usdc: 1n,
          agentName: null,
        },
        unclassed,
        new Map(),
      )?.actor,
    ).toEqual({ kind: 'fleet-agent', name: null, wallet: W.FLEET_A })
    expect(swap(NEW, 'usdcToYes', 'new-agent').actor).toMatchObject({
      kind: 'outside-agent',
      name: 'new-agent',
    })
    expect(maybe(NEW, 'usdcToYes')).toBeNull()
    expect(
      buildProof(
        counts,
        { rows, classOf },
        [
          {
            ...base,
            kind: 'swap',
            sig: 'S',
            wallet: NEW,
            direction: 'usdcToYes',
            usdc: 1n,
            agentName: null,
          },
        ],
        NOW,
      ).tape,
    ).toEqual([])
    expect(
      tapeEvent({ ...base, kind: 'finalize', sig: 'F', outcome: 'no' }, classOf, names),
    ).toEqual({
      ...base,
      sig: 'F',
      kind: 'finalize',
      actor: { kind: 'keeper', name: null, wallet: null },
      side: null,
      action: null,
      usdc: null,
      outcome: 'away',
    })
  })
})

describe('calibrationOf (section 4.5)', () => {
  const r = (before: number | null, after: number | null, overlapped = false, y: 0 | 1 = 1) => ({
    wallet: 'W',
    sig: 's',
    market: 'm',
    ts: 0,
    y,
    before,
    after,
    overlapped,
  })

  it('scores the worked example exactly: 0.342 then 0.337 over 2 swaps', () => {
    expect(calibrationOf([r(0.4, 0.43), r(0.43, 0.41)])).toEqual({
      scored: 2,
      brierBefore: 0.342,
      brierAfter: 0.337,
    })
  })

  it('skips overlapped swaps and swaps with a side missing', () => {
    expect(calibrationOf([r(0.4, 0.43, true), r(null, 0.5), r(0.5, null)])).toEqual({
      scored: 0,
      brierBefore: null,
      brierAfter: null,
    })
    expect(calibrationOf([r(0.5, 0.5, false, 0)])).toEqual({
      scored: 1,
      brierBefore: 0.25,
      brierAfter: 0.25,
    })
  })
})

describe('buildAgentsBoard (pure)', () => {
  it('keeps a fixed order: the reference agent, the fleet roster, then outside agents by first swap', () => {
    const rows = [
      ws(OUTSIDE, { botMemo: true, agentName: 'zeta', first: 500 }),
      ws(FAN2, { botMemo: true, agentName: 'alpha', first: 900 }),
      ws(W.FLEET_A, { agentName: 'fleet-closer', swaps: 9 }),
      ws(FAN),
    ]
    const classOf = new Map(rows.map((x) => [x.wallet, classifyWallet(x)]))
    const board = buildAgentsBoard({ rows, classOf }, [], NOW)
    expect(board.agents.map((a) => a.name)).toEqual([
      'horagon:bot',
      ...FLEET_AGENTS.map((a) => a.name),
      'zeta',
      'alpha',
    ])
    // The reference agent with no swap yet: zeros, its wallet.
    expect(board.agents[0]).toMatchObject({
      wallet: REFERENCE_AGENT_WALLET,
      kind: 'reference-agent',
      swaps: 0,
      firstTs: null,
      strategy:
        'Trades toward our win model, the average of its last 8 readings before the 4th quarter.',
    })
    const closer = board.agents.find((a) => a.name === 'fleet-closer')
    expect(closer).toMatchObject({ wallet: W.FLEET_A, kind: 'fleet-agent', swaps: 9 })
    const steady = board.agents.find((a) => a.name === 'fleet-steady')
    expect(steady).toMatchObject({ wallet: null, swaps: 0, volumeUsdc: '0', lastTs: null })
    expect(board.agents.at(-1)).toMatchObject({
      kind: 'outside-agent',
      title: null,
      strategy: null,
    })
    expect(board.agents.some((a) => a.wallet === FAN)).toBe(false)
    expect(AgentsBoardSchema.safeParse(board).success).toBe(true)
  })

  it('lists a fleet wallet whose memo is off the roster after it, never as outside', () => {
    const rows = [ws(W.FLEET_B, { agentName: 'fleet-new', first: 10 })]
    const classOf = new Map(rows.map((x) => [x.wallet, classifyWallet(x)]))
    const board = buildAgentsBoard({ rows, classOf }, [], NOW)
    expect(board.agents.at(-1)).toMatchObject({
      name: 'fleet-new',
      kind: 'fleet-agent',
      wallet: W.FLEET_B,
      title: null,
    })
    expect(board.agents).toHaveLength(1 + FLEET_AGENTS.length + 1)
  })
})

describe('fleetTally', () => {
  const t = (wallet: string, usdc: bigint): TradeRow =>
    ({ wallet, usdcAmount: usdc }) as unknown as TradeRow
  it('counts only fleet wallets, or null', () => {
    expect(fleetTally([t(W.FLEET_A, 2_000_000n), t(FAN, 1n), t(W.FLEET_B, 500_000n)])).toEqual({
      swaps: 2,
      wallets: 2,
      volumeUsdc: '2.5',
    })
    expect(fleetTally([t(FAN, 1n), t(W.BURNER, 1n)])).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// The routes, over PGlite.

let env: TestEnv
let app: ReturnType<typeof createApp>
let now: number

beforeEach(async () => {
  env = await makeEnv()
  app = createApp(env.deps)
  now = env.deps.now()
})
afterEach(async () => {
  await env.h.close()
})

const get = (path: string) => app.request(`/api/v1${path}`)
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
let seq = 0
/** A distinct base58 signature, newer ones sorting after older ones. */
const sig = () => {
  let n = ++seq
  let s = ''
  while (n > 0) {
    s = B58[n % 58] + s
    n = Math.floor(n / 58)
  }
  return s.padStart(88, '5')
}
const at = (secsAgo: number) => new Date((now - secsAgo) * 1000)

async function game(id: string, league: string, gameDate: string) {
  await upsertScheduledGames(env.h.db, [
    {
      id,
      league,
      externalId: id.replace(/^\D+-/, ''),
      gameDate,
      home: 'BOS',
      away: 'ATL',
      scheduledTipoff: new Date(`${gameDate}T23:30:00Z`),
      status: 'final',
      p0: 0.6,
    },
  ])
}

async function market(pubkey: string, gameId: string, o: Record<string, unknown> = {}) {
  await upsertMarket(env.h.db, {
    pubkey,
    gameId,
    kind: 0,
    marketId: `${seq++}${pubkey.slice(0, 6)}`,
    gameMarketPda: `gm-${pubkey}`,
    yesMint: `yes-${pubkey}`,
    noMint: `no-${pubkey}`,
    initialPriceBps: 6000,
    endTs: at(0),
    seedAmount: 1_000_000_000n,
    status: 'finalized',
    createSig: sig(),
    haltSig: sig(),
    proposeSig: sig(),
    proposedAt: at(5000),
    finalizeSig: sig(),
    finalizedAt: at(4000),
    outcome: 'yes',
    ...o,
  })
}

const trade = (
  market: string,
  wallet: string,
  secsAgo: number,
  o: { botMemo?: boolean; agentName?: string | null; usdc?: bigint; direction?: string } = {},
) => ({
  sig: sig(),
  ixIndex: 2,
  market,
  wallet,
  direction: o.direction ?? 'usdcToYes',
  usdcAmount: o.usdc ?? 20_000_000n,
  usdcDelta: -(o.usdc ?? 20_000_000n),
  yesDelta: 1n,
  noDelta: 0n,
  fee: 0n,
  slot: BigInt(1_000_000 - secsAgo),
  blockTime: at(secsAgo),
  botMemo: o.botMemo ?? false,
  agentName: o.agentName ?? null,
})

const M1 = Keypair.generate().publicKey.toBase58()
const M2 = Keypair.generate().publicKey.toBase58()
const P1 = Keypair.generate().publicKey.toBase58()

async function seedNight() {
  await game('nba-9001', 'NBA', '2026-11-27')
  await game('nba-9002', 'NBA', '2026-11-28')
  await game('pr-9003', 'PRACTICE', '2026-11-28')
  await market(M1, 'nba-9001')
  await market(M2, 'nba-9002', {
    status: 'open',
    finalizeSig: null,
    finalizedAt: null,
    outcome: null,
    proposeSig: null,
    proposedAt: null,
  })
  await market(P1, 'pr-9003')
  await insertTrades(env.h.db, [
    trade(M1, REFERENCE_AGENT_WALLET, 9000, { botMemo: true }),
    trade(M1, REFERENCE_AGENT_WALLET, 8000, { botMemo: true }),
    trade(M1, W.FLEET_A, 7000, { botMemo: true, agentName: 'fleet-steady' }),
    trade(M1, W.FLEET_A, 6800, { botMemo: true, agentName: 'fleet-steady', direction: 'usdcToNo' }),
    trade(M2, OUTSIDE, 6000, { botMemo: true, agentName: 'my-agent' }),
    trade(M1, FAN, 7500, { usdc: 12_500_000n }),
    trade(M2, W.BURNER, 4500),
    // Practice: a fan there counts nowhere.
    trade(P1, FAN2, 100),
  ])
}

describe('GET /proof', () => {
  it('answers counts that sum, never counting Practice or a fleet swap as a fan', async () => {
    await seedNight()
    const res = await get('/proof')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('s-maxage=60, stale-while-revalidate=60')
    const p = ProofSchema.parse(await res.json())
    expect(p.markets).toEqual({ created: 2, final: 1 })
    expect(p.nights).toEqual({ count: 2, first: '2026-11-27', last: '2026-11-27' })
    expect(p.swaps).toEqual({
      referenceAgent: 2,
      fleet: 2,
      outsideAgents: 1,
      otherTeam: 1,
      bots: 0,
      fans: 1,
    })
    expect(p.txs.swaps).toBe(7)
    // Creates 2, halts 2, one proposal and one final on NBA markets, no recycle.
    expect(p.txs.total).toBe(2 + 2 + 1 + 1 + 0 + 7)
    expect(p.fans).toEqual({ wallets: 1 })
    expect(p.volumeUsdc).toEqual({ total: '132.5', agents: '100', fans: '12.5' })
    expect(p.agents).toEqual({ trading: 3, fleet: 1, outside: 1 })
    expect(p.tape.map((e) => `${e.kind}:${e.actor.kind}:${e.actor.name}`)).toEqual([
      'finalize:keeper:null',
      'swap:team:null',
      'propose:keeper:null',
      'swap:outside-agent:my-agent',
      'swap:fleet-agent:fleet-steady',
      'swap:fleet-agent:fleet-steady',
      'swap:fan:null',
      'swap:reference-agent:horagon:bot',
      'swap:reference-agent:horagon:bot',
    ])
    expect(p.tape[4]).toMatchObject({ side: 'away', action: 'bought', usdc: '20' })
    expect(p.tape[0]).toMatchObject({ outcome: 'home', gameId: 'nba-9001' })
  })

  it('answers zeros on an empty record', async () => {
    const p = ProofSchema.parse(await (await get('/proof')).json())
    expect(p.txs.total).toBe(0)
    expect(p.tape).toEqual([])
    expect(p.nights).toEqual({ count: 0, first: null, last: null })
  })
})

describe('GET /agents', () => {
  it('lists every agent in its fixed order, with the worked calibration example', async () => {
    await seedNight()
    // The worked example (4.5) on the final market M1, home won: a fleet agent's two swaps,
    // 0.40 -> 0.43 and 0.43 -> 0.41, each with no other trade between its price points.
    await game('nba-9004', 'NBA', '2026-11-29')
    const M4 = Keypair.generate().publicKey.toBase58()
    await market(M4, 'nba-9004')
    await insertTrades(env.h.db, [
      trade(M4, W.FLEET_B, 3000, { botMemo: true, agentName: 'fleet-anchor' }),
      trade(M4, W.FLEET_B, 2000, {
        botMemo: true,
        agentName: 'fleet-anchor',
        direction: 'usdcToNo',
      }),
    ])
    for (const [ago, price] of [
      [3005, 0.4],
      [2995, 0.43],
      [2005, 0.43],
      [1995, 0.41],
    ] as const) {
      await insertPricePoint(env.h.db, { market: M4, ts: at(ago), price })
    }
    const res = await get('/agents')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('s-maxage=300, stale-while-revalidate=300')
    const board = AgentsBoardSchema.parse(await res.json())
    expect(board.method).toBe('brier-before-after-v1')
    expect(board.agents.map((a) => a.name)).toEqual([
      'horagon:bot',
      ...FLEET_AGENTS.map((a) => a.name),
      'my-agent',
    ])
    const anchor = board.agents.find((a) => a.name === 'fleet-anchor')
    expect(anchor).toMatchObject({
      wallet: W.FLEET_B,
      kind: 'fleet-agent',
      title: 'Pregame anchor',
      swaps: 2,
      games: 1,
      volumeUsdc: '40',
      calibration: { scored: 2, brierBefore: 0.342, brierAfter: 0.337 },
    })
    expect(board.agents[0]).toMatchObject({
      wallet: REFERENCE_AGENT_WALLET,
      swaps: 2,
      calibration: { scored: 0, brierBefore: null, brierAfter: null },
    })
    // No fan, no other team wallet on the board.
    const wallets = board.agents.map((a) => a.wallet)
    expect(wallets).not.toContain(FAN)
    expect(wallets).not.toContain(W.BURNER)
  })
})

describe('a game with fleet swaps names them, a part of others', () => {
  it('nightGame counts them as calls.fleet within others', () => {
    const tip = new Date('2026-11-28T00:00:00Z')
    const mk = {
      pubkey: 'Mkt1',
      gameId: 'nba-1',
      kind: 0,
      marketId: '01',
      gameMarketPda: 'gm',
      yesMint: 'y',
      noMint: 'n',
      initialPriceBps: 6000,
      endTs: tip,
      seedAmount: 1n,
      status: 'finalized',
      outcome: 'yes',
      evidenceHash: null,
      challengeCount: 0,
      externalLp: false,
      createSig: null,
      haltSig: null,
      proposeSig: null,
      finalizeSig: null,
      recycleSig: null,
      proposedAt: null,
      finalizedAt: null,
      recycledAt: null,
      indexCursor: null,
      updatedAt: tip,
    }
    const g = {
      id: 'nba-1',
      league: 'NBA',
      externalId: '1',
      gameDate: '2026-11-27',
      home: 'NYK',
      away: 'MIA',
      scheduledTipoff: tip,
      status: 'final',
      homeScore: 100,
      awayScore: 90,
      period: 4,
      clockSecs: null,
      periods: [],
      featured: false,
      p0: 0.6,
      modelProb: 1,
      feedUpdatedAt: null,
      updatedAt: tip,
      markets: [mk],
    }
    const row = (wallet: string, secs: number): TradeRow => ({
      ...trade('Mkt1', wallet, 0),
      blockTime: new Date(tip.getTime() + secs * 1000),
    })
    const input = {
      game: g,
      snapshots: [],
      prices: [],
      latest: undefined,
      trades: [row(W.FLEET_A, 10), row(W.FLEET_A, 400), row(FAN, 800), row(W.BURNER, 900)],
      memoWallets: new Set([W.FLEET_A]),
      windowSecs: 900,
    }
    expect(nightGame(input)?.calls).toEqual({
      fans: 1,
      fanWallets: 1,
      agent: 0,
      others: 3,
      fleet: 2,
    })
    const none = nightGame({ ...input, trades: [row(FAN, 800)] })
    expect(none?.calls).toEqual({ fans: 1, fanWallets: 1, agent: 0, others: 0 })
  })
})
