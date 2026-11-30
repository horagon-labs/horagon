import { Buffer } from 'node:buffer'
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  type VersionedTransaction,
} from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { HoragonClient } from '../../src/client'
import { isHoragonError } from '../../src/errors'
import { DEVNET_MUSDC_MINT, PM_AMM_PROGRAM_ID } from '../../src/pm-amm/constants'
import {
  CounterpartyKindSchema,
  GameActivitySchema,
  GameSwapsResponseSchema,
} from '../../src/schemas'
import {
  AGENT_MEMO_PREFIX,
  agentMemoIx,
  BOT_MEMO,
  isReservedAgentName,
  isValidAgentName,
  MEMO_PROGRAM_ID,
  parseAgentMemo,
  RESERVED_AGENT_NAMES,
} from '../../src/tx/memo'
import { buildTradeTransaction, MAX_TX_BYTES, tradeAtas } from '../../src/tx/trade'

const LEGACY_MEMO = new PublicKey('Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo')
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const user = Keypair.generate().publicKey
const market = Keypair.generate().publicKey
const authority = Keypair.generate().publicKey

const swap = {
  user,
  market,
  collateralMint: DEVNET_MUSDC_MINT,
  authority,
  direction: 'usdcToYes' as const,
  amountIn: 25_000_000n,
  minOut: 1n,
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (err) {
    return isHoragonError(err) ? err.code : 'other'
  }
  return undefined
}

const programsOf = (tx: VersionedTransaction) =>
  tx.message.compiledInstructions.map(
    (ix) => tx.message.staticAccountKeys[ix.programIdIndex]?.toBase58() ?? '?',
  )

const memoTexts = (tx: VersionedTransaction) =>
  tx.message.compiledInstructions
    .filter((ix) => tx.message.staticAccountKeys[ix.programIdIndex]?.equals(MEMO_PROGRAM_ID))
    .map((ix) => Buffer.from(ix.data).toString('utf8'))

describe('agent names', () => {
  it.each(['a', 'follow-model', 'x1', '0', 'a'.repeat(32), 'fade-extreme-2', 'bots', 'fans'])(
    'takes %j',
    (name) => {
      expect(isValidAgentName(name)).toBe(true)
    },
  )

  it.each([
    ['empty', ''],
    ['upper case', 'Follow'],
    ['33 characters', 'a'.repeat(33)],
    ['a leading dash', '-a'],
    ['a trailing dash', 'a-'],
    ['a space', 'a b'],
    ['an underscore', 'a_b'],
    ['a colon', 'agent:x'],
    ['non-ASCII', 'é'],
  ])('refuses %s', (_label, name) => {
    expect(isValidAgentName(name)).toBe(false)
    expect(codeOf(() => agentMemoIx(name))).toBe('INVALID_INPUT')
  })

  it.each([
    'horagon',
    'horagon-bot',
    'horagonx',
    'bot',
    'fan',
    'team',
    'reference',
    'reference-agent',
    'official-horagon',
    'the-horagon-bot',
    'reference-agent-2',
    'referenced',
    'team-horagon',
    'teamwork',
  ])('refuses the reserved name %j', (name) => {
    expect(isReservedAgentName(name)).toBe(true)
    expect(isValidAgentName(name)).toBe(false)
    expect(codeOf(() => agentMemoIx(name))).toBe('INVALID_INPUT')
  })

  it.each(['not-team', 'my-reference', 'fans', 'bots', 'hora-gon', 'referee'])(
    'allows %j',
    (name) => {
      expect(isReservedAgentName(name)).toBe(false)
      expect(isValidAgentName(name)).toBe(true)
    },
  )

  it('reserves exactly the listed names besides the horagon, reference and team rules', () => {
    expect([...RESERVED_AGENT_NAMES].sort()).toEqual([
      'bot',
      'fan',
      'reference',
      'reference-agent',
      'team',
    ])
  })
})

describe('the agent memo', () => {
  it('is Memo v2 with no accounts and round-trips through parseAgentMemo', () => {
    const ix = agentMemoIx('follow-model')
    expect(ix.programId.equals(MEMO_PROGRAM_ID)).toBe(true)
    expect(ix.keys).toEqual([])
    expect(Buffer.from(ix.data).toString('utf8')).toBe('agent:follow-model')
    expect(parseAgentMemo(ix.programId, ix.keys.length, ix.data)).toBe('follow-model')
    const longest = agentMemoIx('z'.repeat(32))
    expect(parseAgentMemo(longest.programId, 0, longest.data)).toBe('z'.repeat(32))
  })

  it.each([
    ['the bot memo', MEMO_PROGRAM_ID, 0, BOT_MEMO],
    ['the prefix alone', MEMO_PROGRAM_ID, 0, AGENT_MEMO_PREFIX],
    ['upper-case prefix', MEMO_PROGRAM_ID, 0, 'AGENT:x'],
    ['a reserved name', MEMO_PROGRAM_ID, 0, 'agent:horagon-bot'],
    ['the name bot', MEMO_PROGRAM_ID, 0, 'agent:bot'],
    ['a bad name', MEMO_PROGRAM_ID, 0, 'agent:Bad'],
    ['a trailing space', MEMO_PROGRAM_ID, 0, 'agent:x '],
    ['a name too long', MEMO_PROGRAM_ID, 0, `agent:${'a'.repeat(33)}`],
    ['one account', MEMO_PROGRAM_ID, 1, 'agent:x'],
    ['the legacy Memo program', LEGACY_MEMO, 0, 'agent:x'],
    ['another program', PM_AMM_PROGRAM_ID, 0, 'agent:x'],
  ] as const)('parseAgentMemo is null for %s', (_label, program, accounts, text) => {
    expect(parseAgentMemo(program, accounts, Buffer.from(text, 'utf8'))).toBeNull()
  })

  it('parseAgentMemo is null for bytes that are not UTF-8', () => {
    const data = Buffer.concat([Buffer.from('agent:', 'utf8'), Buffer.from([0xff, 0x61])])
    expect(parseAgentMemo(MEMO_PROGRAM_ID, 0, data)).toBeNull()
  })
})

