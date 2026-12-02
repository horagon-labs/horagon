// The first-glance proof (docs/fleet-and-proof.md 4.6 to 4.8): the home page's strip and chain tape
// render the exact copy from GET /proof, with singular forms and a cold line; the /agent board
// renders every agent in its fixed order, as cards at phone width, with its footnote and a
// not-loaded state; every number comes from the API, a fleet agent is always named as a Horagon
// agent, and the lines that once said "our bot" alone name the fleet when it traded.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AgentsBoardSchema,
  type AgentsBoard as Board,
  HORAGON_PROGRAM_ID,
  type Proof,
  ProofSchema,
} from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentsBoard } from '../components/agents-board'
import { ChainTape } from '../components/chain-tape'
import { ProofStrip } from '../components/proof-strip'
import { whoMoved } from '../lib/agent'
import { explorerAddress, explorerTx } from '../lib/format'
import {
  amount,
  BOARD_FOOTNOTE,
  boardRow,
  METRICS_DOC,
  proofCells,
  shortDate,
  TAPE_ROWS,
  tapeRow,
} from '../lib/proof'
import { peekProof, warmProof } from '../lib/server/api'
import { disclosure } from '../lib/server/hero'
import { loadProof, PROOF_FAIL_MS } from '../lib/server/initial'

vi.mock('../lib/server/initial', async (actual) => ({
  ...(await actual<typeof import('../lib/server/initial')>()),
  loadProof: vi.fn(),
}))

const WEB = join(import.meta.dirname, '..')
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8')
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const SIG = (c: string) => c.repeat(88)
const W = {
  fleet: 'BpVRxrimzWvLcYr5tPDReybKKLJdgiJXXRRCZhn3f3dc',
  ref: '7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z',
  fan: '9qbjWVkoA4Z9SSieAcBnzG8K4zj8F3M955w7spAjK2XW',
}
const ASOF = Date.parse('2026-12-02T21:04:30Z') / 1000
const base = { gameId: 'nba-401910007', home: 'BOS', away: 'ATL' }
const swap = (
  c: string,
  ts: number,
  actor: Proof['tape'][number]['actor'],
  side: 'home' | 'away',
  action: 'bought' | 'sold' | 'swapped',
  usdc: string,
) => ({ ...base, sig: SIG(c), ts, kind: 'swap' as const, actor, side, action, usdc, outcome: null })

const PROOF: Proof = ProofSchema.parse({
  asOf: ASOF,
  markets: { created: 61, final: 51 },
  nights: { count: 6, first: '2026-11-27', last: '2026-12-01' },
  txs: {
    total: 2_605,
    creates: 61,
    halts: 55,
    proposals: 52,
    finals: 51,
    recycles: 3,
    swaps: 2_383,
  },
  swaps: { referenceAgent: 2_200, fleet: 170, outsideAgents: 4, otherTeam: 6, bots: 1, fans: 2 },
  volumeUsdc: { total: '61234.5', agents: '61100', fans: '37.5' },
  fans: { wallets: 2 },
  agents: { trading: 7, fleet: 5, outside: 1 },
  tape: [
    {
      ...base,
      sig: SIG('2'),
      ts: ASOF - 60,
      kind: 'finalize',
      actor: { kind: 'keeper', name: null, wallet: null },
      side: null,
      action: null,
      usdc: null,
      outcome: 'away',
    },
    swap(
      '3',
      ASOF - 120,
      { kind: 'fleet-agent', name: 'fleet-steady', wallet: W.fleet },
      'home',
      'bought',
      '25',
    ),
    swap(
      '4',
      ASOF - 180,
      { kind: 'reference-agent', name: 'horagon:bot', wallet: W.ref },
      'away',
      'bought',
      '100',
    ),
    swap('5', ASOF - 240, { kind: 'fan', name: null, wallet: W.fan }, 'home', 'sold', '12.5'),
    swap(
      '6',
      ASOF - 300,
      { kind: 'outside-agent', name: 'my-agent', wallet: W.fan },
      'away',
      'swapped',
      '0',
    ),
    swap('7', ASOF - 360, { kind: 'bot', name: null, wallet: W.fan }, 'home', 'bought', '1'),
    swap('8', ASOF - 420, { kind: 'team', name: null, wallet: W.fan }, 'home', 'bought', '1'),
    {
      ...base,
      sig: SIG('9'),
      ts: ASOF - 480,
      kind: 'propose',
      actor: { kind: 'keeper', name: null, wallet: null },
      side: null,
      action: null,
      usdc: null,
      outcome: 'home',
    },
    swap('A', ASOF - 540, { kind: 'fan', name: null, wallet: W.fan }, 'home', 'bought', '1'),
  ],
})

