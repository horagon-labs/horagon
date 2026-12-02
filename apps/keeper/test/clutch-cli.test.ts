import { type DbHandle, getClutch, listOps, reserveClutch } from '@horagon/db'
import { createTestDb } from '@horagon/db/testing'
import { lpInstructionName } from '@horagon/sdk'
import { Keypair, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readSnapshot } from '../src/clutch/chain'
import { DEFAULT_CLUTCH_SETTINGS } from '../src/clutch/config'
import {
  cliHalt,
  cliHaltPlan,
  clutchDryRunLines,
  marketIdOnChain,
  noReserveLine,
  type OpsDeps,
  opsWithdraw,
  reserveStatusLine,
  withdrawLine,
} from '../src/clutch/ops'
import { ProgramFailure } from '../src/executor'
import { ID, seedGame, seedMarket } from './chain-fixtures'
import { ClutchChain, MUSDC, program, RESERVE_SHARES } from './clutch-chain'

let h: DbHandle
let chain: ClutchChain
let marketId: bigint
let market: string
let printed: string[]
const guardian = Keypair.generate()

const deps = (db: OpsDeps['db'] = h.db): OpsDeps => ({
  connection: chain.connection,
  program,
  sender: chain.sender,
  db,
  print: (l) => void printed.push(l),
})

beforeEach(async () => {
  h = await createTestDb()
  await seedGame(h.db)
  marketId = await seedMarket(h.db, 'open')
  chain = new ClutchChain(marketId)
  market = program.addresses(marketId).market.toBase58()
  printed = []
})
afterEach(async () => {
  await h.close()
})

async function withRow() {
  await reserveClutch(h.db, {
    market,
    gameId: ID,
    state: 'active',
    lpWallet: chain.attestor.publicKey.toBase58(),
    period: 4,
    clockSecs: 192,
    homeScore: 99,
    awayScore: 101,
    amount: 1_000n * MUSDC,
    shares: RESERVE_SHARES.toString(),
    lpSeenSlot: BigInt(chain.slot),
    depositedAt: new Date(),
  })
}

const ixNames = () =>
  (chain.sent[0]?.spec.instructions ?? []).map((ix) =>
    ix.programId.equals(program.programId) ? 'horagon' : (lpInstructionName(ix) ?? 'other'),
  )

describe('cliHaltPlan', () => {
  const owner = Keypair.generate()
  const present = { kind: 'present' as const, shares: 5n, slot: 1 }
  it('bundles only with shares and the owning key', () => {
    expect(cliHaltPlan(present, owner.publicKey, owner)).toMatchObject({ kind: 'bundle' })
    expect(cliHaltPlan(present, owner.publicKey, Keypair.generate())).toEqual({
      kind: 'plain',
      why: 'no-key',
    })
    expect(cliHaltPlan(present, owner.publicKey, null)).toEqual({ kind: 'plain', why: 'no-key' })
    expect(cliHaltPlan({ kind: 'absent', slot: 1 }, owner.publicKey, owner)).toEqual({
      kind: 'plain',
      why: 'none',
    })
    expect(cliHaltPlan(null, owner.publicKey, owner)).toEqual({ kind: 'plain', why: 'unread' })
    expect(cliHaltPlan(present, null, owner)).toEqual({ kind: 'plain', why: 'unread' })
  })
})

describe('cliHalt (H3)', () => {
  it('with the attestor key: one bundle signed by guardian + attestor, the row withdrawn by cli', async () => {
    await withRow()
    chain.setReserve(RESERVE_SHARES)
    const out = await cliHalt(deps(), {
      gameId: ID,
      marketId,
      guardian,
      attestor: chain.attestor,
      attestorPubkey: null,
    })
    expect(out.bundled).toBe(true)
    expect(chain.sent).toHaveLength(1)
    expect(chain.sent[0]?.spec.signers).toEqual([chain.attestor])
    expect(ixNames()[0]).toBe('withdraw_liquidity')
    expect(ixNames().at(-1)).toBe('horagon')
    // The serialized bundle fits for two signers.
    const msg = new TransactionMessage({
      payerKey: guardian.publicKey,
      recentBlockhash: Keypair.generate().publicKey.toBase58(),
      instructions: chain.sent[0]?.spec.instructions ?? [],
    }).compileToV0Message()
    const tx = new VersionedTransaction(msg)
    tx.sign([guardian, chain.attestor])
    expect(tx.serialize().length).toBeLessThanOrEqual(1_232)
    expect(await getClutch(h.db, market)).toMatchObject({ state: 'withdrawn', withdrawPath: 'cli' })
    expect(printed).toEqual([])
  })

  it('without the key: a plain halt, the clutch-withdraw line and the ops line; never refused', async () => {
    await withRow()
    chain.setReserve(RESERVE_SHARES)
    const out = await cliHalt(deps(), {
      gameId: ID,
      marketId,
      guardian,
      attestor: null,
      attestorPubkey: null,
    })
    expect(out.bundled).toBe(false)
    expect(chain.labels).toEqual([`halt ${ID} (guardian)`])
    expect(ixNames()).not.toContain('withdraw_liquidity')
    expect(chain.sent[0]?.spec.signers).toBeUndefined()
    expect(printed).toEqual([withdrawLine(ID)])
    expect(withdrawLine(ID)).toBe(
      `Team liquidity is still in ${ID}. Withdraw it now: horagon-ops clutch-withdraw ${ID} (needs ATTESTOR_KEYPAIR).`,
    )
    const ops = (await listOps(h.db, 20)).filter((e) => e.action === 'clutch-unbundled')
    expect(ops).toHaveLength(1)
    expect((await getClutch(h.db, market))?.state).toBe('active')
  })

  it('without a row, reads the configured attestor; no reserve: exactly the plain halt, no lines', async () => {
    const out = await cliHalt(deps(), {
      gameId: ID,
      marketId,
      guardian,
      attestor: chain.attestor,
      attestorPubkey: chain.attestor.publicKey,
    })
    expect(out.bundled).toBe(false)
    expect(chain.sent[0]?.spec.instructions).toEqual(
      program.ix.halt({ signer: guardian.publicKey, marketId }, guardian.publicKey),
    )
    expect(printed).toEqual([])
  })

  it('a failed bundle halts plain and prints the clutch-withdraw line', async () => {
    chain.setReserve(RESERVE_SHARES)
    chain.fail = (spec) =>
      spec.signers
        ? new ProgramFailure(spec.label, 'runtime', null, 'ComputationalBudgetExceeded', [])
        : undefined
    const out = await cliHalt(deps(null), {
      gameId: ID,
      marketId,
      guardian,
      attestor: chain.attestor,
      attestorPubkey: chain.attestor.publicKey,
    })
    expect(out.bundled).toBe(false)
    expect(chain.sent).toHaveLength(2)
    expect(chain.sent[1]?.spec.signers).toBeUndefined()
    expect(printed).toContain(withdrawLine(ID))
  })

  it('an unreadable reserve still halts, and says to check it', async () => {
    const out = await cliHalt(deps(null), {
      gameId: ID,
      marketId,
      guardian,
      attestor: null,
      attestorPubkey: null,
    })
    expect(out.bundled).toBe(false)
    expect(chain.sent).toHaveLength(1)
    expect(printed[0]).toMatch(/could not be read/)
  })
})

