// /limits and the /verify index (first screen v2 §5.1, §5.2, S10): both program ids in full, a
// cited source for every fact (each repo anchor checked against the docs it names), no "N of M"
// beside the record's counts, the check-error codes by id, and GET /verify answering 307.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HORAGON_PROGRAM_ID, type Night, NightSchema, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import { HORAGON_ERROR_CODES } from '@horagon/sdk/errors'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Mock } from 'vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LimitsPage from '../app/limits/page'
import { GET } from '../app/verify/route'
import { limitsAnchor } from '../components/chrono/call-result'
import { LongId } from '../components/long-id'
import {
  AUTO_PROPOSE,
  AUTO_PROPOSE_AS_OF,
  botFacts,
  CHALLENGE_WINDOW,
  CHECK_ERRORS,
  CHECK_SENTENCES,
  LIMITS_TITLE,
  proposingSentences,
  REPO,
  SOURCES,
} from '../lib/limits'
import { latestStory, peekRecord } from '../lib/server/api'
import { NO_RESULT_TARGET, verifyIndexTarget } from '../lib/server/verify-index'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('../lib/server/api', () => ({ peekRecord: vi.fn(), latestStory: vi.fn() }))

const ROOT = join(import.meta.dirname, '..', '..', '..')
const night = (name: string): Night =>
  NightSchema.parse(
    JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'nights', name), 'utf8')),
  )
