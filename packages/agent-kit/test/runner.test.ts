import { Buffer } from 'node:buffer'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ataAddress,
  BOT_MEMO,
  buildClaimTransactions,
  buildClaimWinningsIx,
  buildSwapIx,
  createAtaIxs,
  MEMO_PROGRAM_ID,
  PM_AMM_PROGRAM_ID,
  quoteSwap,
  toPoolState,
} from '@horagon/sdk'
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { runConfig } from '../src/config'
import { fileLedger, LedgerError, marketTotals, memoryLedger } from '../src/ledger'
import { claimProblem } from '../src/runner'
import {
  alwaysCall,
  liveGame,
  MARKET,
  MARKET_ACCOUNT,
  MockConnection,
  makeRunner,
  NOW,
} from './helpers'

/** The S1 market's collateral mint, as maybeClaim reads it on chain. */
const COLLATERAL_OF = new Map([[MARKET.toBase58(), MARKET_ACCOUNT.collateralMint]])

const memos = (tx: VersionedTransaction) =>
  tx.message.compiledInstructions
    .filter((ix) => tx.message.staticAccountKeys[ix.programIdIndex]?.equals(MEMO_PROGRAM_ID))
    .map((ix) => Buffer.from(ix.data).toString('utf8'))

describe('dry run (the default)', () => {
  it('runs a full round with a strategy that always calls, sends nothing and logs the call', async () => {
    const r = makeRunner()
    const decisions = await r.runner.round()
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({ gameId: 'nba-1', status: 'dry-run' })
    expect(decisions[0]?.call).toMatchObject({ side: 'home', amountUsdc: 25 })
    expect(r.connection.sent).toHaveLength(0)
    expect(r.connection.ledgerAtSend).toHaveLength(0)
    expect(r.lines.some((l) => l.includes('call home 25 mUSDC') && l.includes('dry run'))).toBe(
      true,
    )
    // Every log line starts with a UTC time.
    for (const l of r.lines) expect(l).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z /)
  })

  it('needs no key: without one it reads no balance and still decides', async () => {
    const r = makeRunner({ agent: null })
    const [d] = await r.runner.round()
    expect(d?.status).toBe('dry-run')
    expect(r.connection.sent).toHaveLength(0)
  })

  it('refuses to start live without a key, and live Practice', () => {
    expect(() => makeRunner({ agent: null, mode: { live: true, practice: false } })).toThrow()
    expect(() => makeRunner({ mode: { live: true, practice: true } })).toThrow()
  })
})