describe('opsWithdraw (clutch-withdraw)', () => {
  it('withdraws every share with the ATAs and marks the row ops; idempotent after', async () => {
    await withRow()
    chain.setReserve(RESERVE_SHARES)
    const res = await opsWithdraw(deps(), { gameId: ID, marketId, attestor: chain.attestor })
    expect(res?.signature).toBe('sig1')
    expect(ixNames()).toEqual(['other', 'other', 'withdraw_liquidity'])
    expect(await getClutch(h.db, market)).toMatchObject({
      state: 'withdrawn',
      withdrawPath: 'ops',
      withdrawSig: 'sig1',
    })
    printed = []
    expect(await opsWithdraw(deps(), { gameId: ID, marketId, attestor: chain.attestor })).toBeNull()
    expect(printed).toEqual([noReserveLine(ID)])
    expect(chain.sent).toHaveLength(1)
  })

  it('works with the DB down, finding the market id on chain', async () => {
    chain.setReserve(RESERVE_SHARES)
    const id = await marketIdOnChain(deps(null), program.addresses(marketId).market)
    expect(id).toBe(marketId)
    const res = await opsWithdraw(deps(null), {
      gameId: ID,
      marketId: id,
      attestor: chain.attestor,
    })
    expect(res?.signature).toBe('sig1')
    expect(printed[0]).toMatch(/withdrawn/)
  })
})

describe('reserveStatusLine', () => {
  it('prints the chain shares and the row state', () => {
    expect(reserveStatusLine({ kind: 'present', shares: 7n, slot: 1 }, null)).toBe('reserve:7')
    expect(reserveStatusLine({ kind: 'absent', slot: 1 }, null)).toBe('reserve:none')
    expect(reserveStatusLine(null, null)).toBe('reserve:unread')
  })
})

describe('clutchDryRunLines (clutch-check)', () => {
  it('says why the detector would not fire and what a halt would carry; sends nothing', async () => {
    chain.setReserve(RESERVE_SHARES)
    const snap = await readSnapshot(
      chain.connection,
      program,
      chain.attestor.publicKey,
      [marketId],
      {
        withGameMarket: true,
      },
    )
    const view = snap.markets.get(market)
    if (!view) throw new Error('no view')
    const game = {
      league: 'NBA',
      status: 'live',
      period: 4,
      clockSecs: 192,
      homeScore: 99,
      awayScore: 101,
      feedUpdatedAt: new Date(snap.chainTime * 1000),
    }
    const lines = clutchDryRunLines({
      game,
      view,
      chainTime: snap.chainTime,
      now: snap.chainTime,
      settings: DEFAULT_CLUTCH_SETTINGS,
      enabled: true,
      row: null,
      owner: chain.attestor.publicKey,
    })
    expect(lines[0]).toMatch(/^detector: would fire \(Q4 192s, 101-99/)
    expect(lines[1]).toBe(`halt now: bundle withdraw of ${RESERVE_SHARES} shares`)
    expect(lines.at(-1)).toBe('dry run: nothing was sent')
    const off = clutchDryRunLines({
      game,
      view,
      chainTime: snap.chainTime,
      now: snap.chainTime,
      settings: DEFAULT_CLUTCH_SETTINGS,
      enabled: false,
      row: null,
      owner: chain.attestor.publicKey,
    })
    expect(off[0]).toBe('detector: would not fire (off)')
    expect(chain.sent).toEqual([])
  })
})
