// Team liquidity on the game page (docs/clutch-window.md 11.3): the exact words per state and per
// withdraw path, the U+00A0 glue of clocks and units, links only where a signature exists, the
// brief per state, and nothing at all for a dry run. The event shapes are ClutchEventSchema's own.
import { CLUTCH_DEFAULTS, type ClutchEvent, ClutchEventSchema } from '@horagon/sdk'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ClutchBrief, ClutchLine } from '../components/chrono/clutch-line'
import { ResolutionCard } from '../components/chrono/resolution-card'
import { CLUTCH_LINK, clutchClock, clutchView, points } from '../lib/chrono/clutch-reserve'
import { explorerTx } from '../lib/format'
import { NBSP } from '../lib/glue'

const SIG = (c: string) => c.repeat(88)
const DEPOSIT = SIG('3')
const WITHDRAW = SIG('4')
const COLLECT = SIG('5')

/** An active reserve at Q4 4:51: 1,000 mUSDC in, a 10 mUSDC buy 2.4 points before, 0.9 after. */
const ACTIVE: ClutchEvent = {
  state: 'active',
  skipReason: null,
  detectedAt: 1_764_300_000,
  period: 4,
  clockSecs: 291,
  homeScore: 99,
  awayScore: 101,
  amountUsdc: '1000',
  spentUsdc: '1001',
  lpWallet: 'H6kzyaWbiAezqJwBCrFfNBnwP7c2HCHmn7bNjbtM5jgx',
  depositSig: DEPOSIT,
  depositedAt: 1_764_300_004,
  depth: {
    probeUsdc: '10',
    impactBeforeBps: 240,
    impactAfterBps: 90,
    clean: true,
    measuredAt: 1_764_300_004,
  },
  withdrawSig: null,
  withdrawnAt: null,
  withdrawPath: null,
  withdrawLagSecs: null,
  withdrawRefused: false,
  collectSig: null,
  collectedUsdc: null,
}

const withdrawn = (patch: Partial<ClutchEvent>): ClutchEvent => ({
  ...ACTIVE,
  state: 'withdrawn',
  withdrawSig: WITHDRAW,
  withdrawnAt: 1_764_300_400,
  withdrawPath: 'halt',
  ...patch,
})

const LINE1 = `Team liquidity · Q4${NBSP}4:51 · 1,000${NBSP}mUSDC from the team wallet, never counted as a fan`
const DEPTH = `A 10${NBSP}mUSDC buy would move the price 2.4 percentage points before it, 0.90 after.`

const html = (node: ReactNode) => renderToStaticMarkup(node)