const REAL = night('2026-11-25.night.json')
const STORY = { night: REAL, game: REAL.games[0] as Night['games'][number] }
const TOLD = {
  date: REAL.date,
  upsets: 0,
  rows: [
    {
      market: 'MkT1111111111111111111111111111111111111111',
      winner: 'MIN',
      loser: 'OKC',
      winScore: 113,
      loseScore: 106,
      id: 'nba-401909320',
      openedBps: 2_819,
      closed: 0.77,
      moved: true,
      upset: true,
      overtime: false,
      tipoff: '2026-11-26T01:00:00Z',
    },
  ],
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')

async function page(record: { markets: number; final: number } | null, told = true) {
  ;(peekRecord as Mock).mockReturnValue(record)
  ;(latestStory as Mock).mockResolvedValue(
    told ? { told: TOLD, story: STORY } : { told: null, story: null },
  )
  return renderToStaticMarkup(await LimitsPage())
}

describe('/limits (§5.2)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('names itself and shows both program ids unshortened, from the SDK', async () => {
    const html = await page({ markets: 14, final: 12 })
    expect(html).toContain(`<h1 class="text-display font-medium text-ink">${LIMITS_TITLE}</h1>`)
    for (const id of [HORAGON_PROGRAM_ID.toBase58(), PM_AMM_PROGRAM_ID.toBase58()]) {
      // The screen-reader copy, whole; the drawn groups rejoin to the same id.
      expect(html).toContain(`<p class="sr-only">${id}</p>`)
      const at = html.indexOf(`data-long-id="${id}"`)
      expect(at).toBeGreaterThan(-1)
      const groups = /data-groups="true">(.*?)<\/p>/.exec(html.slice(at))?.[1] ?? ''
      expect(groups.replace(/<[^>]+>/g, '')).toBe(id)
      expect(html).not.toContain(`${id.slice(0, 4)}…`)
    }
  })

  it('cites a source under every fact, and every repo source exists in this repository', async () => {
    const html = await page({ markets: 14, final: 12 })
    const facts = html.split('data-fact="true"').slice(1)
    expect(facts.length).toBeGreaterThanOrEqual(12)
    // Each fact's own Cite comes before the next fact starts.
    for (const f of facts) expect(f).toContain('data-source="true"')
    expect(html.split('data-source="true"').length - 1).toBe(facts.length)
    const slug = (h: string) =>
      h
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-')
    const sources = [...Object.values(SOURCES)].map((s) =>
      typeof s === 'function' ? s(REAL.date) : s,
    )
    for (const s of sources) {
      if (!s.href?.startsWith(REPO)) continue
      const [path, anchor] = s.href
        .replace(`${REPO}/blob/main/`, '')
        .replace(REPO, 'README.md')
        .split('#')
      const doc = readFileSync(join(ROOT, path as string), 'utf8')
      if (anchor) {
        const heads = [...doc.matchAll(/^#{1,4} (.+)$/gm)].map((m) => slug(m[1] as string))
        expect(heads, s.href).toContain(anchor)
      }
    }
  })

  it('states the record counts apart, never as "N of M", and drops them when cold', async () => {
    const warm = text(await page({ markets: 14, final: 12 }))
    expect(warm).toContain('12 results final on chain , each with its evidence hash.')
    expect(warm).toContain('14 markets created . A market counts from its creation')
    expect(warm).not.toMatch(/\b12 of 14\b|\b12 \/ 14\b/)
    const cold = await page(null)
    expect(cold).not.toContain('final on chain')
    expect(cold).not.toContain('markets created')
    expect(cold).toContain('data-checks')
  })

  it('says what the keeper does: it auto-proposes after a second-source check, never "by hand" or "dry run"', async () => {
    const html = text(await page({ markets: 14, final: 12 }))
    expect(html).toContain(text(proposingSentences().join(' ')))
    expect(html).toContain(
      `As of ${AUTO_PROPOSE_AS_OF}, the keeper proposes each final NBA result itself`,
    )
    expect(html).toContain('balldontlie')
    expect(html).toContain('if not, it proposes nothing and pages a guardian')
    expect(html).toContain(
      "once the market's end time, 3 h after the scheduled tip-off, has passed",
    )
    expect(html).toContain('ESPN has shown the final for 60 s')
    expect(html).toContain('silent 10 min later, the keeper proposes without it')
    expect(html).toContain('with no second source set up, it does so at once')
    expect(html).toContain("A postponed game's result is proposed by a guardian.")
    expect(html).toContain(`Then a ${CHALLENGE_WINDOW} challenge window runs`)
    expect(html).not.toMatch(/NBA results are proposed by hand|dry-run mode|sends nothing/)
  })

  it("takes the auto-propose timings from the keeper's planner (DEFAULT_TIMINGS)", () => {
    const src = readFileSync(join(ROOT, 'apps', 'keeper', 'src', 'planner.ts'), 'utf8')
    const block = src.slice(src.indexOf('export const DEFAULT_TIMINGS'))
    const value = (key: string) =>
      Number(new RegExp(`\\b${key}: ([\\d_]+),`).exec(block)?.[1]?.replace(/_/g, ''))
    expect(value('finalStableSecs')).toBe(AUTO_PROPOSE.finalStableSecs)
    expect(value('secondSourceWaitSecs')).toBe(AUTO_PROPOSE.secondSourceWaitSecs)
    // The planner's propose decisions the sentences name: match proposes, mismatch holds,
    // a silent second source proposes unchecked.
    expect(src).toContain("case 'mismatch':\n      return {\n        type: 'hold',")
    expect(src).toContain("check: 'unchecked', reason: 'pending'")
    expect(src).toContain("check: 'match', reason: 'match'")
    // No second source set up proposes unchecked at once; a postponed result is a guardian's.
    expect(src).toContain("check: 'unchecked', reason: 'off'")
    expect(src).toContain(
      "if (draft.status !== 'final') return 'a postponed result is proposed by hand'",
    )
  })

  it("lists the 7 checks in lib/verify.ts's order and every error code by id", async () => {
    const html = await page(null)
    const src = readFileSync(join(import.meta.dirname, '..', 'lib', 'verify.ts'), 'utf8')
    const union = src.slice(src.indexOf('export type CheckId ='), src.indexOf('/** Pass or fail'))
    const ids = [...union.matchAll(/'([a-z]+)'/g)].map((m) => m[1])
    expect(ids).toHaveLength(7)
    expect(Object.keys(CHECK_SENTENCES)).toEqual(ids)
    for (const e of CHECK_ERRORS) expect(html).toContain(`id="error-${e.code}"`)
    for (const code of ['RPC_UNREACHABLE', 'HASH_MISMATCH', 'NOT_CANONICAL']) {
      expect(html).toContain(`id="error-${code}"`)
    }
  })

  it("derives the bot's facts from the night, and says the bot and the pool are team money", async () => {
    const html = text(await page(null))
    const bot = botFacts(REAL)
    expect(bot).not.toBeNull()
    expect(html).toContain(`were its own`)
    expect(html).toContain(`${bot?.allSwaps}`)
    expect(html).toContain('The bot and the pool are both team money.')
    expect(html).toContain('It has no real value, and there are no prizes.')
  })

  it("counts Horagon's fleet agents' swaps apart from the bot's", () => {
    const games = REAL.games.map((g, i) =>
      i === 0 ? { ...g, calls: { ...g.calls, others: g.calls.others + 7, fleet: 7 } } : g,
    )
    const bot = botFacts({ ...REAL, games })
    expect(bot?.fleetSwaps).toBe(7)
    expect(bot?.allSwaps).toBe((botFacts(REAL)?.allSwaps ?? 0) + 7)
    expect(botFacts(REAL)?.fleetSwaps).toBe(0)
  })

  it('links each result to /verify by its market with a plain <a>, or says there is none', async () => {
    const html = await page(null)
    expect(html).toContain(`<a href="/verify/${TOLD.rows[0]?.market}"`)
    const empty = await page(null, false)
    expect(empty).toContain('data-results-empty')
    expect(empty).toContain('id="check"')
  })

  it('never says there is no result from a read that failed or was late (§10)', async () => {
    ;(peekRecord as Mock).mockReturnValue(null)
    ;(latestStory as Mock).mockResolvedValue({ told: null, story: null, unknown: true })
    const html = renderToStaticMarkup(await LimitsPage())
    expect(html).toContain('data-results-unknown')
    expect(html).not.toContain('data-results-empty')
    expect(text(html)).not.toMatch(/No result to list/)
  })
})

