import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BOT_RATE as COUNT_FANS_BOT_RATE } from '../../../scripts/count-fans.mjs'
import AgentPage, { metadata } from '../app/agent/page'
import { alt as ogAlt } from '../app/opengraph-image'
import { AgentView } from '../components/agent-view'
import { AgentLine, AgentNote, WhoMoved } from '../components/chrono/agent-line'
import {
  AGENT_DISCLOSURE,
  AGENT_FRESH_SECS,
  AGENT_PARAMS,
  type AgentBeat,
  activityLine,
  agentModeLine,
  BOT_RATE,
  whoMoved,
} from '../lib/agent'
import { activity } from '../lib/chrono/fixtures'
import { explorerAddress } from '../lib/format'
import { initialAgent, initialAgents } from '../lib/server/api'

// The page reads the agent's heartbeat through the in-process API (server only) and waits for
// the request: both stand in here, so the page renders as a function of the heartbeat.
vi.mock('../lib/server/api', () => ({
  initialAgent: vi.fn(),
  initialAgents: vi.fn(async () => undefined),
}))
vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))

const WEB = join(import.meta.dirname, '..')
const AGENT_SRC = join(WEB, '..', 'keeper', 'src', 'agent')
const read = (...path: string[]) => readFileSync(join(...path), 'utf8')

const tally = (swaps: number, volumeUsdc: string, wallets = swaps > 0 ? 1 : 0) => ({
  swaps,
  wallets,
  volumeUsdc,
})

describe('who moved the price (R2b, spec 5.3)', () => {
  const agent = (n: number, v: string) => ({ ...tally(n, v), wallet: REFERENCE_AGENT_WALLET })

  it('counts the moves by who made them once a fan has traded', () => {
    expect(activityLine(activity({ agent: agent(40, '840'), fans: tally(1, '5') }))).toBe(
      'Moves: our bot 40 · fans 1 · others 0',
    )
    expect(
      activityLine(
        activity({ agent: agent(12, '840'), fans: tally(3, '45'), others: tally(2, '7') }),
      ),
    ).toBe('Moves: our bot 12 · fans 3 · others 2')
  })

  it.each([
    [
      'the bot and no fan, while it trades',
      { agent: agent(22, '840') },
      true,
      'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.',
      'No fan trades yet: be the first to move it · our bot 22 · fans 0',
    ],
    [
      'no swap at all, while it trades',
      {},
      true,
      'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.',
      'No fan trades yet: be the first to move it · our bot 0 · fans 0',
    ],
    [
      'other wallets and no fan, while it trades',
      { agent: agent(2, '200'), others: tally(1, '1') },
      true,
      'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.',
      'No fan trades yet: be the first to move it · our bot 2 · fans 0 · others 1',
    ],
    [
      'the bot and fans, while it trades',
      { agent: agent(40, '840'), fans: tally(1, '5') },
      true,
      'Fans and our disclosed bot move this price. Your call moves it too.',
      'Moves: our bot 40 · fans 1 · others 0',
    ],
    [
      'the bot and no fan, trading over',
      { agent: agent(6, '600') },
      false,
      'No fan traded here: our disclosed bot set this price from our win model.',
      'No fan trades · our bot 6 · fans 0',
    ],
    [
      'the bot and fans, trading over',
      { agent: agent(12, '840'), fans: tally(3, '45', 2) },
      false,
      'Fans and our disclosed bot moved this price.',
      'Moves: our bot 12 · fans 3 · others 0',
    ],
  ])('%s', (_name, over, trading, lead, line) => {
    const w = whoMoved(activity(over), trading)
    expect(w).toEqual({ lead, tally: line })
    if (!trading) {
      expect(w.tally).not.toContain('be the first')
      expect(w.lead).not.toContain('Your call')
    }
  })

  it('puts the invitation first: the zero is never the headline', () => {
    const { tally: line } = whoMoved(activity({ agent: agent(22, '840') }), true)
    expect(line.indexOf('be the first')).toBeLessThan(line.indexOf('fans 0'))
  })

  it("builds fixtures on the SDK's agent wallet", () => {
    expect(activity().agent.wallet).toBe(REFERENCE_AGENT_WALLET)
  })

  it('says how the agent trades, word for word', () => {
    expect(AGENT_DISCLOSURE).toBe(
      'A disclosed Horagon agent trades toward the model, within per-game caps, so the price can stand still. It never counts as a fan.',
    )
  })
})