describe('buildTradeTransaction with agentName', () => {
  it('refuses an agent name without the bot memo', () => {
    const base = {
      feePayer: user,
      recentBlockhash: PublicKey.default.toBase58(),
      swap,
      createAtas: [],
      agentName: 'follow-model',
    }
    expect(codeOf(() => buildTradeTransaction(base))).toBe('INVALID_INPUT')
    expect(codeOf(() => buildTradeTransaction({ ...base, botMemo: false }))).toBe('INVALID_INPUT')
  })

  it('refuses a bad name', () => {
    expect(
      codeOf(() =>
        buildTradeTransaction({
          feePayer: user,
          recentBlockhash: PublicKey.default.toBase58(),
          swap,
          createAtas: [],
          botMemo: true,
          agentName: 'horagon',
        }),
      ),
    ).toBe('INVALID_INPUT')
  })

  it('orders compute, ATA creates, horagon:bot, agent:<name>, swap; the worst case fits', () => {
    // The worst case an agent pays for: its three ATAs missing, a priority fee, both memos and
    // the longest name.
    const userAtas = tradeAtas(swap).slice(0, 3)
    const tx = buildTradeTransaction({
      feePayer: user,
      recentBlockhash: PublicKey.default.toBase58(),
      swap,
      createAtas: userAtas,
      microLamportsPerCu: 1_000,
      botMemo: true,
      agentName: 'a'.repeat(32),
    })
    const compute = ComputeBudgetProgram.programId.toBase58()
    expect(programsOf(tx)).toEqual([
      compute,
      compute,
      ATA_PROGRAM,
      ATA_PROGRAM,
      ATA_PROGRAM,
      MEMO_PROGRAM_ID.toBase58(),
      MEMO_PROGRAM_ID.toBase58(),
      PM_AMM_PROGRAM_ID.toBase58(),
    ])
    expect(memoTexts(tx)).toEqual(['horagon:bot', `agent:${'a'.repeat(32)}`])
    expect(tx.message.header.numRequiredSignatures).toBe(1)
    expect(tx.message.staticAccountKeys[0]?.equals(user)).toBe(true)
    expect(tx.serialize().length).toBeLessThanOrEqual(MAX_TX_BYTES)
  })

  it('still fits with all five ATAs missing and both memos', () => {
    const tx = buildTradeTransaction({
      feePayer: user,
      recentBlockhash: PublicKey.default.toBase58(),
      swap,
      createAtas: tradeAtas(swap),
      microLamportsPerCu: 1_000,
      botMemo: true,
      agentName: 'a'.repeat(32),
    })
    expect(tx.serialize().length).toBeLessThanOrEqual(MAX_TX_BYTES)
  })
})

describe('outside-agent schemas', () => {
  const wallet = Keypair.generate().publicKey.toBase58()
  const tally = { swaps: 0, wallets: 0, volumeUsdc: '0' }
  const activity = {
    agent: { ...tally, wallet, cappedAt: null, capKind: null },
    fans: tally,
    others: tally,
    lastFanTradeTs: null,
    lastAgentTradeTs: null,
  }

  it('takes activity with or without outsideAgents', () => {
    expect(GameActivitySchema.safeParse(activity).success).toBe(true)
    const outsideAgents = {
      swaps: 2,
      wallets: 1,
      volumeUsdc: '50',
      agents: [{ name: 'follow-model', wallet, swaps: 2, volumeUsdc: '50', lastTs: 1 }],
    }
    expect(GameActivitySchema.parse({ ...activity, outsideAgents }).outsideAgents).toEqual(
      outsideAgents,
    )
  })

  it('names five counterparty kinds', () => {
    expect(CounterpartyKindSchema.options).toEqual([
      'fan',
      'reference-agent',
      'outside-agent',
      'team',
      'bot',
    ])
  })

  it('validates a swaps response', () => {
    const sig = '5'.repeat(88)
    const row = {
      sig,
      ixIndex: 2,
      ts: 1,
      market: wallet,
      kind: 'winner',
      direction: 'usdcToYes',
      usdc: '25',
      by: { kind: 'outside-agent', wallet, name: 'follow-model' },
    }
    expect(GameSwapsResponseSchema.safeParse({ gameId: 'nba-1', swaps: [row] }).success).toBe(true)
    expect(
      GameSwapsResponseSchema.safeParse({
        gameId: 'nba-1',
        swaps: [{ ...row, by: { ...row.by, kind: 'crowd' } }],
      }).success,
    ).toBe(false)
  })
})

describe('HoragonClient games.swaps', () => {
  it('reads /games/{id}/swaps with the limit', async () => {
    const urls: string[] = []
    const c = new HoragonClient({
      baseUrl: 'https://h.test/api/v1',
      fetch: (async (url: string) => {
        urls.push(url)
        return new Response(JSON.stringify({ gameId: 'nba-1', swaps: [] }), {
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })
    await expect(c.games.swaps('nba-1', { limit: 10 })).resolves.toEqual({
      gameId: 'nba-1',
      swaps: [],
    })
    await c.games.swaps('nba-1')
    expect(urls).toEqual([
      'https://h.test/api/v1/games/nba-1/swaps?limit=10',
      'https://h.test/api/v1/games/nba-1/swaps',
    ])
  })
})