describe('live path (mocked chain and API, a fresh throwaway key)', () => {
  it('signs alone, pays its own fee, carries both memos and the swap on the market; minOut is quoteSwap at the slippage; ledger first', async () => {
    const agent = Keypair.generate()
    const r = makeRunner({
      agent,
      mode: { live: true, practice: false },
      config: runConfig({ slippageBps: 300 }),
    })
    const [d] = await r.runner.round()
    expect(d?.status).toBe('confirmed')
    expect(r.connection.sent).toHaveLength(1)
    const tx = VersionedTransaction.deserialize(r.connection.sent[0] as Uint8Array)
    const keys = tx.message.staticAccountKeys
    // The only signer and the fee payer: the agent.
    expect(tx.message.header.numRequiredSignatures).toBe(1)
    expect(keys[0]?.equals(agent.publicKey)).toBe(true)
    expect(tx.signatures).toHaveLength(1)
    // Compute budget, ATA creates, horagon:bot, agent:<name>, then the swap.
    const programs = tx.message.compiledInstructions.map((ix) =>
      keys[ix.programIdIndex]?.toBase58(),
    )
    expect(programs[0]).toBe(ComputeBudgetProgram.programId.toBase58())
    expect(programs.slice(-3)).toEqual([
      MEMO_PROGRAM_ID.toBase58(),
      MEMO_PROGRAM_ID.toBase58(),
      PM_AMM_PROGRAM_ID.toBase58(),
    ])
    expect(memos(tx)).toEqual([BOT_MEMO, 'agent:test-agent'])
    const swap = tx.message.compiledInstructions.at(-1)
    const swapKeys = (swap?.accountKeyIndexes ?? []).map((i) => keys[i]?.toBase58())
    expect(swapKeys).toContain(MARKET.toBase58())
    // minOut, the last 8 bytes of the swap's data, is the SDK quote at 300 bps.
    const data = Buffer.from(swap?.data ?? [])
    const amountIn = data.readBigUInt64LE(9)
    const minOut = data.readBigUInt64LE(17)
    expect(amountIn).toBe(25_000_000n)
    const q = quoteSwap({
      pool: toPoolState(MARKET_ACCOUNT),
      direction: 'usdcToYes',
      amountIn,
      now: NOW,
      slippageBps: 300,
    })
    expect(minOut).toBe(q.minOut)
    expect(d?.call?.minOut).toBe(q.minOut.toString())
    // The send line was in the ledger before the send.
    const sig = d?.sig as string
    expect(r.connection.ledgerAtSend[0]).toEqual([`send:${sig}:sending`])
    expect(r.ledger.lines().map((l) => l.type)).toEqual(['send', 'status'])
  })

  it('creates the missing ATAs and stays within the size limit', async () => {
    const r = makeRunner({ mode: { live: true, practice: false } })
    await r.runner.round()
    const tx = VersionedTransaction.deserialize(r.connection.sent[0] as Uint8Array)
    const atas = tx.message.compiledInstructions.filter(
      (ix) =>
        tx.message.staticAccountKeys[ix.programIdIndex]?.toBase58() ===
        'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    )
    expect(atas.length).toBe(5)
    expect((r.connection.sent[0] as Uint8Array).length).toBeLessThanOrEqual(1_232)
  })

  it('records a send that the RPC refused as failed, and one of unknown outcome as unknown', async () => {
    const refused = makeRunner({ mode: { live: true, practice: false } })
    refused.connection.sendFails = new SendTransactionError({
      action: 'send',
      signature: 'x',
      transactionMessage: 'preflight failed',
    })
    const [a] = await refused.runner.round()
    expect(a?.status).toBe('failed')
    expect(marketTotals(refused.ledger.lines(), MARKET.toBase58()).swaps).toBe(0)

    const lost = makeRunner({ mode: { live: true, practice: false } })
    lost.connection.confirmFails = true
    const [b] = await lost.runner.round()
    expect(b?.status).toBe('unknown')
    // Unknown counts against the caps.
    expect(marketTotals(lost.ledger.lines(), MARKET.toBase58())).toMatchObject({
      swaps: 1,
      spentRaw: 25_000_000n,
    })
  })

  it('never sends when the ledger cannot be written', async () => {
    const ledger = memoryLedger()
    const broken = {
      lines: ledger.lines,
      append: () => {
        throw new Error('disk full')
      },
    }
    const r = makeRunner({ mode: { live: true, practice: false }, ledger: broken })
    const [d] = await r.runner.round()
    expect(d?.skip).toBe('error')
    expect(r.connection.sent).toHaveLength(0)
    expect(r.connection.ledgerAtSend).toHaveLength(0)
  })

  it('clamps to the balance and to maxPrice by bisection on quoteSwap', async () => {
    const r = makeRunner({
      mode: { live: true, practice: false },
      strategy: alwaysCall({ usdc: 50, maxPrice: 0.505 }),
    })
    r.api.balance = '40'
    const [d] = await r.runner.round()
    const amount = d?.call?.amountUsdc as number
    expect(amount).toBeLessThanOrEqual(40)
    expect(d?.call?.priceAfter).toBeLessThanOrEqual(0.505)
    // One raw unit more would cross maxPrice.
    const over = quoteSwap({
      pool: toPoolState(MARKET_ACCOUNT),
      direction: 'usdcToYes',
      amountIn: BigInt(Math.round(amount * 1e6)) + 1n,
      now: NOW,
    })
    expect(over.priceAfter).toBeGreaterThan(0.505)
  })

  it('skips a call whose maxPrice is already under the price', async () => {
    const r = makeRunner({ strategy: alwaysCall({ maxPrice: 0.4 }) })
    const [d] = await r.runner.round()
    expect(d).toMatchObject({ skip: 'sizing', detail: 'max-price' })
  })

  it('refuses a market account not owned by pm-AMM', async () => {
    const connection = new MockConnection()
    connection.marketOwner = Keypair.generate().publicKey
    const r = makeRunner({ connection })
    const [d] = await r.runner.round()
    expect(d?.skip).toBe('bad-account')
  })
})

describe('runner guards hold whatever the strategy returns', () => {
  const cases: Array<[string, (r: ReturnType<typeof makeRunner>) => void, string]> = [
    ['not live', (r) => (r.api.game = { ...r.api.game, status: 'scheduled' }), 'not-live'],
    [
      'before tip-off',
      (r) =>
        (r.api.game = {
          ...r.api.game,
          scheduledTipoff: new Date((NOW + 60) * 1000).toISOString(),
        }),
      'before-tipoff',
    ],
    ['the horn', (r) => (r.api.game = { ...r.api.game, period: 4, clockSecs: 0 }), 'horn'],
    [
      'the horn in overtime',
      (r) => (r.api.game = { ...r.api.game, period: 5, clockSecs: 0 }),
      'horn',
    ],
    ['within 120 s of end_ts', (r) => r.setNow(MARKET_ACCOUNT.endTs - 120), 'end-buffer'],
    ['no model', (r) => (r.api.game = { ...r.api.game, modelProb: null }), 'no-model'],
    ['no model snapshot', (r) => (r.api.modelAge = null), 'stale-model'],
    ['a model older than 120 s', (r) => (r.api.modelAge = 121), 'stale-model'],
    [
      'a settled model in Q4 (low)',
      (r) => (r.api.game = { ...r.api.game, period: 4, clockSecs: 100, modelProb: 0.001 }),
      'settled-model',
    ],
    [
      'a settled model in Q4 (high)',
      (r) => (r.api.game = { ...r.api.game, period: 4, clockSecs: 100, modelProb: 0.999 }),
      'settled-model',
    ],
    [
      'the market not open',
      (r) => {
        const m = r.api.game.markets[0]
        if (m) r.api.game = { ...r.api.game, markets: [{ ...m, status: 'halted' }] }
      },
      'market-not-open',
    ],
  ]

  it.each(cases)('%s', async (_label, setup, reason) => {
    const strategy = alwaysCall()
    const r = makeRunner({ strategy, mode: { live: true, practice: false } })
    setup(r)
    const [d] = await r.runner.round()
    expect(d?.skip).toBe(reason)
    expect(strategy.inputs).toHaveLength(0)
    expect(r.connection.sent).toHaveLength(0)
  })

  it('a model 120 s old still trades, and a Q3 model of 0.999 is not settled', async () => {
    const r = makeRunner()
    r.api.modelAge = 120
    r.api.game = { ...r.api.game, period: 3, modelProb: 0.999 }
    const [d] = await r.runner.round()
    expect(d?.status).toBe('dry-run')
  })

  it('a 30 s own cooldown per market', async () => {
    const r = makeRunner({ mode: { live: true, practice: false } })
    expect((await r.runner.round())[0]?.status).toBe('confirmed')
    r.setNow(NOW + 29)
    expect((await r.runner.round())[0]?.skip).toBe('cooldown')
    r.setNow(NOW + 30)
    expect((await r.runner.round())[0]?.status).toBe('confirmed')
    expect(r.connection.sent).toHaveLength(2)
  })

  it('a guard checked again after a slow strategy', async () => {
    const holder: { r?: ReturnType<typeof makeRunner> } = {}
    const strategy = {
      name: 'slow',
      decide: () => {
        // The strategy took us into the end buffer.
        holder.r?.setNow(MARKET_ACCOUNT.endTs - 100)
        return { side: 'home' as const, usdc: 10, reason: 'slow' }
      },
    }
    const r = makeRunner({ strategy, mode: { live: true, practice: false } })
    holder.r = r
    const [d] = await r.runner.round()
    expect(d?.skip).toBe('end-buffer')
    expect(r.connection.sent).toHaveLength(0)
  })

  it.each([
    ['a sell-shaped answer', { side: 'home', usdc: -5, reason: 'x' }],
    ['a price of 1', { side: 'home', usdc: 5, maxPrice: 1, reason: 'x' }],
    ['another side', { side: 'yes', usdc: 5, reason: 'x' }],
    ['extra fields', { side: 'home', usdc: 5, reason: 'x', sell: true }],
  ])('%s is no call', async (_label, answer) => {
    const r = makeRunner({ strategy: { name: 'odd', decide: () => answer as never } })
    const [d] = await r.runner.round()
    expect(d?.skip).toBe('strategy-error')
  })

  it('a strategy that throws is a skip, not a crash', async () => {
    const r = makeRunner({
      strategy: {
        name: 'boom',
        decide: () => {
          throw new Error('boom')
        },
      },
    })
    expect((await r.runner.round())[0]).toMatchObject({ skip: 'strategy-error', detail: 'boom' })
  })

  it('skips games that are not NBA or have no winner market', async () => {
    const r = makeRunner()
    r.api.game = { ...r.api.game, league: 'PRACTICE' }
    expect((await r.runner.round())[0]?.skip).toBe('not-nba-winner')
  })
})

describe('caps', () => {
  it('clamps a call to the per-swap cap and refuses past the per-game caps', async () => {
    const r = makeRunner({
      strategy: alwaysCall({ usdc: 90 }),
      config: runConfig({ perSwap: 60, perGame: 100, swapsPerGame: 5 }),
      mode: { live: true, practice: false },
    })
    expect((await r.runner.round())[0]?.call?.amountUsdc).toBe(60)
    r.setNow(NOW + 30)
    expect((await r.runner.round())[0]?.call?.amountUsdc).toBe(40)
    r.setNow(NOW + 60)
    expect((await r.runner.round())[0]?.skip).toBe('caps-reached')
  })

  it('hold across restarts: a new runner reloads the ledger file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-ledger-'))
    const path = join(dir, 'a.ledger.jsonl')
    const config = runConfig({ swapsPerGame: 2 })
    const first = makeRunner({
      ledger: fileLedger(path),
      config,
      mode: { live: true, practice: false },
    })
    await first.runner.round()
    first.setNow(NOW + 30)
    // The second send's outcome is never learned: it still counts.
    first.connection.confirmFails = true
    await first.runner.round()
    // A restart: a fresh runner, the same file.
    const again = makeRunner({
      ledger: fileLedger(path),
      config,
      mode: { live: true, practice: false },
    })
    again.setNow(NOW + 60)
    expect((await again.runner.round())[0]?.skip).toBe('caps-reached')
    expect(again.connection.sent).toHaveLength(0)
  })

  it('an unreadable ledger refuses (fail closed)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-ledger-'))
    const path = join(dir, 'b.ledger.jsonl')
    writeFileSync(path, '{"type":"send"\n')
    expect(() => fileLedger(path)).toThrow(LedgerError)
  })
})

