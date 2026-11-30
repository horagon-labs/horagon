import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type DbHandle, insertTrades, listMarketTrades, walletAgentNames } from '../src'
import { createTestDb } from '../src/testing'

let h: DbHandle
beforeAll(async () => {
  h = await createTestDb()
})
beforeEach(async () => {
  await h.db.execute(sql`truncate table trades`)
})
afterAll(async () => {
  await h.close()
})

/** A trade row; without `agentName` it is a swap with no agent memo. */
const trade = (sig: string, wallet: string, minute: number, agentName?: string | null) => ({
  sig,
  ixIndex: 2,
  market: 'M1',
  wallet,
  direction: 'usdcToYes',
  usdcAmount: 1n,
  usdcDelta: -1n,
  yesDelta: 1n,
  noDelta: 0n,
  fee: 0n,
  slot: BigInt(minute),
  blockTime: new Date(Date.UTC(2026, 10, 30, 1, minute)),
  botMemo: agentName != null,
  ...(agentName === undefined ? {} : { agentName }),
})

describe('trades.agent_name (migration 0005)', () => {
  it('exists after the migrations, nullable', async () => {
    const res = (await h.db.execute(
      sql`select is_nullable, data_type from information_schema.columns where table_name = 'trades' and column_name = 'agent_name'`,
    )) as unknown as { rows: unknown[] }
    expect(res.rows).toEqual([{ is_nullable: 'YES', data_type: 'text' }])
  })

  it('stores a name or null', async () => {
    await insertTrades(h.db, [trade('A', 'W1', 1, 'follow-model'), trade('B', 'W2', 2)])
    expect((await listMarketTrades(h.db, ['M1'])).map((t) => [t.sig, t.agentName])).toEqual([
      ['A', 'follow-model'],
      ['B', null],
    ])
  })
})

describe('walletAgentNames', () => {
  it('maps each asked wallet to its newest name, skipping unnamed swaps', async () => {
    await insertTrades(h.db, [
      trade('A', 'W1', 1, 'first'),
      trade('B', 'W1', 3, 'second'),
      // A newer swap without a memo does not hide the name.
      trade('C', 'W1', 5),
      trade('D', 'W2', 2),
      trade('E', 'W3', 4, 'other'),
      trade('F', 'W4', 4, 'not-asked'),
    ])
    expect(await walletAgentNames(h.db, ['W1', 'W2', 'W3', 'W9'])).toEqual(
      new Map([
        ['W1', 'second'],
        ['W3', 'other'],
      ]),
    )
  })

  it('answers an empty list with an empty map, without a query', async () => {
    const noDb = {} as DbHandle['db']
    expect(await walletAgentNames(noDb, [])).toEqual(new Map())
  })
})