describe('the proof strip (4.6)', () => {
  const html = renderToStaticMarkup(<ProofStrip proof={PROOF} />)
  const text = textOf(html)

  it('renders the six cells with the exact copy, each linked to its source', () => {
    const cells = proofCells(PROOF, 'P')
    expect(cells.map((c) => [c.value, c.unit ?? '', c.label, c.sub, c.href])).toEqual([
      ['51', '', 'results final on chain', 'of 61 markets created', '/verify'],
      ['2,383', '', 'swaps', '2,374 by disclosed agents · 2 by fans', '/agent'],
      ['61,235', 'mUSDC', 'play-money volume', '37.5 from fans', '/agent'],
      ['7', '', 'agents trading', '5 Horagon fleet · 1 reference · 1 outside', '/agent'],
      ['6', '', 'NBA nights run', 'since Nov 27 ET', '/nights/2026-12-01'],
      ['2,605', '', 'transactions', 'creates, swaps, halts and results', 'P'],
    ])
    expect(cells[3]?.note).toBe('with a swap in the last 7 days')
    expect(text).toContain('On chain so far')
    expect(text).toContain('Read 21:04 UTC')
    expect(html).toContain(
      `href="${explorerAddress(HORAGON_PROGRAM_ID.toBase58()).replace(/&/g, '&amp;')}"`,
    )
    expect(html).toContain('href="/verify"')
    expect(html).toContain('href="/nights/2026-12-01"')
    expect(html).toContain('title="with a swap in the last 7 days"')
    expect(text).toContain(
      "Agents are disclosed: Horagon's own are team wallets, outside ones declare themselves bots. Neither ever counts as a fan. The official fan count is node scripts/count-fans.mjs .",
    )
    expect(html).toContain(`href="${METRICS_DOC}"`)
    expect(html).toContain('data-proof-strip="count"')
  })

  it('says each count in the singular when it is 1', () => {
    const one = ProofSchema.parse({
      ...PROOF,
      markets: { created: 1, final: 1 },
      nights: { count: 1, first: '2026-11-27', last: null },
      txs: { total: 1, creates: 0, halts: 0, proposals: 0, finals: 0, recycles: 0, swaps: 1 },
      swaps: { referenceAgent: 0, fleet: 0, outsideAgents: 0, otherTeam: 0, bots: 0, fans: 1 },
      agents: { trading: 1, fleet: 1, outside: 0 },
    })
    const cells = proofCells(one, 'P')
    expect(cells.map((c) => c.label)).toEqual([
      'result final on chain',
      'swap',
      'play-money volume',
      'agent trading',
      'NBA night run',
      'transaction',
    ])
    expect(cells[0]?.sub).toBe('of 1 market created')
    expect(cells[1]?.sub).toBe('0 by disclosed agents · 1 by a fan')
    expect(cells[3]?.sub).toBe('1 Horagon fleet · 0 reference · 0 outside')
    // No night with a final result yet: the night cell links to /verify, never to a dead night.
    expect(cells[4]?.href).toBe('/verify')
    const agentOne = ProofSchema.parse({
      ...one,
      swaps: { ...one.swaps, fans: 0, fleet: 1 },
    })
    expect(proofCells(agentOne, 'P')[1]?.sub).toBe('1 by a disclosed agent · 0 by fans')
  })

  it('shows the cold line, linked to /verify, while no proof is held', () => {
    const cold = renderToStaticMarkup(<ProofStrip proof={null} />)
    expect(textOf(cold)).toBe(
      'On chain so far On-chain counts are loading. Every result is checkable at /verify .',
    )
    expect(cold).toContain('data-proof-strip="cold"')
    expect(cold).toContain('href="/verify"')
    expect(renderToStaticMarkup(<ChainTape proof={null} />)).toBe('')
  })

  it('formats amounts and dates from the API, never typed by hand', () => {
    expect(amount('61234.5')).toBe('61,235')
    expect(amount('37.5')).toBe('37.5')
    expect(amount('0')).toBe('0')
    expect(amount('999.125')).toBe('999.13')
    expect(shortDate('2026-11-27')).toBe('Nov 27')
    expect(shortDate('2026-12-01')).toBe('Dec 1')
  })
})

