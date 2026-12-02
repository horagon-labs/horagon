// The technical film (technical-script-v3.md, revision 3.2) as data: eleven scenes, one voice
// request each, sent exactly as the script writes it; the subtitles; the beats; every shot with
// its planned place; and every caption with its sources. Caption numbers are read from TECH_FACTS
// (and the pitch's facts for the history both films tell), never typed. Code shots name a file,
// its commit and its line ranges: the lines themselves are read from the saved git show.
import type { ClipSpec } from '../../film/clip'
import { short } from '../../film/components'
import type { Fact, Film, FilmCaption, FilmScene, FilmShot } from '../../film/types'
import { PITCH_FACTS as P } from '../pitch/facts'
import { TECH_FACTS as F } from './facts'

/** A file excerpt: the file at a commit, the ranges shown, the lines lit. */
export interface PanelSpec {
  commit: string
  path: string
  ranges: Array<[number, number]>
  lit: number[]
  /** A phrase every lit line must contain, at least one of them (the anchor check). */
  expect: string
}

export type TechDraw =
  | { draw: 'clip'; clip: ClipSpec }
  | { draw: 'code'; panels: PanelSpec[] }
  | { draw: 'mcp'; session: 'T7-02' | 'T7-03' }
  | { draw: 'gaps' }
  | { draw: 'title' }
  | { draw: 'arch' }
  | { draw: 'haltChain' }
  | { draw: 'endTimes' }
  | { draw: 'counterfactual' }
  | { draw: 'seeds' }
  | { draw: 'keeper' }
  | { draw: 'evidence' }
  | { draw: 'capped' }
  | { draw: 'built' }
  | { draw: 'fanCall' }
  | { draw: 'budgets' }
  | { draw: 'gate' }
  | { draw: 'end' }

export type TechShot = FilmShot<TechDraw>
export type TechScene = FilmScene<TechDraw>

export const TECH_ID = 'Technical'
export const TECH_MAX_SEC = 300
/** The corner tag, byte for byte the product's notice (packages/sdk/src/notice.ts). */
export const TECH_CORNER = 'Play-money on devnet. No real value. No prizes.'

const site = 'https://www.horagon.xyz'
const C = F.codeCommit.value

const shot = (
  id: string,
  kind: TechShot['kind'],
  at: number,
  minSec: number,
  props: TechDraw,
  anchor?: string,
): TechShot => ({ id, kind, at, minSec, props, ...(anchor ? { anchor } : {}) })

const code = (id: string, at: number, panels: PanelSpec[], anchor?: string, minSec = 4): TechShot =>
  shot(id, 'code', at, minSec, { draw: 'code', panels }, anchor)

const panel = (
  path: string,
  ranges: Array<[number, number]>,
  lit: number[],
  expect: string,
  commit = C,
): PanelSpec => ({ commit, path, ranges, lit, expect })

const cap = (
  text: string,
  facts: Fact[],
  at: number,
  until: number,
  extra: Partial<FilmCaption> = {},
  also?: string,
): FilmCaption => {
  const from = [...new Set(facts.map((f) => f.source))].join('; ')
  return {
    text,
    facts,
    source: [from, also].filter(Boolean).join('; ') || 'the script',
    at,
    until,
    ...extra,
  }
}

const lib = 'programs/horagon/src/lib.rs'

// ---- T1: the problem ----------------------------------------------------------------------------

const t1: TechScene = {
  id: 'T1',
  title: 'The problem',
  tts: 'Horagon gives every NBA game one P M A M M market, in play money on Solana devnet. The P M A M M has no pause, no early end and no oracle of its own, and a game ends when it ends.',
  subtitle:
    'Horagon gives every NBA game one pm-AMM market, in play money on Solana devnet. The pm-AMM has no pause, no early end and no oracle of its own, and a game ends when it ends.',
  plannedSec: 18,
  beats: [],
  holdSec: 0.8,
  // Draft 4: the film opens on its title, then the home page pushed in onto the dial.
  shots: [
    shot('T1-03', 'remotion', 0, 2.5, { draw: 'title' }),
    shot(
      'T1-01',
      'site-clip',
      3,
      4,
      {
        draw: 'clip',
        clip: {
          file: 'T1-01.mp4',
          fromSec: 2,
          lenSec: 8,
          url: `${site}/ · captured 2026-12-02 01:28 UTC (site b70f44f)`,
          burned: 'Price moves: Reference agent (horagon:bot) · play money on Solana devnet',
          zoom: { to: 1.6, x: 0.42, y: 0.42 },
        },
      },
      'in play money',
    ),
    shot('T1-02', 'remotion', 7, 5, { draw: 'gaps' }, 'The P M A M M has no pause'),
  ],
  captions: [
    cap(
      'Play money (mUSDC) on Solana devnet: no real value, no prizes',
      [],
      0,
      6,
      {},
      `README.md:33, :335-337 @ ${C}`,
    ),
    cap(
      'pm-AMM fixes end_ts at creation and cannot pause',
      [],
      7,
      10,
      { anchor: 'The P M A M M has no pause' },
      `README.md:94 @ ${C}`,
    ),
    cap(
      "pm-AMM resolves only when the market's authority signs: the result has to come from outside the pool",
      [],
      10,
      13,
      { anchor: 'no oracle of its own' },
      `idls/pm_amm.json resolve_market; ${lib}:347-361 @ ${C}`,
    ),
  ],
}

