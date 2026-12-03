// The result read (first screen v2 §6, S11a): the sentence matrix (§6.1), the run's place in it,
// the movement from our record, the evidence's words, the engraving, and the page's HTML with JS
// off. Real data only: the ATL @ BOS market of ET 11-27 as the API served it (test/result-fixtures).
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { HashEngraving } from '../components/hash-engraving'
import { CHECK_ERRORS } from '../lib/limits'
import {
  CHAIN_STATUSES,
  type ChainStatus,
  chainStatus,
  checksFor,
  differingGroups,
  ERROR_BOXES,
  errorBoxOf,
  evidenceView,
  GLOSSARY,
  movement,
  openingSentence,
  openingSentences,
  proposerFromRun,
  proposerOf,
  RUN_STATES,
  type RunState,
  reachable,
  readRun,
  runChain,
  type SentenceFacts,
  seedOf,
  sentenceFacts,
  VERDICTS,
  type Verdict,
} from '../lib/result-read'
import type { Check, VerifyResult } from '../lib/verify'
import { atStatus, DATA, EVIDENCE_BODY, GAME, MARKET, RESOLUTION } from './result-fixtures'

vi.mock('next/server', () => ({ connection: async () => {} }))
vi.mock('../lib/server/api', () => ({ verifyTarget: vi.fn() }))

const PROPOSED_AT = RESOLUTION.proposedAt as number
/** The window as set on chain for this market: proposed_at + 900 s (Config.disputeWindowSecs). */
const WINDOW_END = PROPOSED_AT + 900

const FACTS: SentenceFacts = {
  ...sentenceFacts(seedOf({ ...DATA, resolution: { ...RESOLUTION, challengeEndsAt: WINDOW_END } })),
  passed: 7,
  failure: 'the evidence does not hash to the hash on chain',
  stopped: 'the evidence did not load, so nothing was hashed',
}

const cells = CHAIN_STATUSES.flatMap((c) =>
  RUN_STATES.flatMap((r) => VERDICTS.map((v) => [c, r, v] as [ChainStatus, RunState, Verdict])),
)