describe('the chain tape (4.6)', () => {
  const html = renderToStaticMarkup(<ChainTape proof={PROOF} />)

  it('shows the newest 8, each row a link to its transaction on Solana Explorer', () => {
    expect(html.match(/data-tape-row/g)).toHaveLength(TAPE_ROWS)
    for (const e of PROOF.tape.slice(0, TAPE_ROWS)) {
      expect(html).toContain(`href="${explorerTx(e.sig).replace(/&/g, '&amp;')}"`)
    }
    expect(html).not.toContain(SIG('A'))
    expect(textOf(html)).toContain('Latest on chain Every agent')
    expect(html).toContain('href="/agent"')
  })

  it('names every actor by class, a fleet agent always as a Horagon agent', () => {
    expect(PROOF.tape.map((e) => tapeRow(e).text)).toEqual([
      '21:03 UTC · ATL @ BOS · Result final on chain: ATL won',
      '21:02 UTC · ATL @ BOS · fleet-steady (Horagon agent) bought BOS · 25 mUSDC',
      '21:01 UTC · ATL @ BOS · horagon:bot bought ATL · 100 mUSDC',
      '21:00 UTC · ATL @ BOS · A fan sold BOS · 12.5 mUSDC',
      '20:59 UTC · ATL @ BOS · my-agent (outside agent) swapped into ATL',
      '20:58 UTC · ATL @ BOS · A bot bought BOS · 1 mUSDC',
      '20:57 UTC · ATL @ BOS · A team wallet bought BOS · 1 mUSDC',
      '20:56 UTC · ATL @ BOS · Result proposed on chain: BOS won',
      '20:55 UTC · ATL @ BOS · A fan bought BOS · 1 mUSDC',
    ])
  })

  it('keeps an outside agent name a plain label', () => {
    const row = tapeRow({
      ...(PROOF.tape[4] as Proof['tape'][number]),
      actor: {
        kind: 'outside-agent',
        name: `<b>x</b>${String.fromCharCode(0x202e)}`,
        wallet: W.fan,
      },
    })
    expect(row.what).toBe('<b>x</b> (outside agent) swapped into ATL')
    const html2 = renderToStaticMarkup(
      <ChainTape proof={{ ...PROOF, tape: [PROOF.tape[4] as Proof['tape'][number]] }} />,
    )
    expect(html2).not.toContain('<b>')
  })

  it('says so when no transaction was read yet', () => {
    expect(textOf(renderToStaticMarkup(<ChainTape proof={{ ...PROOF, tape: [] }} />))).toContain(
      'No transaction read yet.',
    )
  })
})

const BOARD: Board = AgentsBoardSchema.parse({
  asOf: ASOF,
  method: 'brier-before-after-v1',
  agents: [
    {
      wallet: W.ref,
      name: 'horagon:bot',
      kind: 'reference-agent',
      title: 'Win model',
      strategy:
        'Trades toward our win model, the average of its last 8 readings before the 4th quarter.',
      swaps: 2_200,
      games: 51,
      volumeUsdc: '61000',
      firstTs: ASOF - 400_000,
      lastTs: ASOF - 100,
      calibration: { scored: 2, brierBefore: 0.342, brierAfter: 0.337 },
    },
    {
      wallet: null,
      name: 'fleet-steady',
      kind: 'fleet-agent',
      title: 'Slow model',
      strategy: 'Follows our win model, but its 5-minute average, so one basket does not move it.',
      swaps: 0,
      games: 0,
      volumeUsdc: '0',
      firstTs: null,
      lastTs: null,
      calibration: { scored: 0, brierBefore: null, brierAfter: null },
    },
    {
      wallet: W.fan,
      name: 'my-agent',
      kind: 'outside-agent',
      title: null,
      strategy: null,
      swaps: 1,
      games: 1,
      volumeUsdc: '25',
      firstTs: ASOF - 1000,
      lastTs: ASOF - 1000,
      calibration: { scored: 1, brierBefore: 0.25, brierAfter: 0.25 },
    },
  ],
})