// ---- T2: architecture -----------------------------------------------------------------------------

const t2: TechScene = {
  id: 'T2',
  title: 'Architecture',
  tts: 'Five parts: a browser wallet holding zero SOL; a web app and API whose sponsor co-signs allowed trades; the P M A M M program, not ours; the Horagon program, which owns every pool; and a keeper reading the scoreboard every fifteen seconds.',
  subtitle:
    'Five parts: a browser wallet holding 0 SOL; a web app and API whose sponsor co-signs allowed trades; the pm-AMM program, not ours; the Horagon program, which owns every pool; and a keeper reading the scoreboard every 15 seconds.',
  plannedSec: 20,
  beats: [],
  shots: [shot('T2-01', 'remotion', 0, 15, { draw: 'arch' })],
  captions: [
    cap(
      `Program ids: Horagon ${short(F.horagonId.value)} · pm-AMM ${short(F.pmAmmId.value)} (in full on the end card)`,
      [F.horagonId, F.pmAmmId],
      1,
      7,
    ),
    cap(
      `Keeper: tick every ${F.tickSec.value} s · ESPN at most every ${F.espnSec.value} s`,
      [F.tickSec, F.espnSec],
      7,
      13,
      { anchor: 'and a keeper reading' },
    ),
    cap(
      'Around them: an MCP server (built, not on npm yet: run it from a clone) and an open agent kit',
      [],
      13,
      20,
      {},
      `README.md:219 @ ${C}`,
    ),
  ],
}

// ---- T3: program, one authority ------------------------------------------------------------------

const cpiLines = '153 177 248 360 400 420'
const t3: TechScene = {
  id: 'T3',
  title: 'Program: one authority, six calls',
  tts: 'Every call our program makes into the P M A M M is signed by one program-derived authority. Create makes two: initialize at our opening price, then deposit the seed. Halt withdraws that liquidity, and trading stops. Finalize resolves the pool, and recycle returns what is left to the treasury.',
  subtitle:
    'Every call our program makes into the pm-AMM is signed by one program-derived authority. Create makes two: initialize at our opening price, then deposit the seed. Halt withdraws that liquidity, and trading stops. Finalize resolves the pool, and recycle returns what is left to the treasury.',
  plannedSec: 22,
  beats: [],
  shots: [
    code('T3-01', 0, [
      panel(
        lib,
        [
          [1, 4],
          [32, 34],
        ],
        [1, 2, 33],
        'authority',
      ),
    ]),
    code(
      'T3-02',
      5,
      [
        panel(
          lib,
          [
            [148, 154],
            [175, 178],
          ],
          [153, 177],
          'pm_amm::cpi::',
        ),
      ],
      'Create makes two',
    ),
    code(
      'T3-03',
      11,
      [
        panel(
          lib,
          [
            [230, 232],
            [246, 249],
          ],
          [248],
          'withdraw_liquidity',
        ),
        panel(
          lib,
          [
            [347, 348],
            [359, 361],
            [399, 401],
            [419, 421],
          ],
          [360, 400, 420],
          'pm_amm::cpi::',
        ),
      ],
      'Halt withdraws',
    ),
    shot('T3-04', 'remotion', 17, 5, { draw: 'haltChain' }, 'and recycle returns'),
  ],
  captions: [
    cap(
      'One PDA, seed "authority", signs every Horagon CPI into the pm-AMM',
      [],
      0,
      5,
      {},
      `${lib}:1-4, :33 @ ${C}`,
    ),
    cap(
      `Seed ${P.seedSince.value} mUSDC per market since ET ${P.seedSinceDate.value}, from the treasury`,
      [P.seedSince, P.seedSinceDate],
      5,
      10,
      { anchor: 'then deposit the seed' },
    ),
    cap(
      "Halt leaves an outside LP's share; with none, swaps fail",
      [],
      10,
      14,
      { anchor: 'Halt withdraws' },
      `${lib}:230-232 @ ${C}; README "Other mechanisms"`,
    ),
    cap(
      `Six CPIs: lib.rs ${cpiLines
        .split(' ')
        .map((n) => `:${n}`)
        .join(' ')}`,
      [{ value: cpiLines, source: `${lib} @ ${C}, every line with pm_amm::cpi:: (a call)` }],
      14,
      17,
      { anchor: 'Finalize resolves' },
    ),
    cap(
      'The halt took the deposit back; recycle claimed what it was worth',
      [F.haltSig, F.recycleSig],
      17,
      22,
      { anchor: 'and recycle returns' },
    ),
  ],
}

