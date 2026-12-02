import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Resolution } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { beatArmed, isBeat, runKeyOf } from '../components/chrono/dial-look'
import { Gallery } from '../components/chrono/gallery'
import { GameLoading, GameScreen, NoGame } from '../components/chrono/game-screen'
import { MarketBlock, MarketPart } from '../components/chrono/market-block'
import { WalletProvider } from '../components/wallet'
import { activity, detail, game, history, market, NOW } from '../lib/chrono/fixtures'
import { canTrade, gameDial } from '../lib/chrono/game'
import { findRuns, latestRun } from '../lib/chrono/runs'
import { DIAL_STATES } from '../lib/chrono/state'

const needle = (html: string) => html.match(/<g transform="([^"]+)"[^>]*data-needle="price"/)?.[1]

const SIG = '5'.repeat(88)
const proposal: Resolution = {
  market: market().pubkey,
  kind: 'winner',
  status: 'proposed',
  outcome: null,
  evidenceHash: 'a'.repeat(64),
  evidenceUrl: 'https://example.test/evidence.json',
  createSig: SIG,
  haltSig: null,
  proposeSig: SIG,
  finalizeSig: null,
  recycleSig: null,
  externalLp: false,
  gameMarket: 'GameMarket11111111111111111111111111111111',
  proposedAt: null,
  challengeEndsAt: null,
}

describe('gameDial (spec 4.2, 4.3)', () => {
  it('rings the time left from the real start_ts and reads the whole sentence', () => {
    expect(gameDial(game(), market(), NOW - 3_730, null, NOW)).toEqual({
      state: 'live',
      price: 0.77,
      timeLeft: 0.5,
      secsLeft: 3_730,
      label: 'CLE to win, 77%, model 74%, open until our first read of the final',
    })
  })

  it('stands in tip-off - 60 min until the market state has loaded', () => {
    // Tip-off is 01:00 UTC, so the stand-in start is 00:00 UTC: 7,680 s before NOW.
    expect(gameDial(game(), market(), null, null, NOW).timeLeft).toBeCloseTo(3_730 / 11_410, 6)
  })

  it('turns the needle toward the proposed side once the evidence names it', () => {
    const final = game({ status: 'final' })
    const proposed = market({ status: 'proposed' })
    expect(gameDial(final, proposed, null, 'no', NOW).price).toBe(0)
    expect(gameDial(final, proposed, null, 'yes', NOW).price).toBe(1)
    expect(gameDial(final, proposed, null, null, NOW).price).toBe(0.77)
    expect(gameDial(final, proposed, null, 'no', NOW).state).toBe('proposed')
  })

  it('has no needle and a full ring before the market opens', () => {
    const later = game({ status: 'scheduled', markets: [] })
    expect(gameDial(later, undefined, null, null, NOW)).toEqual({
      state: 'pre',
      price: null,
      timeLeft: 1,
      secsLeft: null,
      label: 'CLE to win, no price yet, model 74%, market opens 60 min before tip-off',
    })
  })

  it('trades only while the market is open', () => {
    expect(DIAL_STATES.filter(canTrade)).toEqual(['closing', 'live', 'pre'])
  })
})