describe('LongId (§8.4)', () => {
  it('groups by 4, 8 a row in a 284 px column, aria-hidden, with one full copy for screen readers', () => {
    const id = HORAGON_PROGRAM_ID.toBase58()
    const html = renderToStaticMarkup(<LongId value={id} label="Program" />)
    expect(html).toContain('max-w-[18ch]')
    // A container query on the groups' own column, not the viewport (§8.4 inside a card).
    expect(html).toContain('@container')
    expect(html).toContain('@min-[284px]:max-w-[36ch]')
    expect(html).toMatch(/<p aria-hidden="true" class="ledger [^"]*" data-groups="true">/)
    expect(html.match(/<span class="mr-\[0.5ch\] inline-block">/g)).toHaveLength(
      Math.ceil(id.length / 4),
    )
    // No space between groups: a selection copies the id exactly.
    expect(html).not.toMatch(/<\/span>\s+<span/)
  })
})

describe('GET /verify (§5.1): 307 to the latest result, or to /limits#check', () => {
  it('answers 307 with a path, never a host, and no-store', async () => {
    ;(latestStory as Mock).mockResolvedValue({ told: TOLD, story: STORY })
    const res = await GET()
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(`/verify/${STORY.game.market}`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    ;(latestStory as Mock).mockResolvedValue({ told: null, story: null })
    const none = await GET()
    expect(none.status).toBe(307)
    expect(none.headers.get('location')).toBe(NO_RESULT_TARGET)
  })

  it('falls back from the story to the told night, then to limits', () => {
    expect(verifyIndexTarget(null, TOLD)).toBe(`/verify/${TOLD.rows[0]?.market}`)
    expect(verifyIndexTarget(null, { rows: [] })).toBe('/limits#check')
  })
})

describe('/limits carries every anchor a failed send links to (S6 x S10)', () => {
  it('has an entry, by id, for every code LandedFailedBox can link', async () => {
    const html = await page({ markets: 14, final: 12 })
    for (const code of HORAGON_ERROR_CODES) {
      const anchor = limitsAnchor(code)
      expect(anchor, code).not.toBeNull()
      expect(html, code).toContain(`id="${anchor}"`)
    }
  })
})