// ---- T4: the curve, the end time, the cost ------------------------------------------------------------

const t4: TechScene = {
  id: 'T4',
  title: 'The curve, the end time, the cost',
  tts: 'The S D K ports the pool math. Our quotes match six recorded devnet swaps within about one thousandth of a percent. The end time cannot move, so we measured two hundred sixty-eight games. Two hours forty-five after tip-off, thirty-six were still playing; at three hours, five. An end at two forty-five would have closed one market with ten seconds left in a one-point game. So the end is a three-hour backstop. Liquidity has a cost: the card shows what each counted seed came back with.',
  subtitle: `The SDK ports the pool math. Our quotes match 6 recorded devnet swaps within about 0.001%. The end time cannot move, so we measured ${F.studied.value} games. 2 hours 45 after tip-off, ${F.playing245.value} were still playing; at 3 hours, ${F.playing3h.value}. An end at 2 h 45 would have closed one market with 10 seconds left in a one-point game. So the end is a 3-hour backstop. Liquidity has a cost: the card shows what each counted seed came back with.`,
  plannedSec: 38,
  beats: [{ before: 'So the end is', ms: 300 }],
  shots: [
    code('T4-01', 0, [
      panel('packages/sdk/src/math/rescale.ts', [[39, 43]], [40, 41], 'L_0*sqrt'),
      panel('packages/sdk/src/math/quote.ts', [[38, 41]], [41], 'quoteSwap'),
    ]),
    code(
      'T4-02',
      5,
      [
        panel(
          'packages/sdk/test/math/quote-s1.test.ts',
          [
            [16, 18],
            [26, 28],
            [36, 38],
          ],
          [16, 38],
          'toBeLessThan(0.001)',
        ),
      ],
      'Our quotes match',
    ),
    shot('T4-03', 'remotion', 12, 5, { draw: 'endTimes' }, 'The end time cannot move'),
    shot('T4-04', 'remotion', 22, 5, { draw: 'counterfactual' }, 'An end at two forty-five'),
    shot('T4-05', 'remotion', 30, 7, { draw: 'seeds' }, 'So the end is'),
  ],
  captions: [
    cap(
      'rescale.ts: port of pm-AMM accrual · L = L₀·√(end_ts − t)',
      [],
      0,
      5,
      {},
      `packages/sdk/src/math/rescale.ts:39-43 @ ${C}`,
    ),
    cap(
      'Worst of 6 devnet swaps: off by 0.0011% · all 6 inside the test bound of 0.1% · 4 to the unit',
      [
        {
          value: '6 of 6, 0.1%, 4 of 6 match to the unit, worst 0.0011%',
          source: `README.md:195 @ ${C}; packages/sdk/test/fixtures/s1-swaps.json`,
        },
      ],
      5,
      12,
      { anchor: 'Our quotes match' },
    ),
    cap(
      `${F.studied.value} regular-season games, ${F.studyFrom.value} to ${F.studyTo.value}, from scheduled tip-off`,
      [F.studied, F.studyFrom, F.studyTo],
      12,
      17,
      { anchor: 'The end time cannot move' },
    ),
    cap(
      `Redrawn from the game's saved history: the last read before tip-off + ${F.at245.value}`,
      [F.at245, P.miaAltClock],
      22,
      28,
      { anchor: 'An end at two forty-five' },
    ),
    cap(
      `${F.seedCount.value} × ${F.seedEach.value} mUSDC seeded · ${F.seedSum.value} back by recycle · ${F.seedAbove.value} of ${F.seedCount.value} above the seed`,
      [F.seedCount, F.seedEach, F.seedSum, F.seedAbove],
      30,
      34,
      { anchor: 'Liquidity has a cost' },
    ),
    cap(
      `The trades: Reference agent (horagon:bot) ${P.botTotal.value} swaps · fans ${P.fanTotal.value} swap`,
      [P.botTotal, P.fanTotal],
      34,
      38,
    ),
  ],
}