describe('AGENT_PARAMS: the agent as built', () => {
  it('has the AGENT_* defaults of apps/keeper/src/agent/config.ts', () => {
    const src = read(AGENT_SRC, 'config.ts')
    const defaults = Object.fromEntries(
      [...src.matchAll(/^\s*(AGENT_[A-Z_]+): (?:int|num|musdc|gt0)\(([^)]*)\),$/gm)].map(
        ([, name, args]) => [
          name,
          Number((args ?? '').split(',').at(-1)?.trim().replace(/_/g, '')),
        ],
      ),
    )
    expect({
      intervalSecs: defaults.AGENT_INTERVAL_SECS,
      fanLagSecs: defaults.AGENT_FAN_LAG_SECS,
      modelMaxAgeSecs: defaults.AGENT_MODEL_MAX_AGE_SECS,
      endBufferSecs: defaults.AGENT_END_BUFFER_SECS,
      band: defaults.AGENT_BAND,
      stopShort: defaults.AGENT_STOP_SHORT,
      maxPerSwapUsdc: defaults.AGENT_MAX_PER_SWAP,
      maxPerGameUsdc: defaults.AGENT_MAX_PER_GAME,
      maxSwapsPerGame: defaults.AGENT_MAX_SWAPS_PER_GAME,
      paceHead: defaults.AGENT_PACE_HEAD,
      paceGamma: defaults.AGENT_PACE_GAMMA,
      smoothReads: defaults.AGENT_SMOOTH_READS,
      reverseHoldSecs: defaults.AGENT_REVERSE_HOLD_SECS,
      otExtra: defaults.AGENT_OT_EXTRA,
    }).toEqual({
      intervalSecs: AGENT_PARAMS.intervalSecs,
      fanLagSecs: AGENT_PARAMS.fanLagSecs,
      modelMaxAgeSecs: AGENT_PARAMS.modelMaxAgeSecs,
      endBufferSecs: AGENT_PARAMS.endBufferSecs,
      band: AGENT_PARAMS.band,
      stopShort: AGENT_PARAMS.stopShort,
      maxPerSwapUsdc: AGENT_PARAMS.maxPerSwapUsdc,
      maxPerGameUsdc: AGENT_PARAMS.maxPerGameUsdc,
      maxSwapsPerGame: AGENT_PARAMS.maxSwapsPerGame,
      paceHead: AGENT_PARAMS.paceHead,
      paceGamma: AGENT_PARAMS.paceGamma,
      smoothReads: AGENT_PARAMS.smoothReads,
      reverseHoldSecs: AGENT_PARAMS.reverseHoldSecs,
      otExtra: AGENT_PARAMS.otExtra,
    })
  })

  it('has the hold of guards.ts and the horn of decide.ts', () => {
    expect(read(AGENT_SRC, 'guards.ts')).toContain(
      `export const ANOMALY_HOLD_SECS = ${AGENT_PARAMS.anomalyHoldSecs}\n`,
    )
    expect(read(AGENT_SRC, 'decide.ts')).toContain(
      `if (v.period >= ${AGENT_PARAMS.hornFromPeriod} && v.clockSecs === 0) return skip('horn')`,
    )
  })

  it('counts bots at the rate of scripts/count-fans.mjs', () => {
    expect(BOT_RATE).toEqual(COUNT_FANS_BOT_RATE)
  })
})

