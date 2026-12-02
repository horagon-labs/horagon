import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { lEffective, priceFromReserves, reservesFromPrice } from '../../src/math/curve'
import { depthOf, withDeposit } from '../../src/math/depth'
import { effectiveTime, type PoolState, rescaleReserves } from '../../src/math/rescale'
import { decodeMarket, toPoolState } from '../../src/pm-amm/market'

const FIXTURE = new URL('../fixtures/s1-swaps.json', import.meta.url)
const { swaps } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  swaps: Array<{ now: number; marketDataBase64: string }>
}
const first = swaps[0]
if (!first) throw new Error('no S1 swap')
const pool = toPoolState(decodeMarket(Buffer.from(first.marketDataBase64, 'base64')))
const now = first.now
const THOUSAND = 1_000_000_000n

function priceAt(p: PoolState, t: number): number {
  const at = effectiveTime(t, p.lastAccrualTs)
  const r = rescaleReserves(p, at)
  return priceFromReserves(r.x, r.y, lEffective(p.lZero, p.endTs - at))
}

/** A pool like S1's at a chosen price, with L_eff as at `now`. */
function poolAtPrice(price: number): PoolState {
  const remaining = pool.endTs - now
  const lEff = lEffective(pool.lZero, remaining)
  const r = reservesFromPrice(price, lEff)
  return { ...pool, reserveYes: r.x, reserveNo: r.y, lastAccrualTs: now }
}

describe('depthOf and withDeposit on the S1 pool', () => {
  it('a deposit lowers the impact of the probe', () => {
    const before = depthOf(pool, now)
    const deeper = withDeposit(pool, THOUSAND, now)
    expect(before).not.toBeNull()
    expect(deeper).not.toBeNull()
    const after = depthOf(deeper as PoolState, now)
    expect(after).not.toBeNull()
    expect(after?.impactBps).toBeLessThan(before?.impactBps as number)
    expect(after?.lEff).toBeGreaterThan(before?.lEff as number)
    expect(before?.impactBps).toBe(Math.max(before?.impactYesBps ?? 0, before?.impactNoBps ?? 0))
  })

  it('does not move the price', () => {
    const deeper = withDeposit(pool, THOUSAND, now) as PoolState
    expect(Math.abs(priceAt(deeper, now) - priceAt(pool, now))).toBeLessThan(1e-9)
  })

  it('the impact scales about as 1 / L_eff', () => {
    const before = depthOf(pool, now) as NonNullable<ReturnType<typeof depthOf>>
    const deeper = withDeposit(pool, THOUSAND, now) as PoolState
    const after = depthOf(deeper, now) as NonNullable<ReturnType<typeof depthOf>>
    const ratio = before.lEff / after.lEff
    const impactRatio = after.impactYesBps / before.impactYesBps
    expect(impactRatio).toBeGreaterThan(ratio * 0.8)
    expect(impactRatio).toBeLessThan(ratio * 1.25)
  })

  it('is null on a halted, resolved or expired pool; withDeposit is null on an empty one', () => {
    const empty = { ...pool, hasLiquidity: false }
    expect(depthOf(empty, now)).toBeNull()
    expect(depthOf({ ...pool, resolved: true }, now)).toBeNull()
    expect(depthOf(pool, pool.endTs + 1)).toBeNull()
    expect(withDeposit(empty, THOUSAND, now)).toBeNull()
    expect(withDeposit({ ...pool, lZero: 0 }, THOUSAND, now)).toBeNull()
    expect(withDeposit({ ...pool, resolved: true }, THOUSAND, now)).toBeNull()
    expect(withDeposit(pool, THOUSAND, pool.endTs)).toBeNull()
    expect(withDeposit(pool, 0n, now)).toBeNull()
  })

  it('at p = 0.9 the L_eff gain is about 3.3x smaller than at 0.5', () => {
    const gain = (price: number) => {
      const p = poolAtPrice(price)
      const d = withDeposit(p, THOUSAND, now) as PoolState
      const remaining = p.endTs - now
      return lEffective(d.lZero, remaining) - lEffective(p.lZero, remaining)
    }
    const ratio = gain(0.5) / gain(0.9)
    expect(ratio).toBeGreaterThan(3.0)
    expect(ratio).toBeLessThan(3.6)
  })
})
