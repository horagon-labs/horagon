import { describe, expect, it } from 'vitest'
import type { Alerter } from '../src/alerts'
import { clutchInvariant } from '../src/ops/watchdog'
import { END, STATUS } from './chain-fixtures'
import { ClutchChain, program, RESERVE_SHARES } from './clutch-chain'

function run(chain: ClutchChain) {
  const paged: Array<[string, string]> = []
  const alerts: Alerter = { send: async (k, t) => void paged.push([k, t]) }
  return clutchInvariant(chain.connection, program, chain.attestor.publicKey, alerts).then(
    (markets) => ({ markets, paged }),
  )
}

describe('clutchInvariant (no DB, no keeper)', () => {
  it('pages for attestor shares with the Authority absent before end_ts', async () => {
    const chain = new ClutchChain(7n)
    chain.setReserve(RESERVE_SHARES)
    chain.setAuthority(null)
    const { markets, paged } = await run(chain)
    const market = chain.a.market.toBase58()
    expect(markets).toEqual([market])
    expect(paged.map(([k]) => k)).toEqual([`clutch-invariant:${market}`])
    expect(paged[0]?.[1]).toMatch(/horagon-ops clutch-withdraw/)
  })

  it('pages when the GameMarket is not open', async () => {
    const chain = new ClutchChain(7n)
    chain.setReserve(RESERVE_SHARES)
    chain.setGm(STATUS.halted)
    expect((await run(chain)).markets).toHaveLength(1)
  })

  it('stays quiet after end_ts, with the Authority present, and with no reserve', async () => {
    const after = new ClutchChain(7n)
    after.clock = END + 5
    after.setReserve(RESERVE_SHARES)
    after.setAuthority(null)
    expect((await run(after)).paged).toEqual([])

    const fine = new ClutchChain(7n)
    fine.setReserve(RESERVE_SHARES)
    expect((await run(fine)).paged).toEqual([])

    const none = new ClutchChain(7n)
    none.setAuthority(null)
    expect((await run(none)).paged).toEqual([])
  })

  it('throws when the chain cannot be read', async () => {
    const chain = new ClutchChain(7n)
    chain.readsDown = true
    await expect(run(chain)).rejects.toThrow()
  })
})