// ---- T5: the keeper ----------------------------------------------------------------------------------

const planner = 'apps/keeper/src/planner.ts'
const t5: TechScene = {
  id: 'T5',
  title: 'Keeper: halts first, never proposes early',
  tts: 'The keeper ticks every five seconds and halts first, on the first read of a final. The program refuses a result before the end time, so a later end means a later result. From the end time it asks a second score source: a match proposes with the evidence hash, a mismatch holds and pages a guardian. On its first two nights: fifteen of fifteen, all matching the box score. A guardian has fifteen minutes to challenge.',
  subtitle: `The keeper ticks every ${F.tickSec.value} seconds and halts first, on the first read of a final. The program refuses a result before the end time, so a later end means a later result. From the end time it asks a second score source: a match proposes with the evidence hash, a mismatch holds and pages a guardian. On its first two nights: ${P.matched.value} of ${P.matched.value}, all matching the box score. A guardian has ${P.window.value} minutes to challenge.`,
  plannedSec: 33,
  beats: [],
  shots: [
    code('T5-01', 0, [
      panel(
        'apps/keeper/src/tick.ts',
        [
          [617, 619],
          [626, 631],
        ],
        [626, 627],
        'halts first',
      ),
      panel(
        planner,
        [
          [477, 477],
          [484, 485],
        ],
        [485],
        "'final-before-end'",
      ),
    ]),
    code(
      'T5-06',
      8,
      [
        panel(
          lib,
          [
            [278, 282],
            [292, 294],
          ],
          [294],
          'TooEarly',
        ),
      ],
      'The program refuses',
    ),
    code(
      'T5-03',
      13,
      [
        panel(
          planner,
          [
            [424, 426],
            [430, 441],
          ],
          [425, 431, 435],
          'Math.max',
        ),
      ],
      'From the end time',
    ),
    shot('T5-04', 'remotion', 21, 5, { draw: 'keeper' }, 'On its first two nights'),
    shot(
      'T5-05',
      'live-clip',
      27,
      4,
      {
        draw: 'clip',
        clip: {
          file: 'T5-05-nba-401910064-2026-12-01T0322.mp4',
          fromSec: 33.5,
          lenSec: 10,
          url: `${site}/game/nba-401910064 · captured 2026-12-01 03:22 UTC (site b70f44f)`,
        },
      },
      'A guardian has',
    ),
  ],
  captions: [
    cap(
      `Tick every ${F.tickSec.value} s · halts are planned before anything else`,
      [F.tickSec],
      0,
      4,
      {},
      `apps/keeper/src/tick.ts:626 @ ${C}`,
    ),
    cap(
      'Halts on the first Final read, before end_ts',
      [],
      4,
      8,
      { anchor: 'on the first read of a final' },
      `${planner}:485 @ ${C}`,
    ),
    cap(
      'A later end_ts: fewer games cut off, less depth at the final, a later result',
      [],
      8,
      13,
      { anchor: 'The program refuses' },
      `${lib}:294 @ ${C}`,
    ),
    cap(
      `Proposes from max(final held ${F.finalStable.value} s, end_ts) · second source: balldontlie`,
      [F.finalStable],
      13,
      17,
      { anchor: 'From the end time' },
      `${planner}:425 @ ${C}`,
    ),
    cap(
      `Second source silent ${F.secondWait.value} s: propose, flagged unchecked`,
      [F.secondWait],
      17,
      21,
      {},
      `${planner}:443-444 @ ${C}`,
    ),
    cap(
      `${P.matched.value} of ${P.matched.value} by the keeper, ${P.barMin.value} to ${P.barMax.value} s after end_ts · every market so far: ${F.proofFinal.value} of ${F.proofCreated.value} final on chain`,
      [P.matched, P.barMin, P.barMax, F.proofFinal, F.proofCreated],
      21,
      27,
      { anchor: 'On its first two nights' },
    ),
    cap(
      `Window ${F.window.value} s in Config · finalize: anyone, once it has passed`,
      [F.window],
      27,
      33,
      { anchor: 'A guardian has' },
      `${lib}:347-357 @ ${C}`,
    ),
  ],
}

// ---- T6: evidence and /verify -------------------------------------------------------------------------