describe('AgentLine and WhoMoved: who trades, around the Pusher (R2b, spec 5.3)', () => {
  const other = '9v2ZmruntFtM4HmUFNq3Nn3rpXhV3uh8FmyRWafVbcHN'

  it('reads the wallet from the activity, and links /agent', () => {
    const a = activity({ agent: { ...tally(12, '840'), wallet: other }, fans: tally(3, '45') })
    const html = renderToStaticMarkup(<AgentLine activity={a} />)
    expect(html).toContain(`<p>${AGENT_DISCLOSURE} <a `)
    expect(html).toMatch(/<a [^>]*href="\/agent"[^>]*>How the agent works<\/a>/)
    expect(html).toContain(`href="${explorerAddress(other).replace(/&/g, '&amp;')}"`)
    // The link's name is its visible text (WCAG 2.5.3).
    expect(html).toMatch(/<a [^>]*rel="noreferrer"[^>]*>Wallet 9v2Z…bcHN<\/a>/)
    expect(html).not.toContain('aria-label')
    expect(html).not.toContain(REFERENCE_AGENT_WALLET.slice(0, 4))
    // R5's 12 px floor, in the ash of a secondary line.
    expect(html).toMatch(/^<div[^>]*class="[^"]*text-12 font-mono text-ink-muted/)
    // The counts moved up, into WhoMoved, right after the price.
    expect(html).not.toContain('Moves:')
  })

  it('says who moved the price in two lines: sans 13, then the mono 12 tally', () => {
    const a = activity({ agent: { ...tally(22, '840'), wallet: other } })
    const html = renderToStaticMarkup(<WhoMoved activity={a} trading />)
    expect(html).toMatch(
      /<p class="text-13[^"]*">Until fans trade, our disclosed bot sets this price from our win model\. Your call moves it\.<\/p>/,
    )
    expect(html).toMatch(
      /<p class="font-mono text-12[^"]*">No fan trades yet: be the first to move it · our bot 22 · fans 0<\/p>/,
    )
  })

  it('invites a fan only while the market trades', () => {
    const a = activity({ agent: { ...tally(6, '600'), wallet: other } })
    expect(renderToStaticMarkup(<WhoMoved activity={a} trading />)).toContain('be the first')
    expect(renderToStaticMarkup(<WhoMoved activity={a} trading={false} />)).not.toContain(
      'be the first',
    )
  })
})

describe('AgentNote: the line under the board on / (R2b)', () => {
  it('discloses the agent and links /agent', () => {
    const html = renderToStaticMarkup(<AgentNote />)
    expect(html).toContain(
      'Until fans trade, a disclosed Horagon agent sets prices from our win model, within per-game caps, so a price can stand still. It never counts as a fan.',
    )
    expect(html).toMatch(/<a [^>]*href="\/agent"[^>]*>How the agent works<\/a><\/p>$/)
    expect(html.startsWith('<p')).toBe(true)
  })

  it('renders on / after the board, from the server page', () => {
    const page = read(WEB, 'app', 'page.tsx')
    expect(page).toMatch(/^import \{ AgentNote \} from '\.\.\/components\/chrono\/agent-line'$/m)
    const board = page.indexOf('<TonightBoard')
    expect(board).toBeGreaterThan(0)
    expect(page.indexOf('<AgentNote />')).toBeGreaterThan(board)
    // No client JS: agent-line.tsx is not a client module of its own.
    expect(read(WEB, 'components', 'chrono', 'agent-line.tsx')).not.toContain("'use client'")
  })
})

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')

const beat = (over: Partial<AgentBeat> = {}): AgentBeat => ({
  dryRun: false,
  stopped: false,
  heartbeatAgeSecs: 12,
  ...over,
})

const LIVE = 'Its heartbeat says it trades live now: it sends the swaps it decides.'
const DRY = 'Its heartbeat says it runs as a dry run now: it decides and sends nothing.'