describe('the words (11.3 table)', () => {
  it('every fixture is an event the API can send', () => {
    for (const e of [
      ACTIVE,
      withdrawn({}),
      withdrawn({ state: 'collected', collectSig: COLLECT }),
    ]) {
      expect(ClutchEventSchema.safeParse(e).success).toBe(true)
    }
  })

  it('active: what came in, never a fan, the measured depth, and when it leaves', () => {
    expect(clutchView(ACTIVE)?.lines).toEqual([
      LINE1,
      `${DEPTH} It is withdrawn when the market halts.`,
    ])
  })

  it('withdrawn: one ending per path', () => {
    const end = (e: ClutchEvent) => clutchView(e)?.lines[1]?.slice(DEPTH.length + 1)
    expect(end(withdrawn({ withdrawPath: 'halt' }))).toBe('Withdrawn with the halt.')
    expect(end(withdrawn({ withdrawPath: 'cli' }))).toBe('Withdrawn with the halt.')
    expect(end(withdrawn({ withdrawPath: 'horn' }))).toBe(
      'Withdrawn at the final horn, before the halt.',
    )
    for (const path of ['watcher', 'split', 'ops', 'late'] as const) {
      expect(end(withdrawn({ withdrawPath: path, withdrawLagSecs: 7 }))).toBe(
        `Withdrawn 7${NBSP}s after the halt.`,
      )
      expect(end(withdrawn({ withdrawPath: path, withdrawLagSecs: null }))).toBe(
        'Withdrawn after the halt.',
      )
    }
    expect(end(withdrawn({ withdrawRefused: true, withdrawSig: null }))).toBe(
      'Kept until settlement; trading had closed.',
    )
  })

  it('collected: what went in and came back, and whose money moved', () => {
    const e = withdrawn({ state: 'collected', collectSig: COLLECT, collectedUsdc: '812.4' })
    expect(clutchView(e)?.lines[1]).toBe(
      `${DEPTH} 1,001.00 in, 812.40 back to the team wallet. The reference agent trades this pool too, so part of the difference is team money moving between team wallets.`,
    )
  })

  it('a depth that is simulated, or not measured, says so', () => {
    const sim = {
      ...ACTIVE,
      depth: { ...(ACTIVE.depth as NonNullable<ClutchEvent['depth']>), clean: false },
    }
    expect(clutchView(sim)?.lines[1]).toBe(
      `A 10${NBSP}mUSDC buy would move the price 2.4 percentage points before it, 0.90 after (simulated at the same price; other trades landed between the reads). It is withdrawn when the market halts.`,
    )
    expect(clutchView({ ...ACTIVE, depth: null })?.lines[1]).toBe(
      'Depth not measured. It is withdrawn when the market halts.',
    )
  })

  it('skipped and failed: one line, no link, no mark', () => {
    for (const skipReason of ['balance', 'sol'] as const) {
      const v = clutchView({
        ...ACTIVE,
        state: 'skipped',
        skipReason,
        depositSig: null,
        depositedAt: null,
        depth: null,
      })
      expect(v?.lines).toEqual([
        `Team liquidity · Q4${NBSP}4:51 · none this time: the team wallet was short.`,
      ])
      expect([v?.brief, v?.links, v?.mark]).toEqual([null, [], null])
    }
    const failed = clutchView({
      ...ACTIVE,
      state: 'failed',
      depositSig: null,
      depositedAt: null,
      depth: null,
    })
    expect(failed?.lines).toEqual([`Team liquidity · Q4${NBSP}4:51 · the deposit did not land.`])
  })

  it('a dry run and no event render nothing', () => {
    expect(clutchView({ ...ACTIVE, state: 'skipped', skipReason: 'dry-run' })).toBeNull()
    expect(clutchView(null)).toBeNull()
    expect(clutchView(undefined)).toBeNull()
    expect(html(<ClutchLine view={null} />)).toBe('')
    expect(html(<ClutchBrief view={null} />)).toBe('')
  })

  it('binds clocks and units with U+00A0, OT included', () => {
    expect(clutchClock(4, 291)).toBe(`Q4${NBSP}4:51`)
    expect(clutchClock(5, 121)).toBe(`OT${NBSP}2:01`)
    expect(clutchClock(6, 59)).toBe(`2OT${NBSP}0:59`)
    expect(points(240)).toBe('2.4')
    expect(points(245)).toBe('2.5')
    expect(points(5)).toBe('0.05')
    expect(points(85)).toBe('0.85')
    expect(points(23)).toBe('0.23')
  })

  it('quotes the probe the keeper measured with', () => {
    expect(ACTIVE.depth?.probeUsdc).toBe(String(CLUTCH_DEFAULTS.depthProbeUsdc))
  })
})