const t6: TechScene = {
  id: 'T6',
  title: 'Evidence and /verify',
  tts: 'The evidence is canonical JSON; its SHA two fifty-six goes on chain with the proposal. The verify page runs seven checks in your browser. It proves the chain holds this evidence from an allowed key. It does not prove the score; the evidence names its sources.',
  subtitle:
    'The evidence is canonical JSON; its SHA-256 goes on chain with the proposal. The verify page runs 7 checks in your browser. It proves the chain holds this evidence from an allowed key. It does not prove the score; the evidence names its sources.',
  plannedSec: 21,
  beats: [],
  shots: [
    shot('T6-01', 'remotion', 0, 5, { draw: 'evidence' }),
    shot(
      'T6-02',
      'site-clip',
      7,
      5,
      {
        draw: 'clip',
        clip: {
          file: 'T6-02.mp4',
          fromSec: 0,
          lenSec: 9,
          url: `${site}/verify/BS4JKTcyA7K2CuT6bVXwZppusiUJUvniZ4R3bM9E89L9 · captured 2026-12-01 03:38 UTC (site b70f44f)`,
        },
      },
      'The verify page',
    ),
    code(
      'T6-04',
      14,
      [
        panel(
          'apps/web/lib/verify.ts',
          [
            [110, 118],
            [136, 136],
          ],
          [111, 114, 117, 136],
          'evidence',
        ),
      ],
      'It proves',
    ),
  ],
  captions: [
    cap(
      'Canonical JSON → its hash → on chain with propose_result',
      [],
      0,
      7,
      {},
      `packages/sdk/src/evidence/canonicalize.ts; ${lib}:280-317 @ ${C}`,
    ),
    cap(
      "Read from a devnet RPC you choose, in your browser, not Horagon's server",
      [],
      7,
      14,
      { anchor: 'The verify page' },
      `apps/web/lib/verify.ts @ ${C}; T6-02 capture`,
    ),
    cap(
      'Proves record = evidence, from an allowed key; the score has its sources',
      [],
      14,
      21,
      { anchor: 'It proves' },
      `apps/web/lib/verify.ts:136 @ ${C}; /limits`,
    ),
  ],
}

// ---- T7: a real MCP session ----------------------------------------------------------------------------

const t7: TechScene = {
  id: 'T7',
  title: 'A real MCP session',
  tts: "Agents can check us too, through our M C P server. Verify resolution reads the game market account, downloads the evidence from the address on chain, hashes it, and finds the propose and finalize instructions. Why did the price move reads each swap's signer on chain: here, the reference agent caused seven of nine moves, and no fan traded. Prepare call simulates, never sends.",
  subtitle:
    "Agents can check us too, through our MCP server. verify_resolution reads the game market account, downloads the evidence from the address on chain, hashes it, and finds the propose and finalize instructions. why_did_price_move reads each swap's signer on chain: here, the reference agent caused 7 of 9 moves, and no fan traded. prepare_call simulates, never sends.",
  plannedSec: 30,
  beats: [],
  shots: [
    code('T7-01', 0, [
      panel('skills/horagon/SKILL.md', [[2, 2]], [2], 'horagon'),
      panel(
        'packages/mcp/README.md',
        [
          [20, 21],
          [23, 23],
        ],
        [20, 21, 23],
        'verify_resolution',
      ),
    ]),
    shot('T7-02', 'mcp', 4, 8, { draw: 'mcp', session: 'T7-02' }, 'Verify resolution reads'),
    shot('T7-03', 'mcp', 16, 7, { draw: 'mcp', session: 'T7-03' }, 'Why did the price move'),
    code(
      'T7-04',
      26,
      [panel('packages/mcp/src/tools/trade.ts', [[27, 28]], [28], 'never sends')],
      'Prepare call',
      3,
    ),
  ],
  captions: [
    cap('Built, run from a clone; not on npm yet', [], 0, 4, {}, `README.md:219 @ ${C}`),
    cap(
      `Real session, recorded ${F.mcpVerifyAt.value} · public devnet RPC · waits shortened`,
      [F.mcpVerifyAt],
      4,
      10,
      { anchor: 'Verify resolution reads' },
      'packages/mcp/scripts/smoke.mjs; https://api.devnet.solana.com',
    ),
    cap(
      'It hashes the evidence it downloaded and compares it with the hash on chain',
      [],
      10,
      16,
      {},
      `packages/mcp/README.md:93 @ ${C}`,
    ),
    cap(
      'Signers read on chain, classed by docs/metrics.md · price: play money',
      [],
      16,
      26,
      { anchor: 'Why did the price move' },
      `data/films/mcp/T7-03 (recorded ${F.mcpMoveAt.value}); packages/mcp/README.md:99 @ ${C}`,
    ),
    cap(
      'Calls built by an agent carry horagon:bot: counted as a bot, never a fan',
      [],
      26,
      30,
      { anchor: 'Prepare call' },
      `packages/mcp/src/tools/trade.ts:28 @ ${C}`,
    ),
  ],
}