describe('GameScreen (spec 4.2)', () => {
  const screen = (stale = false) =>
    renderToStaticMarkup(
      <GameScreen
        game={detail({ resolutions: [proposal] })}
        history={history()}
        dial={gameDial(game(), market(), NOW - 3_730, null, NOW)}
        now={NOW}
        stale={stale}
        crown={<p data-slot="crown">crown</p>}
        positionCard={<p data-slot="card">card</p>}
      />,
    )

  it('ticks the challenge countdown with the screen clock (R6 part B)', () => {
    const timed = { ...proposal, challengeEndsAt: NOW + 754 }
    const html = renderToStaticMarkup(
      <GameScreen
        game={detail({ status: 'final', resolutions: [timed] })}
        history={history()}
        dial={gameDial(game({ status: 'final' }), market({ status: 'proposed' }), null, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    expect(html).toContain('final in 12:34 unless a guardian challenges')
  })

  it('stacks Scorebug, Dial, state line, who moved, the crown, Tape, card and result (spec 3.7)', () => {
    const html = screen()
    const order = [
      'data-column="left"',
      'CLE on an 8–0 run',
      'role="img"',
      'data-state-line',
      'data-who-moved',
      'data-column="right"',
      'data-slot="crown"',
      'data-agent-line',
      'Times in ET',
      'data-column="cards"',
      'data-slot="card"',
      'Challenge window',
      'Market rules',
    ].map((s) => html.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('tells team liquidity in place: brief under who moved, detail after who trades, ◆ on the Tape, links on the card (docs/clutch-window.md 11.3)', () => {
    const withdraw = '4'.repeat(88)
    const clutch = {
      state: 'withdrawn' as const,
      skipReason: null,
      detectedAt: NOW - 600,
      period: 4,
      clockSecs: 291,
      homeScore: 99,
      awayScore: 101,
      amountUsdc: '1000',
      spentUsdc: '1001',
      lpWallet: activity().agent.wallet,
      depositSig: SIG,
      depositedAt: NOW - 596,
      depth: {
        probeUsdc: '10',
        impactBeforeBps: 240,
        impactAfterBps: 90,
        clean: true,
        measuredAt: NOW - 596,
      },
      withdrawSig: withdraw,
      withdrawnAt: NOW - 200,
      withdrawPath: 'halt' as const,
      withdrawLagSecs: null,
      withdrawRefused: false,
      collectSig: null,
      collectedUsdc: null,
    }
    const halted = { ...proposal, haltSig: SIG }
    const html = renderToStaticMarkup(
      <GameScreen
        game={detail({ resolutions: [halted], clutch })}
        history={history()}
        dial={gameDial(game(), market(), NOW - 3_730, null, NOW)}
        now={NOW}
        stale={false}
        crown={<p data-slot="crown">crown</p>}
        positionCard={<p data-slot="card">card</p>}
      />,
    )
    const order = [
      'data-who-moved',
      'data-clutch-brief',
      'data-slot="crown"',
      'data-agent-line',
      'data-clutch-line',
      'data-tape-clutch="',
      'data-clutch-row',
    ].map((s) => html.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain('never counted as a fan')
    expect(html).toContain('Withdrawn with the halt.')
    // Without an event, none of it.
    for (const mark of [
      'data-clutch-brief',
      'data-clutch-line',
      'data-tape-clutch',
      'data-clutch-row',
    ]) {
      expect(screen()).not.toContain(mark)
    }
  })

  it('reads the dial legend once, beside the agent line (culture review string 23)', () => {
    const html = screen()
    // The ● and ▲ are drawn glyphs (v2 §8.3), so the words are read around them.
    const legend = `<svg aria-hidden="true" class="glyph "><use href="/glyphs.svg#live"></use></svg> Needle: the market price · <svg aria-hidden="true" class="glyph "><use href="/glyphs.svg#model"></use></svg> Model: win chance from score and clock`
    expect(html.split(legend)).toHaveLength(2)
    const at = html.indexOf(legend)
    expect(at).toBeGreaterThan(html.indexOf('role="img"'))
    expect(html.indexOf('data-agent-line')).toBeLessThan(at)
    expect(html).not.toContain('data-model-hint')
  })

  it('says who moved the price right under the dial, before the crown and the Tape (spec 5.3)', () => {
    const traded = activity({
      agent: { swaps: 12, wallets: 1, volumeUsdc: '840', wallet: activity().agent.wallet },
      fans: { swaps: 3, wallets: 2, volumeUsdc: '45' },
    })
    const html = renderToStaticMarkup(
      <GameScreen
        game={detail({ activity: traded })}
        history={history()}
        dial={gameDial(game(), market(), NOW - 3_730, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    const order = [
      'role="img"',
      'data-who-moved',
      'Fans and our disclosed bot move this price. Your call moves it too.',
      'Moves: our bot 12 · fans 3 · others 0',
      'data-agent-line',
      'href="/agent"',
      'Times in ET',
    ].map((s) => html.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('invites no fan on a final game, where trading is closed (R2b)', () => {
    const traded = activity({
      agent: { swaps: 6, wallets: 1, volumeUsdc: '600', wallet: activity().agent.wallet },
    })
    const final = game({ status: 'final' })
    const html = renderToStaticMarkup(
      <GameScreen
        game={detail({ status: 'final', activity: traded })}
        history={history()}
        dial={gameDial(final, market(), NOW - 3_730, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    expect(html).toContain('No fan trades · our bot 6 · fans 0')
    expect(html).not.toContain('be the first')
    expect(html).not.toContain('Your call moves it')
  })

  it('invites a fan while the market trades and no fan has traded (R2b)', () => {
    const traded = activity({
      agent: { swaps: 6, wallets: 1, volumeUsdc: '600', wallet: activity().agent.wallet },
    })
    const html = renderToStaticMarkup(
      <GameScreen
        game={detail({ activity: traded })}
        history={history()}
        dial={gameDial(game(), market(), NOW - 3_730, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    expect(html).toContain('No fan trades yet: be the first to move it · our bot 6 · fans 0')
    // The invitation comes first: the zero is never the headline (spec 5.3).
    expect(html.indexOf('be the first')).toBeLessThan(html.indexOf('fans 0'))
    expect(html).toContain(
      'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.',
    )
  })

  it('has no agent line without a winner market', () => {
    const html = renderToStaticMarkup(
      <GameScreen
        game={detail({ markets: [] })}
        history={undefined}
        dial={gameDial(game(), undefined, null, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    expect(html).not.toContain('data-agent-line')
    expect(html).not.toContain('data-who-moved')
  })

  it('puts the two halves side by side from 1024 px, in CSS only (spec 3.7)', () => {
    const html = screen()
    expect(html).toContain('lg:grid-cols-[minmax(0,1fr)_24rem]')
    // The crown's column starts at the top of the grid, beside the dial, with no CSS order.
    expect(html).toMatch(/class="lg:col-start-2 lg:row-span-2 lg:row-start-1" data-column="right"/)
    expect(html).not.toMatch(/\border-\d|\blg:order-/)
  })

  it('clamps the dial to 18rem below 640 px, so the Pusher fits the phone fold (spec 3.7)', () => {
    expect(screen()).toContain('mx-auto max-w-72 sm:max-w-md')
  })

  it('marks a failing poll on the dial and says it is reconnecting', () => {
    expect(screen()).not.toContain('Reconnecting…')
    const html = screen(true)
    expect(html).toContain('Reconnecting…')
    expect(html).toContain('data-stale')
    // Always there, in a place held for it (13ch, so it grows with the font; a no-break space
    // keeps its line box while the poll answers), so its arrival moves nothing (CLS 0) and the
    // status region is in place before it speaks. The row wraps rather than draw over the title.
    const line = /<p role="status" class="([^"]*)" data-reconnecting="true">([^<]*)<\/p>/
    const calm = screen().match(line)
    expect(calm?.[2]).toBe(' ')
    expect(html.match(line)?.[2]).toBe('Reconnecting…')
    expect(calm?.[1]).toBe(html.match(line)?.[1])
    expect(calm?.[1]).toContain('min-w-[13ch]')
    expect(calm?.[1]).toContain('whitespace-nowrap')
    expect(calm?.[1]).not.toContain('absolute')
    expect(html).toMatch(/<div class="flex flex-wrap items-start gap-x-3">/)
    expect(html).toMatch(/<div class="ml-auto flex flex-wrap [^"]*"><p role="status"/)
  })
})

describe('GameLoading and NoGame (spec 4.4)', () => {
  it('holds the dial frame with no needle, no number and no team (R5)', () => {
    const html = renderToStaticMarkup(<GameLoading stale={false} />)
    expect(needle(html)).toBeUndefined()
    expect(html).toContain('data-skeleton')
    expect(html).toContain('aria-label="Setting the dial…"')
    expect(html).not.toContain(' to win')
  })

  it('shows a still face that says there is no game, with the way back', () => {
    const html = renderToStaticMarkup(<NoGame />)
    expect(html).toContain('No game here')
    expect(html).toContain('href="/"')
    expect(needle(html)).toBeUndefined()
  })
})

describe('MarketBlock (spec 3.2, 4.2)', () => {
  it('offers Buy before there is a wallet, then the positions, the crown in a sheet (R5)', () => {
    const g = detail()
    const html = renderToStaticMarkup(
      <WalletProvider>
        <MarketBlock
          game={g}
          market={market()}
          dial={gameDial(g, market(), NOW - 3_730, null, NOW)}
          now={NOW}
          stale={false}
          onMarketStale={() => {}}
        >
          <MarketPart part="crown" />
          <MarketPart part="positionCard" />
        </MarketBlock>
      </WalletProvider>,
    )
    const buy = html.indexOf('>Back CLE · 77%</button>')
    const sheet = html.indexOf('<dialog')
    const card = html.indexOf('Your position')
    expect(html).not.toContain('Get 1,000 play mUSDC</button>')
    expect(buy).toBeGreaterThanOrEqual(0)
    expect(sheet).toBeGreaterThan(buy)
    expect(card).toBeGreaterThan(sheet)
    expect(html).toContain('aria-label="Back CLE"')
    expect(html).toContain('No positions yet.')
    // Both places are in the HTML and CSS shows one (spec 3.7): the inline slot from 1024 px,
    // with its fixed height, and the sheet. The panel itself loads on intent or idle, so the
    // first frame holds its skeleton and none of its words.
    expect(html).toContain('class="hidden lg:block lg:min-h-[49rem]" data-crown-slot="inline"')
    expect(html).toContain('data-crown-skeleton')
    expect(html).not.toContain('Worst case')
    // The server render knows nothing of the wallet yet: no 18+ box and no set-up call to action
    // that a returning visitor would see flash (R5 review finding 1).
    expect(html).not.toContain('I am 18 or older')
    expect(html).not.toContain('Get 1,000 play mUSDC to start')
  })
})

describe('dev gallery (spec 6.2)', () => {
  it('adds the game screen, its stale line, the loading frame and the still face', () => {
    const html = renderToStaticMarkup(<Gallery />)
    expect(html).toContain('data-column="right"')
    expect(html).toContain('Reconnecting…')
    expect(html).toContain('aria-label="Setting the dial…"')
    expect(html).toContain('No game here')
    expect(html).not.toContain('NaN')
  })

  it('draws the crown from a stub trade and the Pusher in each of its modes (part G)', () => {
    const html = renderToStaticMarkup(<Gallery />)
    expect(html).toContain('role="slider"')
    expect(html).toContain('Open the crown sheet')
    expect(html).toContain('Demo sends: 0')
    expect(html).toContain('>Back CLE · 77%</button>')
    expect(html).toContain('closes in 4:12')
    expect(html).toContain('Get 1,000 play mUSDC')
    expect(html).toContain(
      'Trading closed. The result goes on-chain no earlier than 2 h 10 min after tip-off, then a guardian can challenge it before it is final.',
    )
    expect(html).toContain('<dialog aria-label="Back CLE"')
  })
})

describe('wave 2 cleanup (spec 2.1)', () => {
  const web = join(import.meta.dirname, '..')
  const read = (...p: string[]) => readFileSync(join(web, ...p), 'utf8')
  const sources = (dir: string): string[] =>
    readdirSync(join(web, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => join(dir, f))

  it('keeps no dark: variant and no token of the old game page', () => {
    const css = read('app', 'globals.css')
    expect(css).not.toContain('@custom-variant dark')
    expect(css).not.toContain('--color-home')
    expect(css).not.toContain('--color-away')
    expect(read('app', 'layout.tsx')).not.toContain('`dark ')
    for (const f of [...sources('components'), ...sources('app')]) {
      expect(read(f), f).not.toMatch(/\bdark:|zinc-/)
    }
  })
})

describe('the run flash on page open (spec 2.4)', () => {
  const MKT = market().pubkey
  const keyOf = (h: ReturnType<typeof history> | undefined) =>
    runKeyOf(h, h ? latestRun(findRuns(h, MKT)) : null)

  it('has no key until history loads, and null for history with no run', () => {
    expect(keyOf(undefined)).toBeUndefined()
    expect(runKeyOf(history(), null)).toBeNull()
  })

  it('does not flash the old run on the first history load, then flashes for a new one', () => {
    const k0 = keyOf(undefined)
    const first = keyOf(history())
    expect(first).toEqual(expect.any(String))
    expect(isBeat({ key: k0, armed: beatArmed(false, k0) }, first)).toBe(false)
    expect(beatArmed(false, undefined)).toBe(false)
    expect(beatArmed(true, first)).toBe(false)
    expect(beatArmed(false, null)).toBe(true)
    expect(isBeat({ key: first, armed: beatArmed(false, first) }, 'MEM:99')).toBe(true)
  })
})

describe('the Scorebug run line (spec 3.2)', () => {
  const render = (status: 'live' | 'final', h = history(), ended: 'no' | 'yes' | null = null) => {
    const g = game({ status })
    const m = status === 'final' ? market({ status: 'proposed' }) : market()
    return renderToStaticMarkup(
      <GameScreen
        game={detail({ status })}
        history={h}
        dial={gameDial(g, m, NOW - 3_730, ended, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
  }

  it('shows a fresh run while the game is live', () => {
    expect(render('live')).toContain('data-run')
  })

  it('drops the run once the game is final, though history still holds it', () => {
    expect(render('final', history(), 'no')).not.toContain('data-run')
    expect(render('final', history(), 'no')).not.toContain('8–0 run')
  })

  it('drops an old run from a live game once newer snapshots have moved on', () => {
    const h = history()
    const last = h.snapshots.at(-1)
    if (!last) throw new Error('fixture')
    const later = { ...last, ts: last.ts + 1_800, period: 4, homeScore: 90, awayScore: 92 }
    const old = { ...h, snapshots: [...h.snapshots, later] }
    expect(render('live', old)).not.toContain('data-run')
  })
})

describe('GameLoading reconnecting (spec 4.4)', () => {
  it('says Reconnecting only while the poll is failing', () => {
    expect(renderToStaticMarkup(<GameLoading stale={false} />)).not.toContain('Reconnecting…')
    expect(renderToStaticMarkup(<GameLoading stale />)).toContain('Reconnecting…')
  })
})