describe('the brief', () => {
  it('active: "now"; withdrawn and collected: "after it"', () => {
    expect(clutchView(ACTIVE)?.brief).toBe(
      `Team liquidity +1,000${NBSP}mUSDC at Q4${NBSP}4:51 · a 10${NBSP}mUSDC buy now would move the price 0.90 percentage points, 2.4 before`,
    )
    expect(clutchView(withdrawn({}))?.brief).toContain('buy after it would move')
    expect(clutchView(withdrawn({ state: 'collected' }))?.brief).toContain(
      'buy after it would move',
    )
    expect(clutchView({ ...ACTIVE, depth: null })?.brief).toBe(
      `Team liquidity +1,000${NBSP}mUSDC at Q4${NBSP}4:51`,
    )
  })

  it('renders with the hollow diamond and the deposit link', () => {
    const out = html(<ClutchBrief view={clutchView(ACTIVE)} />)
    expect(out).toContain('#clutch')
    expect(out).toContain(`href="${explorerTx(DEPOSIT)}"`)
    expect(out).toContain(`>${CLUTCH_LINK.deposit}</a>`)
  })
})

describe('the links', () => {
  it('each only when its signature exists, named, with a 24 px hit area', () => {
    const active = html(<ClutchLine view={clutchView(ACTIVE)} />)
    expect(active).toContain(CLUTCH_LINK.deposit)
    expect(active).not.toContain(CLUTCH_LINK.withdraw)
    expect(active).toContain('min-h-6')
    const out = html(<ClutchLine view={clutchView(withdrawn({}))} />)
    expect(out).toContain(`href="${explorerTx(WITHDRAW)}"`)
    expect(out).toContain(CLUTCH_LINK.withdraw)
    const none = html(<ClutchLine view={clutchView({ ...ACTIVE, depositSig: null })} />)
    expect(none).not.toContain('<a ')
  })

  it('the resolution card lists deposit, withdraw and collect after the halt link', () => {
    const view = clutchView(withdrawn({ state: 'collected', collectSig: COLLECT }))
    expect(view?.card.map((l) => [l.label, l.sig])).toEqual([
      ['Deposit', DEPOSIT],
      ['Withdraw', WITHDRAW],
      ['Collect', COLLECT],
    ])
    const game = {
      id: 'nba-401910007',
      home: 'PHI',
      away: 'MEM',
      markets: [],
      resolutions: [
        {
          market: 'H6kzyaWbiAezqJwBCrFfNBnwP7c2HCHmn7bNjbtM5jgx',
          kind: 'winner',
          status: 'halted',
          outcome: null,
          evidenceHash: null,
          evidenceUrl: null,
          createSig: null,
          haltSig: SIG('6'),
          proposeSig: null,
          finalizeSig: null,
          recycleSig: null,
          externalLp: false,
          gameMarket: 'H6kzyaWbiAezqJwBCrFfNBnwP7c2HCHmn7bNjbtM5jgx',
          proposedAt: null,
          challengeEndsAt: null,
        },
      ],
    } as unknown as Parameters<typeof ResolutionCard>[0]['game']
    const out = html(<ResolutionCard game={game} state="closed" now={0} clutch={view} />)
    const halt = out.indexOf(explorerTx(SIG('6')))
    const row = out.indexOf('data-clutch-row')
    expect(halt).toBeGreaterThan(0)
    expect(row).toBeGreaterThan(halt)
    for (const sig of [DEPOSIT, WITHDRAW, COLLECT]) expect(out).toContain(explorerTx(sig))
    expect(html(<ResolutionCard game={game} state="closed" now={0} clutch={null} />)).not.toContain(
      'data-clutch-row',
    )
  })
})

describe('the words keep the house rules', () => {
  it('no exclamation mark, none of the banned words, and never "Clutch" on screen', () => {
    const all = [
      ACTIVE,
      withdrawn({}),
      withdrawn({ state: 'collected', collectSig: COLLECT, collectedUsdc: '1' }),
      { ...ACTIVE, state: 'failed' as const },
    ]
      .flatMap((e) => {
        const v = clutchView(e)
        return [v?.brief ?? '', ...(v?.lines ?? [])]
      })
      .join(' ')
    expect(all).not.toContain('!')
    expect(all).not.toMatch(/\b(bet|wager|odds|gambl\w*|luck\w*)\b/i)
    expect(all).not.toMatch(/clutch/i)
  })
})
