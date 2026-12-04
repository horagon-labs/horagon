// The share images in the poster frame (components/og/poster.tsx, posters.tsx): every page that
// can be shared draws its own card, at 1200 × 630, with the play-money strip; a count or a score
// comes from the page's own read, and without that read the card keeps its words, draws no number
// and is kept by nobody.
import { type Proof, ProofSchema } from '@horagon/sdk'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cardHost } from '../components/og/poster'
import {
  AgentPoster,
  LimitsPoster,
  PracticePoster,
  StudyPoster,
  VerifyPoster,
} from '../components/og/posters'
import { detail } from '../lib/chrono/fixtures'
import { UNREAD_CACHE_CONTROL } from '../lib/og-card'
import { OG_READ_MS } from '../lib/server/initial'
import type { VerifyTarget } from '../lib/verify-target'

const server = vi.hoisted(() => ({ proofWithin: vi.fn(), verifyTarget: vi.fn() }))
vi.mock('../lib/server/api', () => server)

const agentImage = (await import('../app/agent/opengraph-image')).default
const agentTwitter = await import('../app/agent/twitter-image')
const studyImage = (await import('../app/study/opengraph-image')).default
const limitsImage = (await import('../app/limits/opengraph-image')).default
const practiceImage = (await import('../app/practice/opengraph-image')).default
const verifyImage = (await import('../app/verify/[market]/opengraph-image')).default

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const MARKET = 'FstYaXi4ypVrj5ZsuLbPc7fznVkVixxPjV9TfV1Pcj3o'

async function isCard(res: Response): Promise<void> {
  expect(res.status).toBe(200)
  const bytes = new Uint8Array(await res.arrayBuffer())
  expect([...bytes.slice(0, 8)]).toEqual(PNG)
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630])
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const PROOF: Proof = ProofSchema.parse({
  asOf: 1_796_391_021,
  markets: { created: 67, final: 67 },
  nights: { count: 9, first: '2026-11-24', last: '2026-12-03' },
  txs: {
    total: 2525,
    creates: 67,
    halts: 55,
    proposals: 67,
    finals: 67,
    recycles: 67,
    swaps: 2202,
  },
  swaps: { referenceAgent: 2118, fleet: 28, outsideAgents: 0, otherTeam: 12, bots: 0, fans: 44 },
  volumeUsdc: { total: '89596.794344', agents: '86688.794344', fans: '2680' },
  fans: { wallets: 5 },
  agents: { trading: 6, fleet: 5, outside: 0 },
  tape: [],
})

/** WAS @ MIA, 121–125, as /verify/[market] reads it. */
const target = (status: string, game: 'final' | 'live' = 'final'): VerifyTarget =>
  ({
    gameId: 'nba-401910086',
    away: 'WAS',
    home: 'MIA',
    resolution: { status },
    game: detail({
      away: 'WAS',
      home: 'MIA',
      status: game,
      awayScore: 121,
      homeScore: 125,
      scheduledTipoff: '2026-12-04T00:30:00.000Z',
    }),
    night: null,
  }) as unknown as VerifyTarget

beforeEach(() => {
  server.proofWithin.mockReset()
  server.verifyTarget.mockReset()
})