// ---- T8: the sponsor and the honest call ------------------------------------------------------------------

/** The commit the local take was built from (pitch revision 3.2, version B). */
export const TAKE_COMMIT = 'afc48a6'
const t8: TechScene = {
  id: 'T8',
  title: 'Sponsor relay and the honest call',
  tts: 'Players trade from a wallet holding zero SOL. The sponsor pays the fee only after the API decodes every instruction: capped compute, three P M A M M instructions on a Horagon market, one memo at most. Hold to call never runs ahead of the chain: the receipt waits for confirmation.',
  subtitle:
    'Players trade from a wallet holding 0 SOL. The sponsor pays the fee only after the API decodes every instruction: capped compute, 3 pm-AMM instructions on a Horagon market, one memo at most. Hold to call never runs ahead of the chain: the receipt waits for confirmation.',
  plannedSec: 22,
  beats: [],
  // Draft 4: the one fan swap opens the scene (a wallet holding 0 SOL), validate.ts follows under
  // its line, and the local take ends on "Recording your call": its mocked receipt is never shown.
  shots: [
    shot('T8-00', 'remotion', 0, 4, { draw: 'fanCall' }),
    code(
      'T8-01',
      5,
      [
        panel(
          'packages/api/src/sponsor/validate.ts',
          [
            [20, 21],
            [40, 45],
            [176, 180],
          ],
          [21, 44, 176, 180],
          'horagon:bot',
        ),
      ],
      'The sponsor pays',
    ),
    shot(
      'T8-02B',
      'site-clip',
      12,
      8,
      {
        draw: 'clip',
        clip: {
          file: 'P4-01B.mp4',
          fromSec: 0,
          lenSec: 7.9,
          url: 'http://127.0.0.1:3100/game/nba-e2e0001 · local build, test data',
          burned: `Local build of ${TAKE_COMMIT}, mocked upstreams: no chain, no wallet. The hold, sending and recording states, as the button shows them.`,
          crop: { x: 940, y: 0, w: 412, h: 882 },
        },
      },
      'Hold to call',
    ),
  ],
  captions: [
    cap(
      `The one fan swap so far: sponsor fee payer, wallet ${F.fanSolAfter.value} SOL (tx ${short(F.fanSig.value)})`,
      [F.fanSolAfter, F.fanSig, F.proofFans],
      0,
      5,
    ),
    cap(
      `Allowed: CU limit ≤ ${F.cuLimit.value} · ≤ ${F.tokenAccounts.value} token accounts · swap, redeem_pair, claim_winnings`,
      [F.cuLimit, F.tokenAccounts],
      5,
      12,
      { anchor: 'The sponsor pays' },
    ),
    cap(
      `Hold ${F.holdSec.value} s to call · an end-to-end test fails if a receipt word shows early`,
      [F.holdSec],
      12,
      18,
      { anchor: 'Hold to call' },
      'apps/web/test/e2e/phases.spec.ts; apps/web/lib/chrono/call-words.ts:1-4',
    ),
    cap(
      'The receipt waits for confirmation: this local take stops before it',
      [],
      18,
      22,
      { anchor: 'the receipt waits' },
      'apps/web/lib/chrono/call-words.ts (recordedHeading); the take: apps/web/test/e2e/film-take.spec.ts',
    ),
  ],
}

// ---- T9: the reference agent ---------------------------------------------------------------------------------

