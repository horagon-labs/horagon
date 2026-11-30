// Every tool, through a real MCP client, against recorded real API responses and recorded RPC
// answers (test/fixtures, recorded by scripts/record-fixtures.ts; each exchange keeps its fetch
// time and URL).
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearTxCache } from '../src/chain'
import { BANNED_WORDS } from '../src/format'
import { call, connect, type Fixture, loadFixture, replayDeps } from './replay'

const ORL_WAS = 'nba-401910046'
const ORL_WAS_HASH = 'e49abe9c73faa5abcc467670cf03931c9c790c63604e4e4e782711c7186744cc'

beforeEach(() => clearTxCache())
afterEach(() => clearTxCache())

function noBannedWords(text: string) {
  expect(text).not.toMatch(BANNED_WORDS)
}

describe('tool list', () => {
  it('lists six read tools, each saying play money on Solana devnet, with no banned word', async () => {
    const { deps } = replayDeps(loadFixture('list-games'))
    const client = await connect(deps)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual([
      'list_games',
      'get_market',
      'why_did_price_move',
      'verify_resolution',
      'get_night',
      'prepare_call',
    ])
    for (const t of tools) {
      expect(t.description).toMatch(/play money on Solana devnet/)
      noBannedWords(t.description ?? '')
      expect(t.annotations?.readOnlyHint).toBe(true)
    }
  })

  it('adds send_call only when HORAGON_ALLOW_SEND is on', async () => {
    const { deps } = replayDeps(loadFixture('list-games'), { allowSend: true })
    const client = await connect(deps)
    const { tools } = await client.listTools()
    const send = tools.find((t) => t.name === 'send_call')
    expect(send?.description).toMatch(/play money on Solana devnet/)
    noBannedWords(send?.description ?? '')
    expect(send?.annotations?.readOnlyHint).toBe(false)
  })
})

describe('list_games', () => {
  it('lists the night of ET 2026-11-28 with prices as the home chance', async () => {
    const f = loadFixture('list-games')
    const { deps, replay } = replayDeps(f)
    const r = await call(await connect(deps), 'list_games', { date: '2026-11-28' })
    expect(r.isError).toBe(false)
    expect(replay.calls).toEqual([`GET ${f.apiUrl}/games?date=2026-11-28`])
    const games = r.json.games as Array<Record<string, unknown>>
    expect(games).toHaveLength(5)
    const orl = games.find((g) => g.id === ORL_WAS) as {
      matchup: string
      status: string
      score: { home: number; away: number }
      market: { status: string; homeChance: number; openedHomeChance: number }
    }
    expect(orl.matchup).toBe('ORL @ WAS')
    expect(orl.score).toEqual({ home: 91, away: 116 })
    expect(orl.market.status).toBe('recycled')
    expect(orl.market.openedHomeChance).toBe(0.3921)
    expect(r.summary).toContain('ORL @ WAS: final ORL 116-91 WAS, ORL won')
    expect(r.summary).toContain('Play money on Solana devnet')
    expect(r.structured).toEqual(r.json)
    noBannedWords(r.summary)
  })
})

describe('get_market', () => {
  it('splits who traded and names the reference agent', async () => {
    const { deps } = replayDeps(loadFixture('get-market'))
    const r = await call(await connect(deps), 'get_market', { gameId: ORL_WAS })
    expect(r.isError).toBe(false)
    const activity = r.json.activity as {
      agent: { swaps: number; wallet: string; label: string }
      fans: { swaps: number }
    }
    expect(activity.agent).toMatchObject({
      swaps: 33,
      wallet: REFERENCE_AGENT_WALLET,
      label: 'Reference agent (horagon:bot)',
    })
    expect(activity.fans.swaps).toBe(0)
    expect(r.json.onChain).toMatchObject({ read: true, resolved: true, winningSide: 'no' })
    expect((r.json.resolution as { proposeSig: string }).proposeSig).toMatch(/^5SVVa7oH/)
    expect(r.summary).toContain(REFERENCE_AGENT_WALLET)
    noBannedWords(r.summary)
  })
})