describe('the poster cards: words, one picture, the strip', () => {
  const host = 'horagon.xyz'
  const cards = {
    agent: renderToStaticMarkup(<AgentPoster proof={PROOF} host={host} />),
    study: renderToStaticMarkup(<StudyPoster proof={PROOF} host={host} />),
    limits: renderToStaticMarkup(<LimitsPoster host={host} />),
    practice: renderToStaticMarkup(<PracticePoster host={host} />),
    verify: renderToStaticMarkup(<VerifyPoster target={target('recycled')} host={host} />),
  }

  it('ends every card on the play-money line and the address', () => {
    for (const html of Object.values(cards)) {
      expect(html).toContain(PLAY_MONEY_NOTICE)
      expect(text(html)).toContain('horagon.xyz')
      expect(text(html)).not.toMatch(/!|\bbet\b|\bodds\b|\bwager/i)
    }
  })

  it('counts the disclosed agents’ swaps from GET /proof, as the proof strip does', () => {
    const t = text(cards.agent)
    expect(t).toContain('Agents trade in the open.')
    expect(t).toContain('2,146 swaps by disclosed agents')
    expect(t).toContain('6 agent wallets traded in 7 days')
  })

  it('counts one opening price on chain per NBA market created', () => {
    expect(text(cards.study)).toContain('67 opening prices on chain')
  })

  it('stops the needle at a brass pin on /limits, and puts the replay speed on /practice', () => {
    expect(cards.limits).toContain('data-stop-pin')
    expect(text(cards.limits)).toContain('Where the guarantee stops.')
    expect(text(cards.practice)).toContain('6×')
    expect(text(cards.practice)).toContain('replayed 6× faster')
  })

  it('draws a final score winner first, with where the result stands', () => {
    const t = text(cards.verify)
    expect(t).toContain('Check it yourself.')
    expect(t.indexOf('MIA 125')).toBeGreaterThan(-1)
    expect(t.indexOf('MIA 125')).toBeLessThan(t.indexOf('WAS 121'))
    expect(t).toContain('Final on chain · Thu, Dec 3')
  })

  it('draws no number without a read, and no score before the final', () => {
    for (const html of [
      renderToStaticMarkup(<AgentPoster proof={null} host={host} />),
      renderToStaticMarkup(<StudyPoster proof={null} host={host} />),
      renderToStaticMarkup(<VerifyPoster target={undefined} host={host} />),
      renderToStaticMarkup(<VerifyPoster target={target('open', 'live')} host={host} />),
    ]) {
      expect(text(html)).not.toMatch(/2,146|67|125|121/)
      expect(html).not.toContain('data-needle')
    }
  })

  it('names the public host without www, and nothing in a build with no public URL', () => {
    expect(cardHost('https://www.horagon.xyz')).toBe('horagon.xyz')
    expect(cardHost('https://horagon.vercel.app')).toBe('horagon.vercel.app')
    expect(cardHost(undefined)).toBeNull()
    expect(cardHost('not a url')).toBeNull()
  })
})

describe('the poster routes: drawn by next/og at 1200 × 630', () => {
  it('reads the proof within OG_READ_MS, and keeps a card a minute', async () => {
    server.proofWithin.mockResolvedValue(PROOF)
    for (const image of [agentImage, studyImage]) {
      const res = (await image()) as Response
      await isCard(res)
      expect(res.headers.get('cache-control')).toBe('public, no-transform, max-age=60')
    }
    expect(server.proofWithin).toHaveBeenCalledWith(OG_READ_MS)
    expect(agentTwitter.default).toBe(agentImage)
    expect(agentTwitter.dynamic).toBe('force-dynamic')
  })

  it('keeps no card drawn without the proof', async () => {
    server.proofWithin.mockResolvedValue(null)
    const res = (await agentImage()) as Response
    await isCard(res)
    expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
  })

  it('draws /limits and /practice with no read', async () => {
    await isCard((await limitsImage()) as Response)
    await isCard((await practiceImage()) as Response)
    expect(server.proofWithin).not.toHaveBeenCalled()
  })

  it('keeps a settled result a year, a late read never, and asks nothing for a bad address', async () => {
    const params = (market: string) => ({ params: Promise.resolve({ market }) })
    server.verifyTarget.mockResolvedValue(target('recycled'))
    let res = (await verifyImage(params(MARKET))) as Response
    await isCard(res)
    expect(server.verifyTarget).toHaveBeenCalledWith(MARKET, OG_READ_MS)
    expect(res.headers.get('cache-control')).toContain('immutable')
    server.verifyTarget.mockResolvedValue(undefined)
    res = (await verifyImage(params(MARKET))) as Response
    expect(res.headers.get('cache-control')).toBe(UNREAD_CACHE_CONTROL)
    server.verifyTarget.mockClear()
    res = (await verifyImage(params('%E0%A4'))) as Response
    await isCard(res)
    expect(server.verifyTarget).not.toHaveBeenCalled()
    expect(res.headers.get('cache-control')).toBe('public, no-transform, max-age=60')
  })
})
