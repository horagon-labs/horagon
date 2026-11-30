// Every tool, through a real MCP client, against recorded real API responses and recorded RPC
// answers (test/fixtures, recorded by scripts/record-fixtures.ts; each exchange keeps its fetch
// time and URL).
import { GAME_MARKET_STATUSES, REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearTxCache } from '../src/chain'
import { BANNED_WORDS } from '../src/format'
import { fanSentence } from '../src/tools/why-moved'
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
    // The on-chain tally counts the swaps of the window, the same count as the window line.
    const inWindow = r.json.summary as { swapsInWindow: Record<string, { swaps: number }> }
    const n = Object.values(inWindow.swapsInWindow).reduce((t, c) => t + c.swaps, 0)
    expect(n).toBeGreaterThan(0)
    expect(r.summary).toContain(`${n} swaps read on chain`)
    expect(r.summary).toContain(`read on chain (the ${n} swaps of the window): agent ${n},`)
  })

  it('says when fans read on this game alone outnumber the official fan count', () => {
    expect(fanSentence({ swaps: 0, wallets: 0 }, 0)).toEqual({
      text: 'No fan traded in this window.',
      caveat: null,
    })
    const plain = fanSentence({ swaps: 2, wallets: 1 }, 5)
    expect(plain.caveat).toBeNull()
    expect(plain.text).toBe('Fans sent 2 swaps from 1 wallets in this window.')
    const over = fanSentence({ swaps: 4, wallets: 2 }, 1)
    expect(over.text).toContain("by this game's swaps alone")
    expect(over.text).toContain('counts 1 fan swaps on this game')
    noBannedWords(over.text)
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

const GAME_URL = /\/games\/nba-\d+$/

/** Edits the recorded body of the game's API answer (its resolution row). */
function tamperApi(f: Fixture, edit: (res: Record<string, unknown>) => void): Fixture {
  return {
    ...f,
    exchanges: f.exchanges.map((e) => {
      if (e.rpc || !GAME_URL.test(e.url)) return e
      const body = JSON.parse(e.body) as { resolutions: Array<Record<string, unknown>> }
      edit(body.resolutions[0] as Record<string, unknown>)
      return { ...e, body: JSON.stringify(body) }
    }),
  }
}

/**
 * Edits the recorded GameMarket account bytes in the getAccountInfo answer: `status` (Borsh
 * variant index) and the proposed outcome byte (0 = yes, 1 = no), at their offsets in the layout
 * decodeGameMarket reads.
 */
function tamperGameMarket(f: Fixture, edit: { status?: number; outcome?: 0 | 1 }): Fixture {
  const game = f.exchanges.find((e) => !e.rpc && GAME_URL.test(e.url))
  const gameMarket = (
    JSON.parse(game?.body ?? '{}') as { resolutions: Array<{ gameMarket: string }> }
  ).resolutions[0]?.gameMarket
  return {
    ...f,
    exchanges: f.exchanges.map((e) => {
      const [method, params] = e.rpc?.[0] ?? []
      if (method !== 'getAccountInfo' || (params as unknown[])[0] !== gameMarket) return e
      const body = JSON.parse(e.body) as { result: { value: { data: [string, string] } } }
      const data = Buffer.from(body.result.value.data[0], 'base64')
      // discriminator, market, marketId, kind, league[8], then the externalGameId string.
      const idLen = data.readUInt32LE(8 + 32 + 8 + 1 + 8)
      const status = 8 + 32 + 8 + 1 + 8 + 4 + idLen + 4 + 4 + 8 + 8 + 8
      if (edit.status !== undefined) data[status] = edit.status
      if (edit.outcome !== undefined) {
        expect(data[status + 1]).toBe(1) // Some(outcome)
        data[status + 2] = edit.outcome
      }
      body.result.value.data[0] = data.toString('base64')
      return { ...e, body: JSON.stringify(body) }
    }),
  }
}

const statusIndex = (s: (typeof GAME_MARKET_STATUSES)[number]) => GAME_MARKET_STATUSES.indexOf(s)

const notFinal = (status: (typeof GAME_MARKET_STATUSES)[number]) =>
  tamperApi(tamperGameMarket(loadFixture('verify'), { status: statusIndex(status) }), (res) => {
    res.finalizeSig = null
    res.recycleSig = null
  })

type CheckRow = { name: string; status: string; detail: string; values?: Record<string, unknown> }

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
    expect(r.summary).toContain('VERIFIED (')
    expect(r.json.final).toBe(true)
    expect(r.summary).toContain('computed e49abe9c...44cc, on chain e49abe9c...44cc')
    expect(r.summary).toContain(
      '5SVVa7oHkTLK69JRkAkEm2SHj5hLextz1CeR4yWtkACSuqymsc7MbjBdAoSegmcenBfPGPCfFhkiurf1iXgmCkrJ',
    )
    // Each transaction holds the instruction it is named for, decoded by its discriminator.
    expect(checks.find((c) => c.name === 'propose-transaction')?.values?.expected).toBe(
      'proposeResult',
    )
    expect(checks.find((c) => c.name === 'finalize-transaction')?.values?.expected).toBe('finalize')
    noBannedWords(r.summary)
  })

  it('says a halted market has no result yet, with no failed check (ATL @ NYK, recorded)', async () => {
    const { deps, replay } = replayDeps(loadFixture('verify-pending'))
    const r = await call(await connect(deps), 'verify_resolution', { gameId: 'nba-401910056' })
    expect(r.isError).toBe(false)
    expect(r.json).toMatchObject({
      verdict: 'not-resolved',
      final: false,
      onChainStatus: 'halted',
      apiStatus: 'halted',
    })
    const checks = r.json.checks as CheckRow[]
    expect(checks.filter((c) => c.status === 'fail')).toHaveLength(0)
    expect(checks.map((c) => c.name)).toEqual(['game-market-account', 'game-identity'])
    expect(r.summary).toContain('no result on chain yet (on chain: halted)')
    expect(r.summary).not.toMatch(/FAIL/)
    // No evidence URI was fetched and no transaction read: there is nothing on chain to check.
    expect(replay.calls).toEqual([
      expect.stringMatching(/\/games\/nba-401910056$/),
      'getAccountInfo',
    ])
    noBannedWords(r.summary)
  })

  it('calls a proposed result verified so far, not final, with its challenge end from Config', async () => {
    const { deps, replay } = replayDeps(notFinal('proposed'), { extra: [loadFixture('config')] })
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    expect(r.json).toMatchObject({
      verdict: 'verified-not-final',
      final: false,
      onChainStatus: 'proposed',
    })
    const checks = r.json.checks as CheckRow[]
    const proposedAt = Date.parse(
      checks.find((c) => c.name === 'result-on-chain')?.values?.proposedAt as string,
    )
    // proposedAt + Config's dispute window (900 s), read on chain (recorded in config.json).
    expect(r.json.challengeEndsAt).toBe(
      new Date(proposedAt + 900_000).toISOString().replace('.000Z', 'Z'),
    )
    expect(r.summary).toContain(
      `VERIFIED so far, not final (on chain: proposed; a guardian can still challenge it until ${r.json.challengeEndsAt as string})`,
    )
    expect(checks.find((c) => c.name === 'finalize-transaction')?.status).toBe('skip')
    expect(checks.find((c) => c.name === 'pm-amm-resolution')?.status).toBe('skip')
    // The GameMarket, then Config: the pm-AMM market resolves only at finalize.
    expect(replay.calls.filter((c) => c === 'getAccountInfo')).toHaveLength(2)
  })

  it('calls a challenged result not final', async () => {
    const { deps } = replayDeps(notFinal('challenged'))
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    expect(r.json.verdict).toBe('verified-not-final')
    expect(r.summary).toContain(
      'VERIFIED so far, not final (on chain: challenged; a guardian challenged it',
    )
  })

  it('fails when the propose and finalize signatures are swapped', async () => {
    const f = tamperApi(loadFixture('verify'), (res) => {
      const p = res.proposeSig
      res.proposeSig = res.finalizeSig
      res.finalizeSig = p
    })
    const { deps } = replayDeps(f)
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    expect(r.json.verdict).toBe('failed')
    const checks = r.json.checks as CheckRow[]
    const propose = checks.find((c) => c.name === 'propose-transaction')
    const finalize = checks.find((c) => c.name === 'finalize-transaction')
    expect(propose?.status).toBe('fail')
    expect(propose?.detail).toContain('(found: finalize)')
    expect(finalize?.status).toBe('fail')
    expect(finalize?.detail).toContain('(found: proposeResult)')
  })

  it('fails when the outcome on chain disagrees with a valid evidence score', async () => {
    const { deps } = replayDeps(tamperGameMarket(loadFixture('verify'), { outcome: 0 }))
    const r = await call(await connect(deps), 'verify_resolution', { gameId: ORL_WAS })
    expect(r.json.verdict).toBe('failed')
    const checks = r.json.checks as CheckRow[]
    // The evidence itself is untouched: it still matches its hash and its own rules.
    expect(checks.find((c) => c.name === 'evidence-hash')?.status).toBe('pass')
    expect(checks.find((c) => c.name === 'evidence-rules')?.status).toBe('pass')
    const outcome = checks.find((c) => c.name === 'outcome-from-score')
    expect(outcome?.status).toBe('fail')
    expect(outcome?.values).toMatchObject({ implied: 'no', onChain: 'yes', inEvidence: 'no' })
    expect(checks.find((c) => c.name === 'pm-amm-resolution')?.status).toBe('fail')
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

  it('fails evidence whose outcome does not follow from its own score', async () => {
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
  it('reads the cap facts a build that serves them answers, with end_ts and proposal time', async () => {
    // Recorded from the API at de191b5: each night game carries agent, endTs and proposedAt.
    const { deps, replay } = replayDeps(loadFixture('night-served'))
    const r = await call(await connect(deps), 'get_night', { date: '2026-11-28' })
    expect(r.isError).toBe(false)
    expect(r.json.upsets).toBe(2)
    const games = r.json.games as Array<{
      calls: { fans: number }
      agent: { source: string; capSwaps: number; capKind: string | null }
    }>
    expect(games).toHaveLength(5)
    for (const g of games) {
      expect(g.calls.fans).toBe(0)
      expect(g.agent.source).toBe('api')
      expect(g.agent.capSwaps).toBe(60)
      expect(g.agent.capKind).toBeNull()
    }
    // Served cap facts: no game read is needed.
    expect(replay.calls.filter((c) => c.includes('/games/'))).toHaveLength(0)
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