const t9: TechScene = {
  id: 'T9',
  title: 'The reference agent, its flaw, its pace',
  tts: "Until fans arrive, one disclosed team wallet, the reference agent, trades toward our model. It waits ninety seconds after any other wallet's swap. On the first counted night it hit a cap in seven of eleven games. Paced by the game clock, it capped in none of the next fifteen.",
  subtitle: `Until fans arrive, one disclosed team wallet, the reference agent, trades toward our model. It waits ${F.fanLag.value} seconds after any other wallet's swap. On the first counted night it hit a cap in ${F.firstNightCapped.value} of ${F.firstNightGames.value} games. Paced by the game clock, it capped in none of the next ${P.afterGames.value}.`,
  plannedSec: 22,
  beats: [],
  shots: [
    code('T9-01', 0, [
      panel('apps/keeper/src/agent/decide.ts', [[243, 247]], [245, 246], 'fan-trade'),
      panel('docs/metrics-wallets.json', [[54, 58]], [55, 56], 'team-burner'),
    ]),
    shot('T9-02', 'remotion', 8, 5, { draw: 'capped' }, 'On the first counted night'),
    code(
      'T9-03',
      15,
      [panel('apps/keeper/src/agent/pace.ts', [[62, 70]], [67, 68, 69], 'paceAllowance')],
      'Paced by',
      3,
    ),
  ],
  captions: [
    cap(
      `Wallet ${short(F.agentWallet.value)} · memo horagon:bot · role team-burner · never a fan`,
      [F.agentWallet],
      0,
      5,
    ),
    cap(`Waits ${F.fanLag.value} s after any other wallet's swap`, [F.fanLag], 5, 8, {
      anchor: 'It waits',
    }),
    cap(
      `ET ${F.firstNight.value.slice(5)}: capped in ${F.firstNightCapped.value} of ${F.firstNightGames.value}; prices then stood still`,
      [F.firstNight, F.firstNightCapped, F.firstNightGames],
      8,
      15,
      { anchor: 'On the first counted night' },
    ),
    cap(
      `Caps: ${F.perSwap.value} mUSDC a swap · ${F.perGame.value} mUSDC a game · paced by the clock from ${P.pacedFrom.value}`,
      [F.perSwap, F.perGame, P.pacedFrom],
      15,
      19,
      { anchor: 'Paced by' },
    ),
    cap(
      `The next ${P.afterGames.value} games: capped in ${P.afterCapped.value} · in close games the price still trails the model late in Q4`,
      [P.afterGames, P.afterCapped],
      19,
      22,
      { anchor: 'it capped in none' },
      'night file ET 11-29 (14.6 to 22.1 points on average in Q4, four close games)',
    ),
  ],
}

// ---- TB: built during the hackathon (revision 3.2) ------------------------------------------------------------

const tb: TechScene = {
  id: 'TB',
  title: 'Built during the hackathon',
  tts: 'Built during this hackathon: the Clutch Window. When a game within six points reaches its last five minutes, priced between forty and sixty percent, the keeper adds one thousand m U S D C of team liquidity, once; the halt withdraws it in the same transaction. Measured first: in that band, the deposit simulated on devnet used at most about ninety percent of the compute limit. A runtime flag keeps it off for now. Also new: five fleet agents, listed under a pre-registered team role before any swap, so they count as team.',
  subtitle: `Built during this hackathon: the Clutch Window. When a game within ${F.clutchMargin.value} points reaches its last 5 minutes, priced between 40% and 60%, the keeper adds ${F.clutchAmount.value} mUSDC of team liquidity, once; the halt withdraws it in the same transaction. Measured first: in that band, the deposit simulated on devnet used at most about ${F.bandPct.value}% of the compute limit. A runtime flag keeps it off for now. Also new: ${F.fleetCount.value} fleet agents, listed under a pre-registered team role before any swap, so they count as team.`,
  plannedSec: 41,
  beats: [{ before: 'Also new', ms: 400 }],
  shots: [
    shot('TB-01', 'remotion', 0, 3, { draw: 'built' }),
    code(
      'TB-02',
      4,
      [
        panel(
          'packages/sdk/src/clutch.ts',
          [
            [7, 7],
            [11, 15],
            [22, 23],
          ],
          [7, 11, 13, 15, 22, 23],
          ':',
        ),
        panel('apps/keeper/src/clutch/detector.ts', [[53, 60]], [58, 59], 'maxMargin'),
      ],
      'When a game within',
    ),
    code(
      'TB-03',
      12,
      [
        panel(
          'apps/keeper/src/clutch/halt-bundle.ts',
          [
            [53, 54],
            [64, 67],
            [73, 75],
          ],
          [53, 66, 67, 73],
          'halt',
        ),
      ],
      'the halt withdraws it',
    ),
    shot('TB-04', 'remotion', 18, 7, { draw: 'budgets' }, 'Measured first'),
    code(
      'TB-05',
      27,
      [panel('apps/keeper/src/clutch/service.ts', [[378, 384]], [380, 382, 383, 384], 'flag')],
      'A runtime flag',
      3,
    ),
    code(
      'TB-06',
      31,
      [
        panel(
          'scripts/count-fans.mjs',
          [
            [27, 27],
            [35, 38],
          ],
          [36],
          'team-burner',
          'd09f50b',
        ),
        panel(
          'docs/metrics-wallets.json',
          [
            [60, 61],
            [80, 81],
          ],
          [60, 61, 80, 81],
          '',
          '829d22d',
        ),
      ],
      'Also new',
    ),
  ],
  captions: [
    cap(`Built during the hackathon, from ${F.windowFrom.value}`, [F.windowFrom], 0, 4),
    cap(
      `Once per market: within ${F.clutchMargin.value} points, Q4 ${F.clutchFrom.value} to Q4 ${F.clutchTo.value} (or OT), YES price ${F.clutchMin.value}–${F.clutchMax.value}`,
      [F.clutchMargin, F.clutchFrom, F.clutchTo, F.clutchMin, F.clutchMax],
      4,
      12,
      { anchor: 'When a game within' },
    ),
    cap(
      `One transaction: withdraw_liquidity(reserve), then halt · worst ${F.bundleWorst.value} CU, ${F.bundleBytes.value} of ${F.bundleMaxBytes.value} B, on a local chain`,
      [F.bundleWorst, F.bundleBytes, F.bundleMaxBytes],
      12,
      18,
      { anchor: 'the halt withdraws it' },
    ),
    cap(
      `Deposit simulated on devnet against two Practice pools, ${F.simReads.value} reads: at most ${F.bandMax.value} of ${F.cuMax.value} CU inside ${F.clutchMin.value}–${F.clutchMax.value}`,
      [F.simReads, F.bandMax, F.cuMax, F.clutchMin, F.clutchMax],
      18,
      27,
      { anchor: 'Measured first' },
    ),
    cap(
      `FLAG_CLUTCH ${F.clutchFlag.value}, read ${F.flagsAt.value} · a failed read counts as off`,
      [F.clutchFlag, F.flagsAt],
      27,
      31,
      { anchor: 'A runtime flag' },
      `apps/keeper/src/clutch/service.ts:380-384 @ ${C}`,
    ),
    cap(
      `${F.fleetCount.value} fleet wallets listed ${F.fleetListedTime.value} UTC as team-burner, one of ${F.roleCount.value} roles pre-registered ${F.rolesAt.value} UTC`,
      [F.fleetCount, F.fleetListedTime, F.roleCount, F.rolesAt],
      31,
      37,
      { anchor: 'Also new' },
    ),
    cap(
      `Fleet so far: ${F.fleetSwaps.value} swaps · wallets ${F.fleetSol.value} SOL (read ${F.proofAt.value})`,
      [F.fleetSwaps, F.fleetSol, F.proofAt],
      37,
      41,
      { anchor: 'so they count as team' },
    ),
  ],
}