describe('the sentence matrix (§6.1)', () => {
  it('has exactly one sentence for every reachable cell, and none for the others', () => {
    let reached = 0
    for (const [c, r, v] of cells) {
      if (reachable(c, r, v)) {
        reached++
        const s = openingSentence(c, r, v, FACTS)
        expect(s.length, `${c} ${r} ${v}`).toBeGreaterThan(20)
        // One cell, one sentence: the same facts give the same words.
        expect(openingSentence(c, r, v, FACTS)).toBe(s)
        expect(s, `${c} ${r} ${v}`).toMatch(/[.]$/)
      } else {
        expect(() => openingSentence(c, r, v, FACTS), `${c} ${r} ${v}`).toThrow(/no sentence/)
      }
    }
    // 8 statuses × (not run, running, failed) unchecked + 8 × 2 finished verdicts + not found.
    expect(reached).toBe(8 * 3 + 8 * 2 + 1)
  })

  it('says "checked" only with a match, and "final" only once the result is final', () => {
    for (const [c, r, v] of cells) {
      if (!reachable(c, r, v)) continue
      const s = openingSentence(c, r, v, FACTS)
      if (v !== 'match') expect(s, `${c} ${r} ${v}`).not.toMatch(/\bchecked\b/i)
      if (c !== 'finalized' && c !== 'recycled') {
        expect(s, `${c} ${r} ${v}`).not.toMatch(/\bfinal\b/i)
      }
    }
  })

  it('says "our record says" until this browser matched, and never claims a check it lacks', () => {
    for (const [c, r, v] of cells) {
      if (!reachable(c, r, v) || c === 'not-found') continue
      const s = openingSentence(c, r, v, FACTS)
      if (r !== 'done') expect(s, `${c} ${r} ${v}`).toMatch(/^Our record says /)
      if (v === 'match') expect(s).not.toMatch(/^Our record says /)
      if (v === 'mismatch') expect(s).toContain('your browser found a mismatch')
    }
  })

  it("holds every sentence a page can end on in the H1's box from the first paint (CLS 0)", () => {
    // Every way a run can end, as lib/verify.ts reports it: all pass, each check failing, the
    // values that can go unread, and an RPC that does not answer.
    const IDS: Check['id'][] = [
      'owner',
      'address',
      'market',
      'hash',
      'canonical',
      'evidence',
      'proposer',
    ]
    const ends = (total: number): Array<VerifyResult | null> => {
      const ids = IDS.slice(0, total)
      const result = (state: (id: Check['id']) => Check['state']): VerifyResult => {
        const checks = ids.map((id) => ({ id, state: state(id), label: id, values: [] }) as Check)
        const kind = checks.some((c) => c.state === 'fail')
          ? 'fail'
          : checks.some((c) => c.state === 'unchecked')
            ? 'unchecked'
            : total === 7
              ? 'match'
              : 'wait'
        return { checks, verdict: { kind, text: '' } } as unknown as VerifyResult
      }
      return [
        null,
        result(() => 'pass'),
        ...ids.map((f) => result((id) => (id === f ? 'fail' : 'pass'))),
        ...(['hash', 'proposer'] as const)
          .filter((u) => ids.includes(u))
          .map((u) => result((id) => (id === u ? 'unchecked' : 'pass'))),
      ]
    }
    const statuses = ['open', 'halted', 'proposed', 'challenged', 'finalized', 'recycled'] as const
    const games = [{ status: 'final' as const }, { status: 'postponed' as const }]
    let checked = 0
    for (const status of statuses) {
      for (const game of games) {
        const base = { ...FACTS, passed: 0, failure: null, stopped: null }
        const held = new Set(openingSentences(status, game, base))
        // Our record, read now and once its window has passed: both stay in the set.
        const nows = status === 'proposed' ? [WINDOW_END - 60, WINDOW_END + 60] : [WINDOW_END]
        for (const now of nows) {
          const chain = chainStatus(status, WINDOW_END, now, game)
          const total = checksFor(chain)
          const shown: string[] = [
            openingSentence(chain, 'not-run', 'unchecked', base),
            openingSentence(chain, 'running', 'unchecked', base),
          ]
          for (const end of ends(total)) {
            const r = readRun(end, end === null)
            if (!reachable(chain, r.run, r.verdict)) continue
            shown.push(openingSentence(chain, r.run, r.verdict, { ...base, ...r }))
          }
          for (const s of shown) {
            expect(held.has(s), `${status} ${game.status} ${now}: ${s}`).toBe(true)
            checked++
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(60)
  })

  it('ends a run that could not finish on one sentence, its reason in the error box', () => {
    // r-polish: the reasons made these the longest sentences, and the H1's box held the longest
    // from the first paint (about 85 px of nothing under the 7 of 7 sentence at 375 px).
    const base = { ...FACTS, passed: 0, failure: null }
    const stops = [
      [null, true],
      ['the evidence did not load, so nothing was hashed', false],
      ['the Config account could not be read, so the proposer was not compared', false],
    ] as const
    for (const chain of ['finalized', 'proposed', 'halted'] as const) {
      const words = stops.map(([stopped]) =>
        openingSentence(chain, 'failed', 'unchecked', { ...base, stopped }),
      )
      expect(new Set(words).size, chain).toBe(1)
      expect(words[0], chain).toMatch(/Your browser could not finish the check\.$/)
    }
    // Each reason a run can stop for has its box, which says why.
    const box = (id: Check['id']) =>
      errorBoxOf(
        { checks: [{ id, state: 'unchecked', label: id, values: [] }] } as unknown as VerifyResult,
        false,
      )?.code
    expect([errorBoxOf(null, true)?.code, box('hash'), box('proposer')]).toEqual([
      'RPC_UNREACHABLE',
      'EVIDENCE_UNREACHABLE',
      'CONFIG_UNREADABLE',
    ])
    // A final result's set: the not-run, running, 7 of 7, seven mismatches and one stop.
    expect(openingSentences('finalized', { status: 'final' }, base)).toHaveLength(11)
  })

  it('keeps the words rules: no "!", no wager words, no "anyone" for a challenge', () => {
    for (const [c, r, v] of cells) {
      if (!reachable(c, r, v)) continue
      const s = openingSentence(c, r, v, FACTS)
      expect(s).not.toMatch(/!|\b(bet|bets|betting|wager|odds|gamble|gambling|luck|lucky)\b/i)
      expect(s).not.toMatch(/anyone can challenge/i)
    }
  })

  it('reads the samples of §6.1 from the real record', () => {
    expect(FACTS.result).toBe('ATL won 87–86')
    expect(openingSentence('finalized', 'done', 'match', FACTS)).toBe(
      'ATL won 87–86. The result is final on chain, and your browser just checked it: 7 of 7.',
    )
    expect(openingSentence('recycled', 'done', 'mismatch', FACTS)).toBe(
      'Our record says ATL won 87–86, but your browser found a mismatch: the evidence does not hash to the hash on chain.',
    )
    expect(openingSentence('recycled', 'failed', 'unchecked', FACTS)).toBe(
      // Why it stopped is the error box's (EVIDENCE_UNREACHABLE), not the H1's.
      'Our record says ATL won 87–86, final on chain. Your browser could not finish the check.',
    )
    expect(openingSentence('recycled', 'running', 'unchecked', FACTS)).toBe(
      'Our record says ATL won 87–86, and the result is final on chain. Your browser is checking that now.',
    )
    expect(openingSentence('proposed', 'not-run', 'unchecked', FACTS)).toBe(
      'Our record says a result has been proposed by the keeper or a guardian: ATL won 87–86. A guardian can challenge it until 11:56 PM ET (04:56 UTC); after that it can be finalized. The check below runs in your browser.',
    )
    expect(openingSentence('window-ended', 'done', 'match', FACTS)).toBe(
      'ATL won 87–86, proposed by the keeper or a guardian, and your browser just checked it: 7 of 7. The challenge window ended at 11:56 PM ET with no challenge, so anyone can now finalize it on chain.',
    )
    expect(openingSentence('challenged', 'done', 'unchecked', FACTS)).toBe(
      'This result is under review. Nothing is settled until a guardian proposes again.',
    )
    expect(openingSentence('halted', 'done', 'unchecked', FACTS)).toBe(
      'Trading stopped on chain. No result is proposed yet. One can go on chain from 11:00 PM ET, 3 h after the scheduled tip-off.',
    )
    expect(openingSentence('not-found', 'not-run', 'unchecked', FACTS)).toBe(
      'There is no Horagon market at this address.',
    )
  })

  it('names Practice results as proposed by the keeper, and never says NBA ones are by hand', () => {
    const practice = { ...FACTS, proposer: proposerOf('PRACTICE') }
    expect(openingSentence('proposed', 'running', 'unchecked', practice)).toContain(
      'proposed by the keeper:',
    )
    // The keeper auto-proposes NBA results since 2026-11-28 (apps/keeper/src/planner.ts); a
    // guardian proposes a held or challenged one. Neither is "by hand" alone.
    expect(FACTS.proposer).toBe('the keeper or a guardian')
    for (const [c, r, v] of cells) {
      if (reachable(c, r, v)) expect(openingSentence(c, r, v, FACTS)).not.toContain('by hand')
    }
    // The glossary's keeper proposes too, as /limits says, and its key is the check's attestor.
    const keeper = GLOSSARY.find((g) => g.term === 'keeper')?.gloss
    expect(keeper).toContain('proposes the result')
    expect(keeper).toContain('The check calls its key the attestor.')
  })

  it("names who proposed once the run's proposer check passed, and hedges before or without it", () => {
    const KEY = 'AtTeStoR1111111111111111111111111111111111'
    const proposer = (state: Check['state'], role: string): Check[] => [
      {
        id: 'proposer',
        label: 'proposer',
        state,
        values: [
          { name: 'Allowed', value: 'the attestor or a guardian, as Config names them' },
          { name: 'Proposer', value: `${KEY} (${role})` },
        ],
      },
    ]
    expect(proposerFromRun(proposer('pass', 'automated attestor'))).toBe('the keeper')
    expect(proposerFromRun(proposer('pass', 'guardian'))).toBe('a guardian')
    expect(proposerFromRun(proposer('fail', 'not the attestor or a guardian'))).toBeNull()
    expect(
      proposerFromRun(proposer('unchecked', 'the Config account could not be read')),
    ).toBeNull()
    expect(proposerFromRun([])).toBeNull()
    expect(proposerFromRun(undefined)).toBeNull()
    const byKeeper = { ...FACTS, proposer: 'the keeper' }
    expect(openingSentence('window-ended', 'done', 'match', byKeeper)).toBe(
      'ATL won 87–86, proposed by the keeper, and your browser just checked it: 7 of 7. The challenge window ended at 11:56 PM ET with no challenge, so anyone can now finalize it on chain.',
    )
  })
})

const check = (id: Check['id'], state: Check['state']): Check => ({
  id,
  label: id,
  state,
  values: [],
})
const result = (checks: Check[], kind: VerifyResult['verdict']['kind']): VerifyResult => ({
  status: 'recycled',
  checks,
  verdict: { kind, text: '' },
  evidenceUri: null,
  curl: null,
  windowEndsAt: WINDOW_END,
})
const ALL = ['owner', 'address', 'market', 'hash', 'canonical', 'evidence', 'proposer'] as const

describe("the run's place in the matrix", () => {
  it('reads a match, a mismatch, an unloaded evidence and an RPC that did not answer', () => {
    expect(
      readRun(
        result(
          ALL.map((id) => check(id, 'pass')),
          'match',
        ),
        false,
      ),
    ).toMatchObject({
      run: 'done',
      verdict: 'match',
      passed: 7,
    })
    const bad = ALL.map((id) => check(id, id === 'hash' ? 'fail' : 'pass'))
    expect(readRun(result(bad, 'fail'), false)).toMatchObject({
      run: 'done',
      verdict: 'mismatch',
      failure: 'the evidence does not hash to the hash on chain',
    })
    const unloaded = ALL.map((id) => check(id, id === 'hash' ? 'unchecked' : 'pass'))
    expect(readRun(result(unloaded, 'unchecked'), false)).toMatchObject({
      run: 'failed',
      verdict: 'unchecked',
      stopped: 'the evidence did not load, so nothing was hashed',
    })
    expect(readRun(null, true)).toMatchObject({ run: 'failed', verdict: 'unchecked' })
    // A run with nothing proposed compared the account only: unchecked, never a match.
    expect(
      readRun(result([check('owner', 'pass'), check('address', 'pass')], 'wait'), false),
    ).toMatchObject({ run: 'done', verdict: 'unchecked' })
  })

  it('takes the status the chain gave over our record, and reads a window past its end', () => {
    expect(chainStatus('proposed', WINDOW_END, WINDOW_END - 1)).toBe('proposed')
    expect(chainStatus('proposed', WINDOW_END, WINDOW_END)).toBe('window-ended')
    expect(chainStatus('halted', null, 0, { status: 'postponed' })).toBe('void')
    expect(chainStatus(null, null, 0)).toBe('not-found')
    expect(
      runChain('proposed', { status: 'finalized', windowEndsAt: WINDOW_END }, WINDOW_END + 9),
    ).toBe('finalized')
    expect(runChain('recycled', null, 0)).toBe('recycled')
  })

  it('opens the error box by the code of what stopped the run (§10.1), with /limits titles', () => {
    expect(errorBoxOf(null, true)?.code).toBe('RPC_UNREACHABLE')
    const unloaded = ALL.map((id) => check(id, id === 'hash' ? 'unchecked' : 'pass'))
    expect(errorBoxOf(result(unloaded, 'unchecked'), false)?.code).toBe('EVIDENCE_UNREACHABLE')
    const bad = ALL.map((id) => check(id, id === 'hash' ? 'fail' : 'pass'))
    expect(errorBoxOf(result(bad, 'fail'), false)?.code).toBe('HASH_MISMATCH')
    expect(
      errorBoxOf(
        result(
          ALL.map((id) => check(id, 'pass')),
          'match',
        ),
        false,
      ),
    ).toBeNull()
    for (const [code, box] of Object.entries(ERROR_BOXES)) {
      const limits = CHECK_ERRORS.find((e) => e.code === code)
      expect(limits?.title, code).toBe(box.title)
      // One wording on both pages: the hint too, word for word.
      expect(limits?.hint, code).toBe(box.hint)
    }
  })
})

describe('the movement, from our record (§6 item 6)', () => {
  it('reads ATL @ BOS step by step, in ET and UTC, each chain step with its transaction', () => {
    const steps = movement(DATA, 1_796_035_872)
    expect(steps.map((s) => [s.label, s.time, s.note, s.state])).toEqual([
      ['Opened', '7:00 PM ET · 00:00:08 UTC', null, 'done'],
      ['Scheduled tip-off', '8:00 PM ET · 01:00:00 UTC', null, 'done'],
      ['Our first read of the final', '10:24 PM ET · 03:24:36 UTC', '(our score feed)', 'done'],
      ['Closed on chain', '10:24 PM ET · 03:24:40 UTC', '4 s later', 'done'],
      ['Proposed by the keeper or a guardian', '11:41 PM ET · 04:41:08 UTC', null, 'done'],
      ['Final on chain, after the challenge window', null, null, 'done'],
      ['House seed returned', null, null, 'now'],
    ])
    const sigs = [
      RESOLUTION.createSig,
      null,
      null,
      RESOLUTION.haltSig,
      RESOLUTION.proposeSig,
      RESOLUTION.finalizeSig,
      RESOLUTION.recycleSig,
    ]
    expect(steps.map((s) => s.href)).toEqual(
      sigs.map((sig) => (sig ? `https://explorer.solana.com/tx/${sig}?cluster=devnet` : null)),
    )
  })

  it('keeps the steps not reached, hollow and "next", with the window end while proposed', () => {
    const d = atStatus('proposed', { challengeEndsAt: WINDOW_END })
    const steps = movement(d, PROPOSED_AT + 60)
    expect(steps.map((s) => [s.key, s.state])).toEqual([
      ['opened', 'done'],
      ['tipoff', 'done'],
      ['first-read', 'done'],
      ['closed', 'done'],
      ['proposed', 'now'],
      ['final', 'next'],
      ['seed', 'next'],
    ])
    expect(steps[5]).toMatchObject({
      label: 'Can become final if no guardian challenges',
      time: '11:56 PM ET · 04:56:08 UTC',
      href: null,
    })
    // Under review: the step now is the challenge, and the final step stays, not yet.
    const review = movement(atStatus('challenged'), PROPOSED_AT + 60)
    expect(review.find((s) => s.state === 'now')?.key).toBe('review')
    expect(review.at(-2)).toMatchObject({ key: 'final', state: 'next' })
  })
})

describe('the evidence, in the page words (§6 item 9)', () => {
  it('reads the published evidence: quarters, rule, outcome and sources', () => {
    const e = evidenceView(EVIDENCE_BODY)
    expect(e).toEqual({
      home: 'BOS',
      away: 'ATL',
      periods: [
        { name: 'Q1', home: 29, away: 14 },
        { name: 'Q2', home: 22, away: 25 },
        { name: 'Q3', home: 18, away: 31 },
        { name: 'Q4', home: 17, away: 17 },
      ],
      rule: 'The market pays the side that wins the game, overtime included.',
      outcome: 'NO: the away side, ATL',
      status: 'final',
      sources: [
        {
          name: 'espn',
          url: 'https://www.nba.com/game/atl-vs-bos-0022600068/box-score',
          fetchedAt: '2026-11-28T04:41:07Z',
        },
        {
          name: 'nba',
          url: 'https://www.nba.com/game/atl-vs-bos-0022600068/box-score',
          fetchedAt: '2026-11-28T04:41:07Z',
        },
      ],
    })
    // The quarters add up to the final score the game page shows.
    expect(e?.periods.reduce((s, q) => s + q.away, 0)).toBe(GAME.awayScore)
    expect(e?.periods.reduce((s, q) => s + q.home, 0)).toBe(GAME.homeScore)
    expect(evidenceView('not json')).toBeNull()
  })
})

describe('the engraving: faint, then ink on a match, the differing groups on a mismatch', () => {
  const HASH = RESOLUTION.evidenceHash as string

  it('cuts all 16 groups faint at first paint, the ink layer hidden', () => {
    const html = renderToStaticMarkup(<HashEngraving hash={HASH} state="faint" />)
    expect(html.match(/data-hash-group="/g)).toHaveLength(32)
    expect(html).toMatch(/class="[^"]*opacity-0[^"]*" data-layer="ink"/)
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('data-differs')
  })

  it('shows the ink layer only on a match', () => {
    const html = renderToStaticMarkup(<HashEngraving hash={HASH} state="match" />)
    expect(html).toMatch(/class="[^"]*opacity-100[^"]*" data-layer="ink"/)
    expect(html).toMatch(/class="[^"]*opacity-0[^"]*" data-layer="error"/)
  })

  it('gives each differing group the error rule and the error ink on a mismatch', () => {
    const other = `${HASH.slice(0, 8)}ffff${HASH.slice(12, 60)}0000`
    const differing = differingGroups(HASH, other)
    expect(differing).toEqual([2, 15])
    const html = renderToStaticMarkup(
      <HashEngraving hash={HASH} state="mismatch" differing={differing} />,
    )
    expect(html).toMatch(/class="[^"]*opacity-0[^"]*" data-layer="ink"/)
    expect(html.match(/data-differs="/g)).toHaveLength(2)
    expect(html).toMatch(/data-differs="2"><path [^>]*class="stroke-error"/)
    expect(html).toMatch(/class="fill-error" data-hash-group="15"/)
  })
})

describe('the page with JS off: the server HTML holds the head, sentence, hash and status', () => {
  it('renders our record of ATL @ BOS before any script runs', async () => {
    const api = await import('../lib/server/api')
    vi.mocked(api.verifyTarget).mockResolvedValue({
      gameId: GAME.id,
      away: GAME.away,
      home: GAME.home,
      resolution: RESOLUTION,
      game: GAME,
      night: DATA.night,
    })
    const { default: VerifyPage } = await import('../app/verify/[market]/page')
    const { WalletProvider } = await import('../components/wallet')
    const page = await VerifyPage({ params: Promise.resolve({ market: MARKET }) })
    const html = renderToStaticMarkup(<WalletProvider>{page}</WalletProvider>)
    const text = html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'")
    // The scoreline, both teams at one size, and the state.
    expect(html).toMatch(/data-scoreline-spoken="true">ATL 87, BOS 86, Final</)
    // The state on its own line under the two scores, so no line starts on a separator.
    expect(text).toContain('ATL 87 · BOS 86Final')
    expect(html).toContain('<span class="block whitespace-nowrap">Final</span>')
    // The opening sentence, from our record, as the H1.
    expect(html).toMatch(
      /<h1 [^>]*data-opening[^>]*>Our record says ATL won 87–86, and the result is final on chain\. The check below runs in your browser\.<\/h1>/,
    )
    // The hash on chain in full groups of 4, with its screen-reader copy.
    const hash = RESOLUTION.evidenceHash as string
    expect(html).toContain(`data-long-id="${hash}"`)
    expect(html).toContain('<span class="mr-[0.5ch] inline-block">0d67</span>')
    expect(html).toContain(`<p class="sr-only">${hash}</p>`)
    // The status says nothing ran yet, and what to do without JS.
    expect(html).toMatch(/role="status"[^>]*>Not checked in this browser yet\.</)
    expect(html).toContain('<noscript>')
    // The face and its faint engraving, the movement, the stop box and the glossary.
    expect(html).toContain('data-kept-face')
    expect(html).toContain('data-engraving-hash="faint"')
    expect(html).toContain('data-movement')
    expect(text).toContain('Where this check stops')
    expect(html.match(/<dt /g)?.length).toBeGreaterThanOrEqual(GLOSSARY.length)
    // Who moved the price, in the sentence right after it.
    expect(text).toMatch(
      /Price when trading closed, at the bar on the rim: ATL 69%No fan traded here: our disclosed bot set this price from our win model\./,
    )
    expect(html).not.toContain('<script')
    // The printed sheet (S11b), there with JS off: not checked in this copy, the code to this
    // page drawn as a server path with the address under it, and when it was printed.
    expect(html).toMatch(
      /data-print-status="true">Not checked in this copy\. Scan the code to check it\.</,
    )
    const href = `http://localhost:3000/verify/${MARKET}`
    expect(html).toContain(`data-qr="${href}"`)
    expect(html).toMatch(/<path d="M\d+ \d+h\d+v1h-\d+z[^"]*" class="fill-ink">/)
    expect(html).toMatch(new RegExp(`data-qr-url="true">${href}<`))
    expect(text).toMatch(/Printed \w{3}, \w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M ET · /)
    expect(html).toMatch(/data-print-market="true"><div [^>]*data-long-id="HU3TJDAV/)
  })
})