describe("/agent: the agent's mode, from its heartbeat only", () => {
  /** The page as the server renders it, with `initialAgent` answering `answer`. */
  const page = async (answer: AgentBeat | null | undefined) => {
    vi.mocked(initialAgent).mockResolvedValue(answer)
    return textOf(renderToStaticMarkup(await AgentPage()))
  }

  it('says live or dry run from a fresh heartbeat, on the server-rendered page', async () => {
    const live = await page(beat())
    expect(live).toContain(LIVE)
    expect(live).not.toContain('dry run')
    expect(await page(beat({ dryRun: true }))).toContain(DRY)
  })

  it('says nothing about the mode without a heartbeat, a late API, a stop or a stale beat', async () => {
    for (const answer of [
      null,
      undefined,
      beat({ stopped: true }),
      beat({ heartbeatAgeSecs: AGENT_FRESH_SECS + 1 }),
    ]) {
      const text = await page(answer)
      expect(text, JSON.stringify(answer)).not.toMatch(/heartbeat says|dry run|live now/)
      expect(text).toContain('One team wallet, run as its own process beside the keeper.')
    }
    expect(agentModeLine(beat({ heartbeatAgeSecs: AGENT_FRESH_SECS }))).toBe(LIVE)
  })

  it('no longer claims a mode in a fixed sentence', () => {
    const text = textOf(renderToStaticMarkup(<AgentView beat={null} />))
    expect(text).not.toContain('It starts in a dry run')
    expect(text).not.toContain('Off unless enabled')
    for (const file of [
      read(WEB, 'components', 'agent-view.tsx'),
      read(WEB, 'app', 'agent', 'page.tsx'),
    ]) {
      expect(file).not.toMatch(/starts in a dry run|Off unless enabled/)
    }
  })

  it('says in the README that the agent runs live, not that it has traded', () => {
    // A live run sends the swaps it decides, and it may decide none: on 2026-11-27 its wallet,
    // which /agent links on the explorer, held no swap, so the README names the mode only.
    const readme = read(WEB, '..', '..', 'README.md')
    expect(readme).toContain('After a dry run it has run live since 2026-11-27')
    expect(readme).not.toMatch(/traded live/)
  })
})

