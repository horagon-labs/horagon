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
  PM_AMM_PROGRAM_ID,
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
  boardRows,
  CALIBRATION_HINT,
  METRICS_DOC,
  NO_STRATEGY,
  OUTSIDE_STRATEGY,
  posesAsFleet,
  proofCells,
  readLine,
  shortDate,
  TAPE_ROWS,
  tapeRow,
  tapeRows,
  utcStamp,
} from '../lib/proof'
import { initialAgents, peekProof, proofWithin, warmProof } from '../lib/server/api'
import { disclosure } from '../lib/server/hero'
import {
  AGENTS_READ_MS,
  loadAgents,
  loadProof,
  PROOF_FAIL_MS,
  PROOF_READ_MS,
  PROOF_STALE_MS,
} from '../lib/server/initial'

vi.mock('../lib/server/initial', async (actual) => ({
  ...(await actual<typeof import('../lib/server/initial')>()),
  loadProof: vi.fn(),
  loadAgents: vi.fn(),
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
  const html = renderToStaticMarkup(<ProofStrip proof={PROOF} now={ASOF + 60} />)
  const text = textOf(html)

  it('renders the six cells with the exact copy, each linked to its source', () => {
    const cells = proofCells(PROOF)
    expect(cells.map((c) => [c.value, c.unit ?? '', c.label, c.sub, c.href])).toEqual([
      ['51', '', 'results final on chain', 'of 61 markets created', '/verify'],
      [
        '2,383',
        '',
        'swaps',
        '2,374 by disclosed agents · 6 by the team · 1 by a bot · 2 by fans',
        '/agent',
      ],
      ['61,235', 'mUSDC', 'play-money volume', '37.5 from fans', '/agent'],
      ['7', '', 'agents trading', '5 Horagon fleet · 1 reference · 1 outside', '/agent'],
      ['6', '', 'NBA nights run', 'since Nov 27 ET', '/nights/2026-12-01'],
      ['2,605', '', 'transactions', 'creates, swaps, halts, results and recycles', '/api/v1/proof'],
    ])
    expect(cells[3]?.note).toBe('with a swap in the last 7 days')
    // The total spans two programs, so it links to its own breakdown, never to one program page.
    expect(cells[5]?.external).toBeUndefined()
    expect(cells[5]?.note).toBe('the breakdown, as JSON')
    expect(text).toContain('On chain so far')
    expect(text).toContain('Read 21:04 UTC')
    // The numeral and its unit are two words, for a screen reader and a copy.
    expect(text).toContain('61,235 mUSDC play-money volume')
    expect(html).toContain(
      `href="${explorerAddress(HORAGON_PROGRAM_ID.toBase58()).replace(/&/g, '&amp;')}"`,
    )
    expect(html).toContain(
      `href="${explorerAddress(PM_AMM_PROGRAM_ID.toBase58()).replace(/&/g, '&amp;')}"`,
    )
    expect(text).toContain(
      "Swaps run on the pm-AMM program ; creates, halts and results on Horagon's program .",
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

  it('names every group of swaps, so the parts add up to the total', () => {
    const p = ProofSchema.parse({
      ...PROOF,
      txs: { ...PROOF.txs, swaps: 2_202 },
      swaps: {
        referenceAgent: 2_118,
        fleet: 28,
        outsideAgents: 0,
        otherTeam: 12,
        bots: 0,
        fans: 44,
      },
    })
    // No "0 by bots": a group with no swap is left out.
    expect(proofCells(p)[1]?.sub).toBe('2,146 by disclosed agents · 12 by the team · 44 by fans')
    const bots = ProofSchema.parse({
      ...p,
      txs: { ...p.txs, swaps: 2_205 },
      swaps: { ...p.swaps, bots: 3 },
    })
    expect(proofCells(bots)[1]?.sub).toBe(
      '2,146 by disclosed agents · 12 by the team · 3 by bots · 44 by fans',
    )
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
    const cells = proofCells(one)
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
    // Only the groups with an agent trading: never "0 outside".
    expect(cells[3]?.sub).toBe('1 Horagon fleet')
    const none = ProofSchema.parse({ ...one, agents: { trading: 0, fleet: 0, outside: 0 } })
    expect(proofCells(none)[3]?.sub).toBe('none in the last 7 days')
    // No night with a final result yet: the night cell links to /verify, never to a dead night.
    expect(cells[4]?.href).toBe('/verify')
    const agentOne = ProofSchema.parse({
      ...one,
      swaps: { ...one.swaps, fans: 0, fleet: 1 },
    })
    expect(proofCells(agentOne)[1]?.sub).toBe('1 by a disclosed agent · 0 by fans')
  })

  it('shows the cold line, linked to /verify, while no proof is held', () => {
    const cold = renderToStaticMarkup(<ProofStrip proof={null} />)
    expect(textOf(cold)).toBe(
      'On chain so far On-chain counts were not read in time for this page. Every result is checkable at /verify .',
    )
    expect(cold).toContain('data-proof-strip="cold"')
    expect(cold).toContain('href="/verify"')
    // Rendered once on the server, never swapped: sized to its line, no reserved empty panel.
    expect(cold).not.toMatch(/min-h-/)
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

  it("dates a read or an event off the reader's UTC date, so last night never reads as now", () => {
    expect(utcStamp(ASOF, ASOF + 3_600)).toBe('21:04 UTC')
    expect(utcStamp(ASOF, ASOF + 86_400)).toBe('Dec 2 21:04 UTC')
    expect(readLine(ASOF, ASOF + 86_400)).toBe('Read Dec 2 21:04 UTC')
    expect(readLine(ASOF)).toBe('Read 21:04 UTC')
    const stale = textOf(renderToStaticMarkup(<ProofStrip proof={PROOF} now={ASOF + 7_200 * 2} />))
    expect(stale).toContain('Read Dec 2 21:04 UTC')
  })
})

describe('the chain tape (4.6)', () => {
  const html = renderToStaticMarkup(<ChainTape proof={PROOF} now={ASOF} />)

  it('shows the newest 8, each row a link to its transaction on Solana Explorer', () => {
    expect(html.match(/data-tape-row=/g)).toHaveLength(TAPE_ROWS)
    for (const e of PROOF.tape.slice(0, TAPE_ROWS)) {
      expect(html).toContain(`href="${explorerTx(e.sig).replace(/&/g, '&amp;')}"`)
    }
    // Each row says itself in one accessible name, in the order it reads.
    expect(html).toContain(
      'aria-label="21:02 UTC · ATL @ BOS · fleet-steady (Horagon agent) bought BOS · 25 mUSDC, on Solana Explorer"',
    )
    // Shorter while a market is open.
    const open = renderToStaticMarkup(<ChainTape proof={PROOF} now={ASOF} rows={5} />)
    expect(open.match(/data-tape-row=/g)).toHaveLength(5)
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

  it("folds a run of one actor's same move into one row, and always keeps the newest final", () => {
    const bot = { kind: 'reference-agent' as const, name: 'horagon:bot', wallet: W.ref }
    const run = Array.from({ length: 6 }, (_, i) =>
      swap(String(i + 1), ASOF - 60 * (i + 1), bot, 'away', 'bought', '33.1'),
    )
    const fan = swap(
      'F',
      ASOF - 400,
      { kind: 'fan', name: null, wallet: W.fan },
      'home',
      'sold',
      '5',
    )
    const more = Array.from({ length: 12 }, (_, i) =>
      swap(
        `m${i}`.padEnd(2, 'x'),
        ASOF - 500 - 60 * i,
        bot,
        i % 2 ? 'home' : 'away',
        'bought',
        '1',
      ),
    )
    const final = { ...(PROOF.tape[0] as Proof['tape'][number]), ts: ASOF - 5_000 }
    const tape = [...run, fan, ...more, final] as Proof['tape']
    const rows = tapeRows(tape, ASOF, 8)
    expect(rows).toHaveLength(8)
    expect(rows[0]).toMatchObject({
      sig: SIG('1'),
      count: 6,
      what: 'horagon:bot bought ATL · 6 swaps',
      amount: '198.6 mUSDC',
      text: '21:03 UTC · ATL @ BOS · horagon:bot bought ATL · 6 swaps · 198.6 mUSDC',
    })
    expect(rows[1]).toMatchObject({ count: 1, what: 'A fan sold BOS' })
    // Pushed off by the swaps, the newest final takes the last row.
    expect(rows[7]?.what).toBe('Result final on chain: ATL won')
    expect(rows[7]?.time).toBe('19:41 UTC')
    // A final already shown is not added twice, and nothing is invented for an empty tape.
    expect(
      tapeRows(PROOF.tape, ASOF, 8).filter((r) => r.what.startsWith('Result final')),
    ).toHaveLength(1)
    expect(tapeRows([], ASOF, 8)).toEqual([])
  })

  it("says an outside agent under a fleet agent's name is not Horagon's", () => {
    expect(posesAsFleet('fleet-closer')).toBe(true)
    expect(posesAsFleet('Fleet-mine')).toBe(true)
    expect(posesAsFleet('my-agent')).toBe(false)
    const row = tapeRow({
      ...(PROOF.tape[4] as Proof['tape'][number]),
      actor: { kind: 'outside-agent', name: 'fleet-closer', wallet: W.fan },
    })
    expect(row.what).toBe("fleet-closer (outside agent, not Horagon's) swapped into ATL")
    const board = boardRow({
      ...(BOARD.agents[2] as Board['agents'][number]),
      name: 'fleet-closer',
    })
    expect(board.name).toBe("fleet-closer (not Horagon's)")
    expect(board.kind).toBe('Outside agent')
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

  it('keeps the API order, never sorted by a score; a fleet agent with no swap is folded', () => {
    expect(BOARD.agents.map((a) => boardRow(a).name)).toEqual([
      'horagon:bot',
      'fleet-steady',
      'my-agent',
    ])
    const { active, waiting } = boardRows(BOARD.agents)
    expect(active.map((r) => r.name)).toEqual(['horagon:bot', 'my-agent'])
    expect(waiting.map((r) => r.name)).toEqual(['fleet-steady'])
    const at = (s: string) => html.indexOf(s)
    expect(at('horagon:bot')).toBeLessThan(at('my-agent'))
    expect(at('my-agent')).toBeLessThan(at('data-fleet-waiting'))
    // One folded row, never a row of zeros per agent.
    expect(text).toContain('1 Horagon fleet agent has no swap yet.')
    expect(text).toContain('Their strategies')
    expect(html).toMatch(/<details[^>]*>/)
    // No listed wallet in this answer: no wallet line.
    expect(html).not.toContain('data-fleet-wallets')
  })

  it("shows the API's listed fleet wallets before their first swap, each on Solana Explorer", () => {
    const listed = AgentsBoardSchema.parse({ ...BOARD, fleetWallets: [W.fleet] })
    const h = renderToStaticMarkup(<AgentsBoard board={listed} />)
    expect(textOf(h)).toContain(
      'Listed as team wallets in docs/metrics-wallets.json, never fans: BpVR…f3dc',
    )
    expect(h).toContain(`href="${explorerAddress(W.fleet).replace(/&/g, '&amp;')}"`)
    expect(h).toContain(`aria-label="Wallet ${W.fleet} on Solana Explorer"`)
    // Once every fleet agent has a swap, nothing is folded.
    const all = AgentsBoardSchema.parse({
      ...BOARD,
      agents: BOARD.agents.map((a) =>
        a.kind === 'fleet-agent' ? { ...a, wallet: W.fleet, swaps: 3 } : a,
      ),
    })
    expect(renderToStaticMarkup(<AgentsBoard board={all} />)).not.toContain('data-fleet-waiting')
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
    // The scale sits with the column, in the table and on each phone card.
    expect(CALIBRATION_HINT).toBe('Brier score; lower is closer; a 50/50 price scores 0.250')
    expect(html.split(CALIBRATION_HINT).length - 1).toBe(3)
    expect(text).toContain('0.342 then 0.337')
    expect(text).toContain('No swap yet')
    expect(html).toContain(`href="${explorerAddress(W.ref).replace(/&/g, '&amp;')}"`)
    expect(text).toContain(BOARD_FOOTNOTE)
    expect(BOARD_FOOTNOTE).toContain('Calibration is a measurement, not a ranking')
  })

  it("never calls a Horagon wallet's missing strategy self-declared", () => {
    const fleetRow = BOARD.agents.find((a) => a.kind === 'fleet-agent')
    if (!fleetRow) throw new Error('no fleet row')
    // A fleet wallet whose swaps carry no roster name: the API sends no strategy.
    expect(boardRow({ ...fleetRow, name: 'fleet agent', strategy: null }).strategy).toBe(
      'Horagon fleet agent; its swaps name no strategy',
    )
    expect(NO_STRATEGY['outside-agent']).toBe(OUTSIDE_STRATEGY)
    expect(NO_STRATEGY['fleet-agent']).not.toMatch(/self-declared/i)
    expect(NO_STRATEGY['reference-agent']).not.toMatch(/self-declared/i)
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
      "Fans made 1 of the 43 calls on this dial. Our disclosed bot (horagon:bot) made 30, trading toward our win model; Horagon's disclosed fleet agents 10; other bots 2. No agent counts as a fan.",
    )
    expect(disclosure({ calls: { agent: 30, fans: 1, fanWallets: 1, others: 2 } })).toBe(
      'Fans made 1 of the 33 calls on this dial. Our disclosed bot (horagon:bot) made 30, trading toward our win model; other bots 2. Bots never count as fans.',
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
    // The background read has its own generous bound, not the page's 1.5 s one: a slow answer
    // that lands after the page stopped waiting is still kept.
    expect(vi.mocked(loadProof).mock.calls[0]?.[1]).toBe(PROOF_READ_MS)
    expect(PROOF_READ_MS).toBe(10_000)
  })

  it('a page waits for a cold read only up to its cap, and keeps a labelled count for hours', async () => {
    expect(PROOF_STALE_MS).toBe(6 * 3_600_000)
    // Held from the test before: served at once, no read waited for.
    expect(await proofWithin(5)).toEqual(PROOF)
  })

  it('renders the strip and tape from server components, and the page only peeks', () => {
    for (const f of ['proof-strip.tsx', 'chain-tape.tsx', 'agents-board.tsx']) {
      expect(read('components', f)).not.toContain("'use client'")
    }
    const page = read('app', 'page.tsx')
    // Started beside the board's read, awaited after it: no serial wait, and a capped one.
    expect(page.indexOf('const proofRead = proofWithin()')).toBeLessThan(
      page.indexOf('await within(loads.board, CTA_CAP_MS)'),
    )
    expect(page).toContain('const proof = await proofRead')
    expect(page).toContain('<ProofStrip proof={proof} />')
    expect(page).toContain('<ChainTape proof={proof} rows={open ? TAPE_ROWS_OPEN : TAPE_ROWS} />')
    expect(read('instrumentation.ts')).toContain('void warmProof()')
  })
})

describe('the /agent board read is shared, and a late answer is kept', () => {
  afterEach(() => vi.mocked(loadAgents).mockReset())

  it('a page stops waiting at its cap; the read lands and fills the next visit, one read at a time', async () => {
    let answer: (b: Board) => void = () => {}
    vi.mocked(loadAgents).mockImplementation(
      () => new Promise<Board | undefined>((r) => (answer = r as (b: Board) => void)),
    )
    // The first visitor waits 5 ms, then gets the not-loaded state.
    expect(await initialAgents(5)).toBeUndefined()
    // A second visitor during the read joins it: no second query.
    expect(await initialAgents(5)).toBeUndefined()
    expect(vi.mocked(loadAgents)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(loadAgents).mock.calls[0]?.[1]).toBe(AGENTS_READ_MS)
    answer(BOARD)
    await new Promise((r) => setTimeout(r, 0))
    // The late answer was kept: the next visitor gets it at once.
    expect(await initialAgents(5)).toEqual(BOARD)
    expect(vi.mocked(loadAgents)).toHaveBeenCalledTimes(1)
  })
})