describe('the agents board (4.7)', () => {
  const html = renderToStaticMarkup(<AgentsBoard board={BOARD} />)
  const text = textOf(html)

  it('keeps the API order, never sorted by a score', () => {
    expect(BOARD.agents.map((a) => boardRow(a).name)).toEqual([
      'horagon:bot',
      'fleet-steady',
      'my-agent',
    ])
    const at = (s: string) => html.indexOf(s)
    expect(at('horagon:bot')).toBeLessThan(at('fleet-steady'))
    expect(at('fleet-steady')).toBeLessThan(at('my-agent'))
  })

  it('reads each column with the exact copy', () => {
    const [ref, steady, outside] = BOARD.agents.map(boardRow)
    expect(ref).toMatchObject({
      kind: 'Horagon reference',
      walletShort: '7Da2…WP1Z',
      swaps: '2,200',
      volume: '61,000',
      calibration: { before: '0.342', after: '0.337' },
      scored: '2 swaps scored',
    })
    expect(steady).toMatchObject({ kind: 'Horagon fleet', wallet: null, calibration: null })
    expect(outside).toMatchObject({
      kind: 'Outside agent',
      strategy: 'Self-declared; see its swaps',
      scored: '1 swap scored',
    })
    for (const h of ['Agent', 'Strategy', 'Swaps', 'Games', 'Volume (mUSDC)', 'Calibration']) {
      expect(text).toContain(h)
    }
    expect(text).toContain('0.342 then 0.337')
    expect(text).toContain('Not scored yet')
    expect(text).toContain('No swap yet')
    expect(html).toContain(`href="${explorerAddress(W.ref).replace(/&/g, '&amp;')}"`)
    expect(text).toContain(BOARD_FOOTNOTE)
    expect(BOARD_FOOTNOTE).toContain('Calibration is a measurement, not a ranking')
  })

  it('is a table from md up and one card per agent at phone width, never both shown', () => {
    expect(html).toContain('hidden w-full border-collapse text-left md:table')
    expect(html.match(/data-agent-card/g)).toHaveLength(3)
    expect(html.match(/data-agent-row/g)).toHaveLength(3)
    expect(html).toMatch(/<ul class="space-y-3 md:hidden"/)
  })

  it('says the board did not load, never that there is no agent', () => {
    const late = textOf(renderToStaticMarkup(<AgentsBoard board={undefined} />))
    expect(late).toBe('The board did not load in time. Reload to try again.')
  })
})

describe('the fleet is named where "our bot" alone would be untrue (4.8)', () => {
  const t = (swaps: number) => ({ swaps })

  it("the game page's line names the agents and counts the fleet apart", () => {
    const closed = whoMoved({ agent: t(40), fans: t(0), others: t(12), fleet: t(10) }, false)
    expect(closed).toEqual({
      lead: 'No fan traded here: our disclosed agents set this price.',
      tally: 'No fan trades · our bot 40 · our fleet 10 · fans 0 · others 2',
    })
    const open = whoMoved({ agent: t(5), fans: t(2), others: t(3), fleet: t(3) }, true)
    expect(open.tally).toBe('Moves: our bot 5 · our fleet 3 · fans 2 · others 0')
    expect(open.lead).toBe('Fans and our disclosed agents move this price. Your call moves it too.')
    // No fleet: the lines stay as they were.
    expect(whoMoved({ agent: t(40), fans: t(0), others: t(0) }, false).lead).toBe(
      'No fan traded here: our disclosed bot set this price from our win model.',
    )
  })

  it("the hero's disclosure names the fleet's calls apart from other bots", () => {
    expect(
      disclosure({ calls: { agent: 30, fans: 1, fanWallets: 1, others: 12, fleet: 10 } }),
    ).toBe(
      "Our disclosed bot (horagon:bot) made 30 of the 43 calls on this dial, trading toward our win model; Horagon's fleet agents made 10; fans made 1, other bots 2. None of them counts as a fan.",
    )
    expect(disclosure({ calls: { agent: 30, fans: 1, fanWallets: 1, others: 2 } })).toBe(
      'Our disclosed bot (horagon:bot) made 30 of the 33 calls on this dial, trading toward our win model; fans made 1, other bots 2. It never counts as a fan.',
    )
  })
})

describe('the proof is peeked, never awaited, and adds no client module', () => {
  afterEach(() => vi.mocked(loadProof).mockReset())

  it('peeks at once while the read hangs, and serves it once it lands', async () => {
    let answer: (p: Proof) => void = () => {}
    vi.mocked(loadProof).mockImplementation(
      () => new Promise<Proof | null>((r) => (answer = r as (p: Proof) => void)),
    )
    expect(peekProof()).toBeNull()
    const warm = warmProof()
    answer(PROOF)
    await warm
    expect(peekProof()).toEqual(PROOF)
    expect(PROOF_FAIL_MS).toBe(30_000)
  })

  it('renders the strip and tape from server components, and the page only peeks', () => {
    for (const f of ['proof-strip.tsx', 'chain-tape.tsx', 'agents-board.tsx']) {
      expect(read('components', f)).not.toContain("'use client'")
    }
    const page = read('app', 'page.tsx')
    expect(page).toContain('const proof = peekProof()')
    expect(page).toContain('<ProofStrip proof={proof} />')
    expect(page).toContain('<ChainTape proof={proof} />')
    expect(page).not.toMatch(/await\s+peekProof|initialProof/)
    expect(read('instrumentation.ts')).toContain('void warmProof()')
  })
})
