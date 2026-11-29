import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AGENT_CAP_ERAS,
  agentCapEra,
  agentCapKind,
  agentCaps,
  formatAmount,
  parseAmount,
  REFERENCE_AGENT_WALLET,
} from '../src'
import {
  GameActivitySchema,
  GameDetailSchema,
  PubkeySchema,
  TradeTallySchema,
} from '../src/schemas'

const tally = { swaps: 12, wallets: 1, volumeUsdc: '840' }
const activity = {
  agent: { ...tally, wallet: REFERENCE_AGENT_WALLET, cappedAt: null, capKind: null },
  fans: { swaps: 3, wallets: 2, volumeUsdc: '45.5' },
  others: { swaps: 0, wallets: 0, volumeUsdc: '0' },
  lastFanTradeTs: 1_795_000_000,
  lastAgentTradeTs: null,
}

describe('the reference agent (R2b)', () => {
  it('exports the disclosed wallet from the index, a valid public key', () => {
    expect(REFERENCE_AGENT_WALLET).toBe('7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z')
    expect(PubkeySchema.safeParse(REFERENCE_AGENT_WALLET).success).toBe(true)
  })

  it('reads a tally: whole counts and a decimal volume', () => {
    expect(TradeTallySchema.parse(tally)).toEqual(tally)
    for (const bad of [
      { ...tally, swaps: -1 },
      { ...tally, wallets: 1.5 },
      { ...tally, volumeUsdc: '-1' },
      { ...tally, volumeUsdc: 840 },
    ]) {
      expect(TradeTallySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
  })

  it('reads a game activity, with the agent wallet and nullable last-trade times', () => {
    expect(GameActivitySchema.parse(activity)).toEqual(activity)
    const { wallet: _wallet, ...noWallet } = activity.agent
    expect(GameActivitySchema.safeParse({ ...activity, agent: noWallet }).success).toBe(false)
    expect(GameActivitySchema.safeParse({ ...activity, lastFanTradeTs: undefined }).success).toBe(
      false,
    )
  })

  it('requires the activity on a game detail', () => {
    expect(GameDetailSchema.shape).toHaveProperty('activity', GameActivitySchema)
  })
})

describe('AGENT_CAP_ERAS: the caps each night is read under (S8)', () => {
  const at = (iso: string) => Date.parse(iso) / 1000

  it('lists the eras in deploy order, each from its deploy', () => {
    const froms = AGENT_CAP_ERAS.map((e) => Date.parse(e.from))
    expect(froms.every((t) => Number.isFinite(t))).toBe(true)
    expect([...froms].sort((a, b) => a - b)).toEqual(froms)
    expect(AGENT_CAP_ERAS.map((e) => e.rev)).toEqual(['89100cc', '4668643'])
  })

  it('pins the first era: 2,000 mUSDC and 40 swaps a game, no overtime growth', () => {
    const [first] = AGENT_CAP_ERAS
    expect(first).toMatchObject({ maxSwapsPerGame: 40, otExtra: 0 })
    expect(formatAmount(first?.maxPerGameRaw ?? 0n)).toBe('2000')
    expect(formatAmount(first?.minSwapRaw ?? 0n)).toBe('1')
  })

  it('has the newest era equal to the AGENT_* defaults of apps/keeper/src/agent/config.ts', () => {
    const src = readFileSync(
      new URL('../../../apps/keeper/src/agent/config.ts', import.meta.url),
      'utf8',
    )
    const def = (name: string) => {
      const m = src.match(new RegExp(String.raw`^\s*${name}: (?:int|num|musdc)\(([^)]*)\),$`, 'm'))
      if (!m) throw new Error(`no ${name} in config.ts`)
      return (m[1] ?? '').split(',').at(-1)?.trim().replace(/_/g, '') ?? ''
    }
    const newest = AGENT_CAP_ERAS.at(-1)
    expect(newest?.maxPerGameRaw).toBe(parseAmount(def('AGENT_MAX_PER_GAME')))
    expect(newest?.maxSwapsPerGame).toBe(Number(def('AGENT_MAX_SWAPS_PER_GAME')))
    expect(newest?.minSwapRaw).toBe(parseAmount(def('AGENT_MIN_SWAP')))
    expect(newest?.otExtra).toBe(Number(def('AGENT_OT_EXTRA')))
  })

  it('picks the era by tip-off: ET 11-27 under the first, ET 11-28 under the pace deploy', () => {
    expect(agentCapEra(at('2026-11-25T22:00:00Z'))).toBeNull()
    expect(agentCapEra(at('2026-11-28T03:00:00Z'))).toBe(AGENT_CAP_ERAS[0])
    expect(agentCapEra(at('2026-11-28T22:00:00Z'))).toBe(AGENT_CAP_ERAS[1])
  })

  it('grows the caps per overtime as pace.ts does, at most 4 counted', () => {
    const era = AGENT_CAP_ERAS[1]
    if (!era) throw new Error('no era')
    expect(agentCaps(era, 4)).toEqual({ usdcRaw: era.maxPerGameRaw, swaps: era.maxSwapsPerGame })
    expect(formatAmount(agentCaps(era, 5).usdcRaw)).toBe('2200')
    expect(agentCaps(era, 5).swaps).toBe(66)
    expect(agentCaps(era, 6).swaps).toBe(72)
    expect(agentCaps(era, 12)).toEqual(agentCaps(era, 8))
    // The first era never grew.
    const first = AGENT_CAP_ERAS[0]
    if (!first) throw new Error('no era')
    expect(agentCaps(first, 6)).toEqual(agentCaps(first, 4))
  })

  it('reads a cap as decide.ts does: swaps first, then under the minimum swap left', () => {
    const era = AGENT_CAP_ERAS[0]
    if (!era) throw new Error('no era')
    const kind = (swaps: number, spent: string) =>
      agentCapKind(era, 4, { swaps, spentRaw: parseAmount(spent) })
    expect(kind(40, '1884.801063')).toBe('swaps')
    expect(kind(29, '2000')).toBe('budget')
    expect(kind(39, '1999.000001')).toBe('budget')
    expect(kind(25, '1965.189602')).toBeNull()
    expect(kind(39, '1999')).toBeNull()
  })
})