// ---- T10: tests, limits, end card ------------------------------------------------------------------------------

const t10: TechScene = {
  id: 'T10',
  title: 'Tests, limits, end card',
  tts: "The full gate runs more than four thousand tests, and the program's own suite runs against the real P M A M M on Surfpool. The limits, stated: not audited, one guardian, a hot upgrade key, and bytecode not yet verified. Game time, kept.",
  subtitle:
    "The full gate runs more than 4,000 tests, and the program's own suite runs against the real pm-AMM on Surfpool. The limits, stated: not audited, one guardian, a hot upgrade key, and bytecode not yet verified. Game time, kept.",
  plannedSec: 22,
  beats: [{ before: 'Game time, kept.', ms: 1000 }],
  holdSec: 2.5,
  shots: [
    shot('T10-01', 'code', 0, 4, { draw: 'gate' }),
    code(
      'T10-02',
      6,
      [
        panel(
          '.github/workflows/program.yml',
          [
            [91, 96],
            [105, 107],
          ],
          [91, 106, 107],
          'urfpool',
        ),
      ],
      "the program's own suite",
    ),
    code('T10-03', 11, [panel('README.md', [[311, 312]], [311, 312], '**')], 'The limits'),
    shot('T10-04', 'remotion', 17, 4, { draw: 'end' }, 'Game time, kept.'),
  ],
  captions: [
    cap(
      `turbo test, r-films ${F.gateCommit.value} (main ${F.codeCommit.value} + the film package): ${F.testsPassed.value} passed, ${F.testsSkipped.value} skipped`,
      [F.gateCommit, F.codeCommit, F.testsPassed, F.testsSkipped],
      0,
      6,
    ),
    cap(
      `Program suite in CI at ${F.codeCommit.value}: ${F.itCases.value} cases on Surfpool ${F.surfpool.value} · ${F.programCi.value}`,
      [F.codeCommit, F.itCases, F.surfpool, F.programCi],
      6,
      11,
      { anchor: "the program's own suite" },
    ),
    cap(
      `Upgrade key: ${F.upgradeKey.value}, the admin hot key · IDL not on chain`,
      [F.upgradeKey],
      11,
      17,
      { anchor: 'The limits' },
      `README.md:311-312 @ ${C}`,
    ),
  ],
}

export const TECHNICAL: Film<TechDraw> = {
  id: TECH_ID,
  maxSec: TECH_MAX_SEC,
  scenes: [t1, t2, t3, t4, t5, t6, t7, t8, t9, tb, t10],
}