describe('why_did_price_move', () => {
  it('attributes every ORL @ WAS move to the reference agent, read on chain', async () => {
    const { deps, replay } = replayDeps(loadFixture('why-moved'))
    const r = await call(await connect(deps), 'why_did_price_move', { gameId: ORL_WAS })
    expect(r.isError).toBe(false)
    const s = r.json.summary as Record<string, number>
    expect(s).toMatchObject({ moves: 33, byAgent: 33, byFans: 0, byOthers: 0, unattributed: 0 })
    const moves = r.json.moves as Array<{
      by: string
      agentCaused: boolean
      swaps: Array<{ wallet: string; botMemo: boolean }>
      game: { clock: string }
    }>
    for (const m of moves) {
      expect(m.agentCaused).toBe(true)
      for (const sw of m.swaps) {
        expect(sw.wallet).toBe(REFERENCE_AGENT_WALLET)
        expect(sw.botMemo).toBe(true)
      }
    }
    expect(r.json.stoodStill).toMatchObject({ since: '2026-11-28T23:52:58Z' })
    expect(r.summary).toContain('Reference agent (horagon:bot) caused 33 of 33 moves')
    expect(r.summary).toContain('No fan traded in this window.')
    expect(replay.calls.filter((c) => c === 'getTransaction')).toHaveLength(39)
    noBannedWords(r.summary)
  })

  it('reads only the transactions of a window', async () => {
    const { deps, replay } = replayDeps(loadFixture('why-moved'))
    const r = await call(await connect(deps), 'why_did_price_move', {
      gameId: ORL_WAS,
      from: '2026-11-28T22:33:00Z',
      to: '2026-11-28T22:35:00Z',
    })
    expect(r.isError).toBe(false)
    const s = r.json.summary as Record<string, number>
    expect(s.moves).toBeGreaterThan(0)
    expect(s.moves).toBe(s.byAgent)
    expect(s.moves).toBeLessThan(33)
    // A window that ends early cannot say that nobody traded after it.
    expect(r.json.stoodStill).toBeNull()
    expect(replay.calls.filter((c) => c === 'getTransaction').length).toBeLessThan(39)
  })

  it('refuses a window that ends before it starts', async () => {
    const { deps } = replayDeps(loadFixture('why-moved'))
    const r = await call(await connect(deps), 'why_did_price_move', {
      gameId: ORL_WAS,
      from: 1795910000,
      to: 1795900000,
    })
    expect(r.isError).toBe(true)
    expect(r.summary).toMatch(/before/)
  })
})

function tamper(f: Fixture, edit: (body: string) => string): Fixture {
  return {
    ...f,
    exchanges: f.exchanges.map((e) =>
      e.url.includes('/evidence/') ? { ...e, body: edit(e.body) } : e,
    ),
  }
}

describe('verify_resolution', () => {
  it('verifies ORL @ WAS on chain: hash e49abe9c...44cc, outcome NO from 116-91', async () => {
    const { deps, replay } = replayDeps(loadFixture('verify'))
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    expect(r.isError).toBe(false)
    expect(r.json.verdict).toBe('verified')
    const checks = r.json.checks as Array<{
      name: string
      status: string
      values?: Record<string, unknown>
    }>
    expect(checks.every((c) => c.status === 'pass')).toBe(true)
    const hash = checks.find((c) => c.name === 'evidence-hash')
    expect(hash?.values).toMatchObject({ computed: ORL_WAS_HASH, onChain: ORL_WAS_HASH })
    expect(checks.find((c) => c.name === 'outcome-from-score')?.values).toMatchObject({
      implied: 'no',
      onChain: 'no',
    })
    // The accounts and transactions were read from the RPC, not taken from the API.
    expect(replay.calls.filter((c) => c === 'getAccountInfo')).toHaveLength(2)
    expect(replay.calls.filter((c) => c === 'getTransaction')).toHaveLength(2)
    expect(r.summary).toContain('VERIFIED')
    expect(r.summary).toContain(
      '5SVVa7oHkTLK69JRkAkEm2SHj5hLextz1CeR4yWtkACSuqymsc7MbjBdAoSegmcenBfPGPCfFhkiurf1iXgmCkrJ',
    )
    noBannedWords(r.summary)
  })

  it('fails a tampered evidence body', async () => {
    const f = tamper(loadFixture('verify'), (b) => b.replace('"homeScore":91', '"homeScore":92'))
    const { deps } = replayDeps(f)
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    expect(r.json.verdict).toBe('failed')
    const checks = r.json.checks as Array<{
      name: string
      status: string
      values?: Record<string, unknown>
    }>
    const hash = checks.find((c) => c.name === 'evidence-hash')
    expect(hash?.status).toBe('fail')
    expect(hash?.values?.onChain).toBe(ORL_WAS_HASH)
    expect(hash?.values?.computed).not.toBe(ORL_WAS_HASH)
    // 92 is no longer the sum of the periods.
    expect(checks.find((c) => c.name === 'evidence-rules')?.status).toBe('fail')
    expect(r.summary).toContain('FAILED')
  })

  it('fails a body whose bytes changed even when its content did not', async () => {
    const f = tamper(loadFixture('verify'), (b) => JSON.stringify(JSON.parse(b), null, 1))
    const { deps } = replayDeps(f)
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    const checks = r.json.checks as Array<{ name: string; status: string }>
    expect(checks.find((c) => c.name === 'evidence-hash')?.status).toBe('fail')
    expect(checks.find((c) => c.name === 'evidence-canonical')?.status).toBe('pass')
    expect(r.json.verdict).toBe('failed')
  })

  it('fails when the score implies the other side', async () => {
    const f = tamper(loadFixture('verify'), (b) => b.replace('"outcome":"no"', '"outcome":"yes"'))
    const { deps } = replayDeps(f)
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    const checks = r.json.checks as Array<{ name: string; status: string }>
    expect(checks.find((c) => c.name === 'outcome-from-score')?.status).toBe('skip')
    expect(checks.find((c) => c.name === 'evidence-rules')?.status).toBe('fail')
    expect(r.json.verdict).toBe('failed')
  })
})