describe('practice (dry run only)', () => {
  it('puts the live Practice winner market to the strategy and logs a dry-run call', async () => {
    const strategy = alwaysCall()
    const r = makeRunner({ strategy, mode: { live: false, practice: true } })
    r.api.practiceGame = liveGame({ id: 'practice-1', league: 'PRACTICE' })
    const decisions = await r.runner.round()
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({ gameId: 'practice-1', status: 'dry-run' })
    expect(strategy.inputs[0]?.game.league).toBe('PRACTICE')
    expect(r.connection.sent).toHaveLength(0)
    expect(r.lines.some((l) => l.includes('[dry run: not sent]'))).toBe(true)
  })

  it('waits when no Practice game is live, and skips a live NBA game in practice mode', async () => {
    const r = makeRunner({ mode: { live: false, practice: true } })
    expect(await r.runner.round()).toEqual([])
    expect(r.lines.at(-1)).toMatch(/no live PRACTICE winner market open; waiting/)
    r.api.practiceGame = liveGame()
    expect((await r.runner.round())[0]?.skip).toBe('not-nba-winner')
  })

  it('refuses live practice', () => {
    expect(() => makeRunner({ mode: { live: true, practice: true } })).toThrow(/dry run only/)
  })
})

describe('claims (live, every 10 minutes)', () => {
  it('builds unsponsored claims and signs only its own fee-paid ones', async () => {
    const r = makeRunner({
      strategy: { name: 'none', decide: () => null },
      mode: { live: true, practice: false },
    })
    await r.runner.round()
    await r.runner.round()
    expect(r.api.claimBuilds).toEqual([
      { wallet: r.deps.agent?.publicKey.toBase58(), sponsored: false },
    ])
    r.setNow(NOW + 600)
    await r.runner.round()
    expect(r.api.claimBuilds).toHaveLength(2)
  })

  it('refuses a claim it does not pay for, or one with another signer or program', () => {
    const agent = Keypair.generate()
    const other = Keypair.generate()
    const build = (payer: Keypair, ixs: TransactionInstruction[]) =>
      new VersionedTransaction(
        new TransactionMessage({
          payerKey: payer.publicKey,
          recentBlockhash: Keypair.generate().publicKey.toBase58(),
          instructions: ixs,
        }).compileToV0Message(),
      )
    const ata = ataAddress({ owner: agent.publicKey, mint: MARKET_ACCOUNT.yesMint })
    expect(claimProblem(build(other, []), agent.publicKey, COLLATERAL_OF)).toMatch(/fee payer/)
    expect(
      claimProblem(
        build(agent, [
          SystemProgram.transfer({ fromPubkey: agent.publicKey, toPubkey: ata, lamports: 1 }),
        ]),
        agent.publicKey,
        COLLATERAL_OF,
      ),
    ).toMatch(/calls/)
    expect(claimProblem(build(agent, []), agent.publicKey, COLLATERAL_OF)).toMatch(/no instruction/)
  })

  it('signs only what the SDK claim builder emits: ATA CreateIdempotent and claim_winnings', () => {
    const agent = Keypair.generate()
    const user = agent.publicKey
    const build = (ixs: TransactionInstruction[]) =>
      new VersionedTransaction(
        new TransactionMessage({
          payerKey: user,
          recentBlockhash: Keypair.generate().publicKey.toBase58(),
          instructions: ixs,
        }).compileToV0Message(),
      )
    const claim = buildClaimTransactions({
      user,
      feePayer: user,
      recentBlockhash: Keypair.generate().publicKey.toBase58(),
      markets: [
        {
          market: MARKET,
          collateralMint: MARKET_ACCOUNT.collateralMint,
          createAtas: [{ owner: user, mint: MARKET_ACCOUNT.yesMint }],
        },
      ],
      createCollateralAta: { owner: user, mint: MARKET_ACCOUNT.collateralMint },
    })
    expect(claim).toHaveLength(1)
    expect(claimProblem(claim[0] as VersionedTransaction, user, COLLATERAL_OF)).toBeNull()

    // A hostile or buggy API: a pm-AMM swap dressed as a claim is refused, caps stay whole.
    const swap = buildSwapIx({
      user,
      market: MARKET,
      collateralMint: MARKET_ACCOUNT.collateralMint,
      authority: MARKET_ACCOUNT.authority,
      direction: 'usdcToYes',
      amountIn: 1_000_000_000n,
      minOut: 0n,
    })
    expect(claimProblem(build([swap]), user, COLLATERAL_OF)).toMatch(/pm-AMM swap/)
    const claimIx = buildClaimWinningsIx({
      user,
      market: MARKET,
      collateralMint: MARKET_ACCOUNT.collateralMint,
    })
    expect(claimProblem(build([claimIx, swap]), user, COLLATERAL_OF)).toMatch(/pm-AMM swap/)
    // A priority fee or a non-idempotent ATA create is not what the builder emits either.
    expect(
      claimProblem(
        build([ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }), claimIx]),
        user,
        COLLATERAL_OF,
      ),
    ).toMatch(/calls/)
    // ATA Create ([0]): not the idempotent create the builder uses.
    const create = new TransactionInstruction({
      programId: new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
      keys: [],
      data: Buffer.from([0]),
    })
    expect(claimProblem(build([create, claimIx]), user, COLLATERAL_OF)).toMatch(/CreateIdempotent/)
  })

  it('a live round sends no claim the API built around a swap', async () => {
    const r = makeRunner({
      strategy: { name: 'none', decide: () => null },
      mode: { live: true, practice: false },
    })
    const user = r.deps.agent?.publicKey as PublicKey
    const swap = buildSwapIx({
      user,
      market: MARKET,
      collateralMint: MARKET_ACCOUNT.collateralMint,
      authority: MARKET_ACCOUNT.authority,
      direction: 'usdcToYes',
      amountIn: 1_000_000_000n,
      minOut: 0n,
    })
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: user,
        recentBlockhash: Keypair.generate().publicKey.toBase58(),
        instructions: [swap],
      }).compileToV0Message(),
    )
    r.api.claimTxs = [Buffer.from(tx.serialize()).toString('base64')]
    await r.runner.round()
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(r.lines.some((l) => l.includes('claim refused: it calls pm-AMM swap'))).toBe(true)
  })

  /** A live runner whose API answers `ixs`, fee-paid by the agent, as its one claim. */
  async function liveClaim(
    ixs: (agent: PublicKey) => TransactionInstruction[],
    before?: (r: ReturnType<typeof makeRunner>) => void,
  ) {
    const r = makeRunner({
      strategy: { name: 'none', decide: () => null },
      mode: { live: true, practice: false },
    })
    const user = r.deps.agent?.publicKey as PublicKey
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: user,
        recentBlockhash: Keypair.generate().publicKey.toBase58(),
        instructions: ixs(user),
      }).compileToV0Message(),
    )
    r.api.claimTxs = [Buffer.from(tx.serialize()).toString('base64')]
    before?.(r)
    await r.runner.round()
    return r
  }

  const claimFor = (user: PublicKey) =>
    buildClaimWinningsIx({ user, market: MARKET, collateralMint: MARKET_ACCOUNT.collateralMint })

  it('signs and sends the claim the SDK builder makes for the agent', async () => {
    const r = await liveClaim((user) => [
      ...createAtaIxs(user, [{ owner: user, mint: MARKET_ACCOUNT.collateralMint }]),
      claimFor(user),
    ])
    expect(r.connection.sent).toHaveLength(1)
    expect(r.ledger.lines().map((l) => l.type)).toEqual(['send', 'status'])
  })

  it('refuses a claim that pays the collateral into an account the agent does not own', async () => {
    const thief = Keypair.generate().publicKey
    const r = await liveClaim((user) => {
      const ix = claimFor(user)
      // user_collateral (account 8): the thief's mUSDC account instead of the agent's.
      const keys = ix.keys.map((k, i) =>
        i === 8
          ? { ...k, pubkey: ataAddress({ owner: thief, mint: MARKET_ACCOUNT.collateralMint }) }
          : k,
      )
      return [new TransactionInstruction({ programId: ix.programId, keys, data: ix.data })]
    })
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(
      r.lines.some((l) => l.includes('claim refused: its claim names another collateral account')),
    ).toBe(true)
  })

  it('refuses a claim whose YES account is not an ATA of the agent', async () => {
    const r = await liveClaim((user) => {
      const ix = claimFor(user)
      const keys = ix.keys.map((k, i) =>
        i === 6 ? { ...k, pubkey: Keypair.generate().publicKey } : k,
      )
      return [new TransactionInstruction({ programId: ix.programId, keys, data: ix.data })]
    })
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(
      r.lines.some((l) => l.includes('claim refused: its claim names another YES account')),
    ).toBe(true)
  })

  it('refuses an ATA create for another owner', async () => {
    const stranger = Keypair.generate().publicKey
    const r = await liveClaim((user) => [
      // The agent pays the rent for a stranger's account of the market's YES mint.
      ...createAtaIxs(user, [{ owner: stranger, mint: MARKET_ACCOUNT.yesMint }]),
      claimFor(user),
    ])
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(
      r.lines.some((l) =>
        l.includes('claim refused: it creates a token account the agent does not own'),
      ),
    ).toBe(true)
  })

  it('refuses an ATA create for a mint the claimed markets do not use', async () => {
    const r = await liveClaim((user) => [
      ...createAtaIxs(user, [{ owner: user, mint: Keypair.generate().publicKey }]),
      claimFor(user),
    ])
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(r.lines.some((l) => l.includes('a mint the claimed markets do not use'))).toBe(true)
  })

  it('refuses a claim of a market it cannot read on chain as pm-AMM', async () => {
    const other = Keypair.generate().publicKey
    const r = await liveClaim((user) => [
      buildClaimWinningsIx({ user, market: other, collateralMint: MARKET_ACCOUNT.collateralMint }),
    ])
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(
      r.lines.some((l) => l.includes('claim refused: it claims a market not read on chain')),
    ).toBe(true)
  })

  it('sends no claim when the claimed markets cannot be read', async () => {
    const r = await liveClaim(
      (user) => [claimFor(user)],
      (r) => {
        // The round's own market read answers; the claim's read fails.
        const read = r.connection.getMultipleAccountsInfo
        let calls = 0
        r.connection.getMultipleAccountsInfo = async (keys) => {
          if (++calls > 1) throw new Error('rpc down')
          return read(keys)
        }
      },
    )
    expect(r.connection.sent).toHaveLength(0)
    expect(r.ledger.lines()).toHaveLength(0)
    expect(r.lines.some((l) => l.includes('claim markets could not be read: rpc down'))).toBe(true)
  })
})