describe('/agent: how the reference agent works (R2b)', () => {
  const html = renderToStaticMarkup(<AgentView beat={null} />)
  const text = textOf(html)
  const p = AGENT_PARAMS
  const pct = (x: number) => `${Math.round(x * 100)}%`
  // The share of the limits held back at the start of Q4: a quarter of regulation left.
  const heldAtQ4 = (1 - p.paceHead) * 0.25 ** p.paceGamma

  it('has its title and description, in its share preview too', () => {
    // The page is the agents board now (docs/fleet-and-proof.md 4.7); this view sits under it.
    const description =
      "Every agent built to trade Horagon's markets: Horagon's reference bot, its fleet, and any outside agent once it trades. What each does, and how close its trades moved prices to the result."
    expect(metadata.title).toBe('Agents')
    expect(metadata.description).toBe(description)
    expect(metadata.openGraph).toMatchObject({ title: 'Agents · Horagon', description })
    expect(metadata.twitter).toMatchObject({ title: 'Agents · Horagon', description })
    expect(text).toContain('How horagon:bot works')
  })

  it("keeps the site's share image, which its own preview would otherwise drop", () => {
    // A page's openGraph and twitter replace the layout's, file images included, so /agent names
    // the root card (app/opengraph-image.tsx, app/twitter-image.tsx) itself. No route of its own.
    const card = { width: 1200, height: 630, alt: ogAlt }
    expect(metadata.openGraph?.images).toEqual([{ url: '/opengraph-image', ...card }])
    expect(metadata.twitter?.images).toEqual([{ url: '/twitter-image', ...card }])
    expect(existsSync(join(WEB, 'app', 'agent', 'opengraph-image.tsx'))).toBe(false)
    expect(existsSync(join(WEB, 'app', 'agent', 'twitter-image.tsx'))).toBe(false)
  })

  it('shows the full wallet, linked to the explorer', () => {
    expect(text).toContain(REFERENCE_AGENT_WALLET)
    expect(html).toContain(
      `href="${explorerAddress(REFERENCE_AGENT_WALLET).replace(/&/g, '&amp;')}"`,
    )
  })

  it('shows the memo: its program, no accounts, horagon:bot, and none on claims', () => {
    expect(text).toContain('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
    expect(text).toContain('horagon:bot')
    expect(text).toContain('no accounts')
    expect(text).toContain('Claims carry no memo.')
  })

  it('states every rule with the numbers of AGENT_PARAMS', () => {
    for (const words of [
      `every ${p.intervalSecs} s`,
      `in the last ${p.endBufferSecs / 60} min before`,
      '3 h after tip-off',
      'The market itself closes at our first read of the final, a few seconds to minutes after the last play.',
      'once it reaches one, the price can stand still while the game goes on',
      'at a 0:00 clock in the 4th quarter or overtime',
      `in the last ${p.modelMaxAgeSecs} s`,
      `in the last ${p.fanLagSecs} s that it has seen`,
      "the keeper's stored trades and the market's newest transactions on chain",
      'A swap it has not seen yet does not hold it back.',
      `over ${p.band}`,
      `${p.stopShort} short of the model`,
      `${p.maxPerSwapUsdc} mUSDC cap`,
      `${p.maxPerSwapUsdc} mUSDC a swap`,
      `${p.maxPerGameUsdc.toLocaleString('en-US')} mUSDC and ${p.maxSwapsPerGame} swaps a market`,
      `for ${p.anomalyHoldSecs / 60} min`,
      `${pct(p.paceHead)} of its limits at tip-off`,
      `${pct(heldAtQ4)} is still there when the 4th quarter starts`,
      `an average of the model's last ${p.smoothReads} readings`,
      `within ${p.reverseHoldSecs / 60} min of its last buy`,
      `${pct(p.otExtra)} to both limits`,
      'never sells',
      'never uses the sponsor',
    ]) {
      expect(text, words).toContain(words)
    }
    expect(p.hornFromPeriod).toBe(4)
  })

  it('says why it never counts and how this site counts', () => {
    for (const words of [
      'Team is checked first',
      'team-burner',
      'node scripts/count-fans.mjs',
      'whatever its memo',
      `${BOT_RATE.swaps} swaps on this game within ${BOT_RATE.seconds} s`,
      'live display',
    ]) {
      expect(text, words).toContain(words)
    }
  })

  it('links the sources on the public repo', () => {
    const repo = 'https://github.com/horagon-labs/horagon/blob/main'
    for (const path of [
      'docs/metrics.md',
      'docs/metrics-wallets.json',
      'apps/keeper/src/agent',
      'README.md#reference-agent',
    ]) {
      expect(html).toContain(`href="${repo}/${path}"`)
    }
  })

  it('leads with the agents board, and keeps the page when the board is late', async () => {
    vi.mocked(initialAgent).mockResolvedValue(null)
    vi.mocked(initialAgents).mockResolvedValue(undefined)
    const late = textOf(renderToStaticMarkup(await AgentPage()))
    expect(late).toContain('Agents')
    expect(late).toContain('The board did not load in time. Reload to try again.')
    expect(late).toContain('How horagon:bot works')
    vi.mocked(initialAgents).mockResolvedValue({
      asOf: 1,
      method: 'brier-before-after-v1',
      agents: [
        {
          wallet: REFERENCE_AGENT_WALLET,
          name: 'horagon:bot',
          kind: 'reference-agent',
          title: 'Win model',
          strategy: 'Trades toward our win model.',
          swaps: 3,
          games: 1,
          volumeUsdc: '60',
          firstTs: 1,
          lastTs: 1,
          calibration: { scored: 0, brierBefore: null, brierAfter: null },
        },
      ],
    })
    const ok = textOf(renderToStaticMarkup(await AgentPage()))
    expect(ok).not.toContain('did not load')
    expect(ok).toContain('Calibration is a measurement, not a ranking')
    expect(ok.indexOf('Calibration is a measurement')).toBeLessThan(
      ok.indexOf('How horagon:bot works'),
    )
  })

  it('renders per request through the API, with no client module', () => {
    const src = read(WEB, 'app', 'agent', 'page.tsx')
    expect(src).toContain('await connection()')
    expect(src).toMatch(
      /^import \{ initialAgent, initialAgents \} from '\.\.\/\.\.\/lib\/server\/api'$/m,
    )
    expect(src).toContain('Promise.all([initialAgents(), initialAgent()])')
    expect(src).toContain('<AgentView beat={beat} />')
    const view = read(WEB, 'components', 'agent-view.tsx')
    for (const s of [src, view]) expect(s).not.toContain("'use client'")
    expect(view).toMatch(/^import \{ REFERENCE_AGENT_WALLET \} from '@horagon\/sdk'$/m)
    // initialAgent reads GET /health's `agent`, which the API builds from the agent heartbeat.
    expect(read(WEB, 'lib', 'server', 'api.ts')).toContain('serverClient().health()')
  })
})
