// A fleet agent (a team wallet of docs/metrics-wallets.json that docs/fleet-wallets.json names) is
// a team wallet everywhere the API classes swaps: never a fan, never an outside agent, never the
// reference agent's tally, and shown with the name its agent:<name> memo carries. The team list is
// replaced here with a fixed one, so the test holds whatever the files list.
import type { TradeRow } from '@horagon/db'
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { describe, expect, it, vi } from 'vitest'

const FLEET = 'F1eetAgent111111111111111111111111111111111'
const BURNER = '9v2ZmruntFtM4HmUFNq3Nn3rpXhV3uh8FmyRWafVbcHN'

vi.mock('../src/team-wallets', () => ({
  TEAM_WALLETS: new Set([REFERENCE_AGENT_WALLET, BURNER, FLEET]),
  FLEET_WALLETS: new Set([FLEET]),
  TEAM_WALLET_ROLES: new Map([
    [REFERENCE_AGENT_WALLET, 'team-burner'],
    [BURNER, 'team-burner'],
    [FLEET, 'team-burner'],
  ]),
}))

const { counterpartyOf, gameActivity } = await import('../src/activity')

const T0 = 1_795_000_000
let seq = 0
function row(wallet: string, secs: number, agentName: string | null = null): TradeRow {
  return {
    sig: `sig${seq++}`,
    ixIndex: 3,
    market: 'MarketOfTheGame',
    wallet,
    direction: 'usdcToYes',
    usdcAmount: 20_000_000n,
    usdcDelta: -20_000_000n,
    yesDelta: 30_000_000n,
    noDelta: 0n,
    fee: 0n,
    slot: 1n,
    blockTime: new Date((T0 + secs) * 1000),
    botMemo: true,
    agentName,
  }
}

describe('a fleet agent (docs/fleet-wallets.json)', () => {
  const names = new Map([
    [FLEET, 'fleet-fade'],
    [BURNER, 'not-shown'],
  ])
  const memo = new Set([FLEET, BURNER])

  it('is team, named by its memo; another team wallet stays unnamed', () => {
    expect(counterpartyOf(FLEET, [row(FLEET, 0, 'fleet-fade')], memo, names)).toEqual({
      kind: 'team',
      name: 'fleet-fade',
    })
    expect(counterpartyOf(BURNER, [row(BURNER, 0)], memo, names)).toEqual({
      kind: 'team',
      name: null,
    })
  })

  it('is team with no name when its swaps carried none', () => {
    expect(counterpartyOf(FLEET, [row(FLEET, 0)], memo, new Map())).toEqual({
      kind: 'team',
      name: null,
    })
  })

  it('never counts as a fan or an outside agent in a game tally, even at a bot rate', () => {
    const burst = Array.from({ length: 25 }, (_, i) => row(FLEET, i * 5, 'fleet-fade'))
    const a = gameActivity(
      [...burst, row('FanWallet1111111111111111111111111111111111', 400)].map((r) =>
        r.wallet === FLEET ? r : { ...r, botMemo: false },
      ),
      memo,
      undefined,
      undefined,
      names,
    )
    expect(a.fans).toEqual({ swaps: 1, wallets: 1, volumeUsdc: '20' })
    expect(a.others.swaps).toBe(25)
    expect(a.agent.swaps).toBe(0)
    expect(a.outsideAgents).toBeUndefined()
  })

  it("marks its moves on the game's tape as the fleet's, and only its moves", () => {
    const a = gameActivity(
      [row(FLEET, 0, 'fleet-fade'), row(BURNER, 10), row(REFERENCE_AGENT_WALLET, 20)],
      memo,
      undefined,
      { market: 'MarketOfTheGame', tipoff: T0 - 600, period: 1 },
      names,
    )
    expect(a.moves).toEqual([
      { ts: T0, by: 'other', fleet: true },
      { ts: T0 + 10, by: 'other' },
      { ts: T0 + 20, by: 'agent' },
    ])
  })
})