describe('get_night', () => {
  it('summarizes ET 2026-11-28 with cap facts computed by the SDK rules', async () => {
    const { deps } = replayDeps(loadFixture('night'))
    const r = await call(await connect(deps), 'get_night', { date: '2026-11-28' })
    expect(r.isError).toBe(false)
    expect(r.json.upsets).toBe(2)
    const games = r.json.games as Array<{
      id: string
      upset: boolean
      calls: { fans: number }
      agent: { source: string; capSwaps: number; capKind: string | null; swaps: number }
    }>
    expect(games).toHaveLength(5)
    expect(games.filter((g) => g.upset).map((g) => g.id)).toEqual([
      'nba-401910047',
      'nba-401910049',
    ])
    for (const g of games) {
      expect(g.calls.fans).toBe(0)
      expect(g.agent.source).toBe('computed')
      expect(g.agent.capSwaps).toBe(60)
      expect(g.agent.capKind).toBeNull()
    }
    expect(r.summary).toContain('No fan traded this night')
    expect(r.summary).toContain('Reference agent (horagon:bot)')
    noBannedWords(r.summary)
  })
})

describe('prepare_call', () => {
  it('builds nothing on a closed market', async () => {
    const { deps, replay } = replayDeps(loadFixture('prepare-closed'))
    const r = await call(await connect(deps), 'prepare_call', {
      gameId: ORL_WAS,
      side: 'away',
      amountUsdc: '5',
      wallet: REFERENCE_AGENT_WALLET,
    })
    expect(r.json).toMatchObject({ built: false, sent: false })
    expect(replay.calls).not.toContain('sendTransaction')
  })

  it('simulates a real devnet swap and never sends it', async () => {
    const { deps, replay } = replayDeps(loadFixture('prepare-open'))
    let sent = 0
    deps.rpc.sendRawTransaction = async () => {
      sent++
      return 'never'
    }
    const r = await call(await connect(deps), 'prepare_call', {
      gameId: 'nba-401910059',
      side: 'home',
      amountUsdc: '5',
      wallet: REFERENCE_AGENT_WALLET,
    })
    expect(r.isError).toBe(false)
    expect(r.json).toMatchObject({ built: true, sent: false, botMemo: true })
    const sim = r.json.simulation as { ok: boolean; fill: { shares: string; spentUsdc: string } }
    expect(sim.ok).toBe(true)
    expect(sim.fill.spentUsdc).toBe('5')
    expect(Number(sim.fill.shares)).toBeGreaterThan(0)
    const q = r.json.quote as { expectedShares: string; team: string }
    expect(q.team).toBe('GSW')
    expect(replay.calls).toEqual([
      expect.stringMatching(/^GET .*\/games\/nba-401910059$/),
      'getAccountInfo',
      'getMultipleAccounts',
      'getLatestBlockhash',
      'simulateTransaction',
    ])
    expect(sent).toBe(0)
    expect(r.summary).toContain('Nothing was signed or sent')
    noBannedWords(r.summary)
  })

  it('needs a keypair path or a wallet', async () => {
    const { deps } = replayDeps(loadFixture('prepare-open'))
    const r = await call(await connect(deps), 'prepare_call', {
      gameId: 'nba-401910059',
      side: 'home',
      amountUsdc: '5',
    })
    expect(r.isError).toBe(true)
    expect(r.summary).toMatch(/keypairPath/)
  })
})
