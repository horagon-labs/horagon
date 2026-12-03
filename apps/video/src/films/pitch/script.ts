// The pitch film (R11 revision 3.2, pitch-script-v3.md) as data: seven scenes, one voice request
// each, sent exactly as the script writes it; the subtitles; the beats; every shot with its
// planned place; and every caption with its sources. Caption numbers are read from PITCH_FACTS,
// never typed. Scene 4 shows the local take (script §5, version B), captioned as a local build.
import type { ClipSpec } from '../../film/clip'
import type { Fact, Film, FilmCaption, FilmScene, FilmShot, Token } from '../../film/types'
import { PITCH_FACTS as F } from './facts'

export type PitchDraw =
  | { draw: 'hero' }
  | { draw: 'heroFinal' }
  | { draw: 'title' }
  | { draw: 'capped' }
  | { draw: 'okc' }
  | { draw: 'depth' }
  | { draw: 'endTimes' }
  | { draw: 'counterfactual' }
  | { draw: 'clip'; clip: ClipSpec }
  | { draw: 'slate'; title: string; lines: string[]; tokens: Token[] }
  | { draw: 'fanCall' }
  | { draw: 'keeper' }
  | { draw: 'mcp' }
  | { draw: 'nights' }
  | { draw: 'quote' }
  | { draw: 'agentKit' }
  | { draw: 'built' }
  | { draw: 'clutch' }
  | { draw: 'code' }
  | { draw: 'sources' }
  | { draw: 'end' }

export type PitchShot = FilmShot<PitchDraw>
export type PitchScene = FilmScene<PitchDraw>

export const PITCH_ID = 'Pitch'
export const PITCH_MAX_SEC = 180
export const CORNER_TAG = 'Play money · Solana devnet'
/** The question card: the situation from the low snapshot, the question. */
export const QUESTION = `Down ${F.lowMargin.value} in the third. What was your team's chance?`

const shot = (
  id: string,
  kind: PitchShot['kind'],
  at: number,
  minSec: number,
  props: PitchDraw,
  anchor?: string,
): PitchShot => ({ id, kind, at, minSec, props, ...(anchor ? { anchor } : {}) })

const cap = (
  text: string,
  facts: Fact[],
  at: number,
  until: number,
  extra: Partial<FilmCaption> = {},
): FilmCaption => ({
  text,
  facts,
  source: [...new Set(facts.map((f) => f.source))].join('; ') || 'the script',
  at,
  until,
  ...extra,
})

const withSource = (c: FilmCaption, source: string): FilmCaption => ({
  ...c,
  source: c.source === 'the script' ? source : `${c.source}; ${source}`,
})

const site = 'https://www.horagon.xyz'

// ---- scene 1: the low ------------------------------------------------------------------------

const s1: PitchScene = {
  id: 'S1',
  title: 'The low',
  tts: "Down twelve in the third: what was your team's chance? The market on that game, priced by our own disclosed trading bot, not by a fan, fell to six percent. They won by one. This is Horagon: play money on Solana devnet, one P M A M M pool for every NBA game, one deposit, no market maker.",
  subtitle: `Down ${F.lowMargin.value} in the third: what was your team's chance? The market on that game, priced by our own disclosed trading bot, not by a fan, fell to ${F.lowPct.value}. They won by ${Number(F.finalWinner.value) - Number(F.finalLoser.value)}. This is Horagon: play money on Solana devnet, one pm-AMM pool for every NBA game, one deposit, no market maker.`,
  plannedSec: 26,
  // Draft 4: the dial moves from frame 0 under the question, and the two pauses in the question
  // are trimmed (673 and 795 ms in the recording) so the hook keeps moving.
  // The pause after "chance?" (3238-4033 ms of the recording, voice.json pausesMs).
  marks: { 'The market on that game': 4033 },
  beats: [
    { before: "what was your team's chance", ms: -370 },
    { before: 'The market on that game', ms: -400 },
    { before: 'This is Horagon', ms: 500 },
  ],
  shots: [
    shot('P1-02', 'remotion', 0, 6, { draw: 'hero' }),
    shot('P1-03', 'remotion', 13, 2.5, { draw: 'heroFinal' }, 'They won by one'),
    shot(
      'P1-04',
      'site-clip',
      16,
      2.5,
      {
        draw: 'clip',
        clip: {
          file: 'P1-04.mp4',
          fromSec: 0,
          lenSec: 3,
          url: `${site}/game/nba-401909330`,
          captured: 'captured 2026-12-01 03:32 UTC (site b70f44f)',
          zoom: { to: 1.7, x: 0.34, y: 0.6 },
        },
      },
      'This is Horagon',
    ),
    shot('P1-05', 'site-clip', 19, 2.5, {
      draw: 'clip',
      clip: {
        file: 'P1-05.mp4',
        fromSec: 0,
        lenSec: 3,
        url: `${site}/`,
        captured: 'captured 2026-12-01 03:32 UTC (site b70f44f)',
        zoom: { to: 1.1, x: 0.5, y: 0.55 },
      },
    }),
    shot('P1-06', 'remotion', 22, 3, { draw: 'title' }, 'one deposit, no market maker'),
  ],
  captions: [
    cap(
      `${F.game.value.split(' ')[0]} to win: ${F.lowPct.value} at ${F.lowClock.value}, down ${F.lowScore.value}`,
      [F.lowPct, F.lowClock, F.lowScore],
      8,
      13,
      { anchor: 'fell to six percent' },
    ),
    cap(
      `Final: ${F.game.value.split(' ')[0]} ${F.finalWinner.value}, ${F.game.value.split(' ')[2]} ${F.finalLoser.value} · result final on chain`,
      [F.finalWinner, F.finalLoser, F.game],
      13,
      16,
      { anchor: 'They won by one' },
    ),
  ],
}

// ---- scene 2: the game kept going --------------------------------------------------------------

const s2: PitchScene = {
  id: 'S2',
  title: 'The game kept going',
  tts: 'With two thirty-seven left, our bot hit its budget. The game kept going; the price did not. The next day we paced it by the game clock, and in the fifteen games after, it never hit a cap.',
  subtitle: `With ${F.capClock.value.replace(/^Q4 /, '')} left, our bot hit its budget. The game kept going; the price did not. The next day we paced it by the game clock, and in the ${F.afterGames.value} games after, it never hit a cap.`,
  plannedSec: 18,
  beats: [{ before: 'the price did not', ms: 400 }],
  shots: [
    shot('P2-01', 'remotion', 0, 6, { draw: 'capped' }),
    shot('P2-03', 'remotion', 9, 6, { draw: 'okc' }, 'The next day'),
  ],
  captions: [
    cap(
      `${F.capClock.value}: the bot's ${F.budget.value} mUSDC ${F.capKind.value} for the game, spent`,
      [F.capClock, F.budget, F.capKind],
      0,
      5,
    ),
    cap(
      `Price held at ${F.game.value.split(' ')[0]} ${F.heldPct.value} to the close · tied ${F.tieScore.value} at ${F.tieClock.value}`,
      [F.heldPct, F.tieScore, F.tieClock],
      5,
      9,
      { anchor: 'The game kept going' },
    ),
    cap(
      `Paced by the game clock from ${F.pacedFrom.value} · capped in ${F.afterCapped.value} of the next ${F.afterGames.value} games`,
      [F.pacedFrom, F.afterCapped, F.afterGames],
      9,
      14,
      { anchor: 'The next day' },
    ),
    withSource(
      cap('In close games the price still trails the model late in Q4', [], 14, 18),
      'night file ET 11-29 (14.6 to 22.1 points on average in Q4, four close games)',
    ),
  ],
}

// ---- scene 3: a clock inside the curve ---------------------------------------------------------

const s3: PitchScene = {
  id: 'S3',
  title: 'A clock inside the curve',
  tts: 'An order book needs a maker quoting every game. This pool needs one deposit. Its liquidity shrinks with the square root of the time left, so it pays informed traders at an even rate, not all in the minutes that decide the game. Its end is fixed at creation, so we timed real games and set it three hours after tip-off. At our first read of the final, we pull the deposit, and trading stops.',
  subtitle: `An order book needs a maker quoting every game. This pool needs one deposit. Its liquidity shrinks with the square root of the time left, so it pays informed traders at an even rate, not all in the minutes that decide the game. Its end is fixed at creation, so we timed real games and set it ${F.endOffsetH.value} hours after tip-off. At our first read of the final, we pull the deposit, and trading stops.`,
  plannedSec: 33,
  holdSec: 0.6,
  beats: [
    { before: 'Its end is fixed', ms: 400 },
    { before: 'At our first read', ms: 500 },
  ],
  shots: [
    shot('P3-01', 'remotion', 0, 10, { draw: 'depth' }),
    shot('P3-02', 'remotion', 18, 4, { draw: 'endTimes' }, 'Its end is fixed'),
    shot('P3-03', 'remotion', 24, 3, { draw: 'counterfactual' }, 'three hours after'),
    shot(
      'P3-04',
      'live-clip',
      27,
      4,
      {
        draw: 'clip',
        clip: {
          file: 'P7-02-nba-401910065-2026-12-01T0316.mp4',
          fromSec: 657,
          lenSec: 10,
          url: `${site}/game/${F.liveGameId.value}`,
          captured: 'recorded live from 2026-12-01 03:16 UTC (site b70f44f)',
          zoom: { to: 1.35, x: 0.4, y: 0.56 },
        },
      },
      'At our first read',
    ),
  ],
  captions: [
    cap(
      `One seed per game, ${F.seedSince.value} mUSDC on every market since ET ${F.seedSinceDate.value}, the only liquidity it gets`,
      [F.seedSince, F.seedSinceDate],
      0,
      6,
    ),
    cap(`pm-AMM (${F.paper.value}): liquidity ∝ √(time left)`, [F.paper], 6, 12, {
      anchor: 'Its liquidity shrinks',
    }),
    withSource(
      cap('The pool runs on wall time; a game does not', [], 12, 18, { anchor: 'so it pays' }),
      'README "Why the pm-AMM" (end_ts fixed at creation, no pause)',
    ),
    cap(
      `${F.studied.value} games: at ${F.at245.value}, ${F.playing245.value} still playing · at ${F.at3h.value}, ${F.playing3h.value}`,
      [F.studied, F.at245, F.playing245, F.at3h, F.playing3h],
      18,
      24,
      { anchor: 'Its end is fixed' },
    ),
    withSource(
      cap("Halt = withdraw_liquidity: the pool's only deposit leaves at the final", [], 27, 30, {
        anchor: 'At our first read',
      }),
      `${F.haltLines.source}`,
    ),
    cap(
      `Closed ${F.haltLatency.value} s after our first read of the final · halted at the final on every market since ET ${F.seedSinceDate.value}: ${F.haltedSince.value} of ${F.marketsSince.value}`,
      [F.haltLatency, F.liveGame, F.haltedSince, F.marketsSince, F.seedSinceDate],
      30,
      33,
      { anchor: 'and trading stops' },
    ),
  ],
}

// ---- scene 4: one gesture (revision 3.2: the local take, version B) ----------------------------

/** The commit the local take was built from: apps/web is main's at this commit. */
export const TAKE_COMMIT = 'afc48a6'

const s4: PitchScene = {
  id: 'S4',
  title: 'One gesture',
  tts: 'For a fan: free play money, a wallet in your browser, and you hold to call your team. The button only says what is true: sending, recording, then a receipt once the chain confirms. On Solana, our sponsor pays the fee, so a wallet holding zero SOL can call.',
  subtitle:
    'For a fan: free play money, a wallet in your browser, and you hold to call your team. The button only says what is true: sending, recording, then a receipt once the chain confirms. On Solana, our sponsor pays the fee, so a wallet holding 0 SOL can call.',
  plannedSec: 20,
  beats: [{ before: 'The button only says', ms: 400 }],
  shots: [
    // Draft 4: the take ends on "Recording your call" (7.9 s): its mocked receipt is never shown.
    // The receipt the voice names is the real one, on devnet (P4-03), from "then a receipt".
    shot('P4-01B', 'site-clip', 0, 8, {
      draw: 'clip',
      clip: {
        file: 'P4-01B.mp4',
        fromSec: 0,
        lenSec: 7.9,
        url: 'http://127.0.0.1:3100/game/nba-e2e0001 · local build, test data',
        burned: `Local build of ${TAKE_COMMIT}, mocked upstreams: no chain, no wallet. The hold, sending and recording states, as the button shows them.`,
        crop: { x: 940, y: 0, w: 412, h: 882 },
      },
    }),
    shot('P4-03', 'remotion', 12, 6, { draw: 'fanCall' }, 'then a receipt'),
  ],
  captions: [
    withSource(
      cap('Trading sits behind "I am 18 or older" · play money, no real value', [], 0, 4),
      'apps/web/components/age-dialog.tsx:19; README "Play money"',
    ),
    cap(
      `Hold ${F.holdSec.value} s to call · release early and nothing is sent`,
      [F.holdSec],
      4,
      8,
      {
        anchor: 'The button only says',
      },
    ),
    withSource(
      cap('The receipt waits for the chain: here, a real fan call on devnet', [], 8, 14, {
        anchor: 'then a receipt',
      }),
      `apps/web/lib/chrono/call-words.ts (recordedHeading); apps/web/test/e2e/phases.spec.ts; ${F.fanSig.source}`,
    ),
    cap(
      `The only fan call so far, on a counted market · fee paid by the sponsor · wallet ${F.fanSolAfter.value} SOL`,
      [F.fanSolBefore, F.fanSolAfter, F.fanSig],
      14,
      20,
      { anchor: 'On Solana, our sponsor' },
    ),
  ],
}

// ---- scene 5: game time, kept ------------------------------------------------------------------

const s5: PitchScene = {
  id: 'S5',
  title: 'Game time, kept',
  tts: "Three hours after tip-off, when the pool's clock runs out, the keeper checks the final against a second score source and proposes it on chain with its evidence hash. On its first two nights: fifteen of fifteen results, all matching the official box score. A guardian has fifteen minutes to challenge. Check it yourself: in your browser, or with any AI agent through our M C P server.",
  subtitle: `${F.endOffsetH.value} hours after tip-off, when the pool's clock runs out, the keeper checks the final against a second score source and proposes it on chain with its evidence hash. On its first two nights: ${F.matched.value} of ${F.matched.value} results, all matching the official box score. A guardian has ${F.window.value} minutes to challenge. Check it yourself: in your browser, or with any AI agent through our MCP server.`,
  plannedSec: 30,
  beats: [{ before: 'Check it yourself', ms: 500 }],
  holdSec: 0.8,
  shots: [
    shot('P5-02', 'live-clip', 0, 5, {
      draw: 'clip',
      clip: {
        file: 'P5-02-nba-401910064-2026-12-01T0322.mp4',
        fromSec: 23,
        lenSec: 12,
        url: `${site}/game/nba-401910064`,
        captured: 'recorded live from 2026-12-01 03:22 UTC (site b70f44f)',
        zoom: { to: 1.8, x: 0.79, y: 0.58 },
      },
    }),
    shot('P5-01', 'remotion', 7, 6, { draw: 'keeper' }, 'On its first two nights'),
    shot(
      'P5-03',
      'site-clip',
      15,
      6,
      {
        draw: 'clip',
        clip: {
          file: 'P5-03.mp4',
          fromSec: 0,
          lenSec: 8,
          url: `${site}/verify/BS4JKTcyA7K2CuT6bVXwZppusiUJUvniZ4R3bM9E89L9`,
          captured: 'captured 2026-12-01 03:44 UTC (site b70f44f)',
        },
      },
      'Check it yourself',
    ),
    shot('P5-04', 'mcp', 23, 5, { draw: 'mcp' }, 'or with any AI agent'),
  ],
  captions: [
    cap(
      `Proposed by the keeper ${F.barMin.value} to ${F.barMax.value} s after the end time`,
      [F.barMin, F.barMax],
      0,
      7,
    ),
    cap(
      `${F.matched.value} of ${F.matched.value} matched the nba.com box score, period by period`,
      [F.matched],
      7,
      11,
      { anchor: 'On its first two nights' },
    ),
    withSource(
      cap('One guardian today: the window catches a feed error, not that person', [], 11, 15, {
        anchor: 'A guardian has',
      }),
      'README "Security notes"',
    ),
    cap(
      `${F.checks.value} checks, run in this browser, against a devnet RPC you choose`,
      [F.checks],
      15,
      19,
      { anchor: 'Check it yourself' },
    ),
    withSource(
      cap('It proves the chain holds this evidence; the evidence names its sources', [], 19, 23),
      '/limits copy; apps/web/lib/verify.ts:136',
    ),
    withSource(
      cap(
        `Real MCP session, recorded ${F.mcpAt.value} · MCP server: built, run from a clone, not on npm yet`,
        [F.mcpAt],
        23,
        30,
        { anchor: 'or with any AI agent' },
      ),
      'README.md:219 @ afc48a6 (MCP server: "Built, not on npm yet; run it from a clone")',
    ),
  ],
}

// ---- scene 6: so far, and this week (draft 6: what is true on 2026-12-03) ----------------------

/** The ET night of the first Clutch Window, as the voice says it ("December second"). */
const clutchDay = Number(F.clutchNight.value.slice(8))
/** The same night in the captions' form: "ET 12-02". */
const clutchEt = `ET ${F.clutchNight.value.slice(5)}`
/** The day the fleet went live, as the voice says it ("December third"). */
const fleetDay = Number(F.fleetLiveDate.value.slice(8))
/** No-break spaces between a figure and its unit, so a caption never splits "13:30 UTC". */
const units = (s: string) => s.replace(/(\d) (UTC|ET|mUSDC)\b/g, '$1\u00a0$2')

const s6: PitchScene = {
  id: 'S6',
  title: 'So far, and this week',
  tts: "Built during this hackathon: the Clutch Window. On December second, the Magic led the Mavericks by two with four fifty-seven left. The keeper added one thousand of team liquidity to that pool, once, so a small trade would move the price about a quarter as much. At the final horn it came back out, every step on chain, and the Magic won. On December third, five more disclosed agents went live. And fans have started: twenty-seven swaps from four wallets. Our pre-registered metric is still zero of a hundred. The next move can be yours, or your agent's. No agent counts as a fan.",
  subtitle: `Built during this hackathon: the Clutch Window. On December ${clutchDay}, the Magic led the Mavericks by ${F.clutchLead.value} with ${F.clutchClock.value.replace(/^Q4 /, '')} left. The keeper added ${F.clutchAmount.value} mUSDC of team liquidity to that pool, once, so a small trade would move the price about a quarter as much. At the final horn it came back out, every step on chain, and the Magic won. On December ${fleetDay}, ${F.fleetCountNow.value} more disclosed agents went live. And fans have started: ${F.proofFansNow.value} swaps from ${F.fanWalletsNow.value} wallets. Our pre-registered metric is still ${F.fans3Now.value} of ${F.targetNow.value}. The next move can be yours, or your agent's. No agent counts as a fan.`,
  plannedSec: 35,
  // Draft 7: the take of 2026-12-03 runs 39.9 s, so no breath is trimmed. Each cut lands on
  // the end of the pause before its phrase, measured (voice.json pausesMs), not estimated.
  marks: {
    'On December second': 3634,
    'so a small trade': 13277,
    'At the final horn': 17192,
    'On December third': 22939,
    'And fans have started': 27152,
    'Our pre-registered metric': 31393,
    'The next move': 35446,
  },
  beats: [{ before: 'The next move', ms: 400 }],
  // Draft 6: the card of what was built opens the scene; the real game page shows the Clutch
  // Window's first event, pushed in onto its depth line; the depth before and after is drawn from
  // the same read; then /agent, the proof strip and the metric, each under its line.
  shots: [
    shot('P6-07', 'remotion', 0, 3.5, { draw: 'built' }),
    shot(
      'P6-09',
      'site-clip',
      3.5,
      5,
      {
        draw: 'clip',
        clip: {
          file: 'P6-09.mp4',
          fromSec: 0,
          lenSec: 12,
          url: `${site}/game/${F.clutchGameId.value}`,
          captured: 'captured 2026-12-03 08:00 UTC (site db149dc)',
          // Draft 7: the hold frames only the two team-liquidity blocks (page px 186-1123 by
          // 112-639): no header, no side cards, no sliver of the chart.
          zoom: { to: 2.05, x: 0.341, y: 0.348 },
        },
      },
      'On December second',
    ),
    shot('P6-08', 'remotion', 10, 7, { draw: 'clutch' }, 'so a small trade'),
    shot(
      'P6-06',
      'site-clip',
      20,
      3,
      {
        draw: 'clip',
        clip: {
          file: 'P6-06-1203.mp4',
          fromSec: 0,
          lenSec: 6,
          url: `${site}/agent`,
          captured: 'captured 2026-12-03 08:01 UTC (site db149dc)',
          zoom: { to: 1.3, x: 0.48, y: 0.55 },
        },
      },
      'On December third',
    ),
    shot(
      'P6-05',
      'site-clip',
      23,
      4,
      {
        draw: 'clip',
        clip: {
          file: 'P6-05-1203.mp4',
          fromSec: 0,
          lenSec: 6,
          url: `${site}/`,
          captured: 'captured 2026-12-03 08:01 UTC (site db149dc)',
          // Draft 7: the view starts below the hero (page px 345 down), so no half line of it shows.
          zoom: { to: 1.667, x: 0.345, y: 0.62 },
        },
      },
      'And fans have started',
    ),
    shot('P6-02', 'remotion', 27, 3.5, { draw: 'quote' }, 'Our pre-registered metric'),
    shot('P6-04', 'remotion', 31, 3, { draw: 'agentKit' }, 'The next move'),
  ],
  captions: [
    cap(
      units(
        `Built during the hackathon, from ${F.windowFrom.value} · Clutch Window on since ${F.clutchOnSince.value}`,
      ),
      [F.windowFrom, F.clutchOnSince, F.clutchOn],
      0,
      3.5,
    ),
    cap(
      units(
        `${F.clutchGame.value}, ${clutchEt} · ${F.clutchClock.value}, ${F.clutchScore.value} · ${F.clutchAmount.value} mUSDC of team liquidity, once`,
      ),
      [F.clutchGame, F.clutchNight, F.clutchClock, F.clutchScore, F.clutchAmount],
      3.5,
      10,
      { anchor: 'On December second' },
    ),
    // Draft 7: the card above says the numbers; the caption says what they are.
    cap(
      `Quoted from the pool's state, not a trade · after the deposit, ${F.impactShare.value} of the move before`,
      [F.clutchProbe, F.impactBefore, F.impactAfter, F.impactShare],
      10,
      14,
      { anchor: 'so a small trade' },
    ),
    cap(
      units(
        `Out at the final horn, before the halt · ${F.clutchSpent.value} mUSDC in, ${F.clutchCollected.value} back · ${F.clutchGap.value}`,
      ),
      [
        F.clutchWithdrawPath,
        F.clutchSpent,
        F.clutchCollected,
        F.clutchGap,
        F.clutchFinal,
        F.clutchDepositSig,
      ],
      14,
      20,
      { anchor: 'At the final horn' },
    ),
    // Draft 7: the board on screen says "built, with no swap yet"; the caption says why.
    cap(
      units(
        `${F.fleetCountNow.value} fleet agents, live since ${F.fleetLiveSince.value} · no NBA market had opened when read, so no swap yet`,
      ),
      [F.fleetCountNow, F.fleetLiveSince, F.fleetSwapsNow],
      20,
      23,
      { anchor: 'On December third' },
    ),
    cap(
      `On chain so far: ${F.proofSwapsNow.value} swaps · ${F.proofFansNow.value} by ${F.fanWalletsNow.value} fan wallets`,
      [F.proofSwapsNow, F.proofFansNow, F.fanWalletsNow],
      23,
      27,
      { anchor: 'And fans have started' },
    ),
    cap(
      `3-Night Fans: ${F.fans3Now.value} of a target of ${F.targetNow.value}`,
      [F.fans3Now, F.targetNow, F.metricsQuote],
      27,
      31,
      { anchor: 'Our pre-registered metric' },
    ),
    withSource(
      cap('Outside agents: dry run by default · counted as bots', [], 31, 35, {
        anchor: 'The next move',
      }),
      'docs/agents.md; packages/agent-kit/src/runner.ts:59',
    ),
  ],
}

// ---- scene 7: where we are going ---------------------------------------------------------------

const s7: PitchScene = {
  id: 'S7',
  title: 'Where we are going',
  tts: 'Where we are going: prices moved by the people watching. One builder and an AI coding agent built this; the limits are in the read-me. Horagon dot x y z. Game time, kept.',
  subtitle:
    'Where we are going: prices moved by the people watching. One builder and an AI coding agent built this; the limits are in the README. horagon.xyz. Game time, kept.',
  plannedSec: 18,
  beats: [{ before: 'Game time, kept.', ms: 1000 }],
  holdSec: 2.5,
  shots: [
    shot('P7-02', 'live-clip', 0, 3, {
      draw: 'clip',
      clip: {
        file: 'P7-02-nba-401910065-2026-12-01T0316.mp4',
        fromSec: 24,
        lenSec: 8,
        url: `${site}/game/${F.liveGameId.value}`,
        captured: 'recorded live from 2026-12-01 03:16 UTC (site b70f44f)',
        zoom: { to: 1.1, x: 0.5, y: 0.55 },
      },
    }),
    shot('P7-01', 'code', 4, 4, { draw: 'code' }, 'One builder'),
    shot('P7-04', 'remotion', 9, 3, { draw: 'sources' }, 'Horagon dot'),
    shot('P7-03', 'remotion', 12, 5, { draw: 'end' }, 'Game time, kept.'),
  ],
  captions: [
    withSource(
      cap('Where we are going · today: our bot moves these prices', [], 0, 4),
      'live page activity line',
    ),
    withSource(
      cap('Not audited · one person holds the admin, upgrade and guardian keys', [], 4, 9, {
        anchor: 'One builder',
      }),
      `README.md:271-272 @ ${F.codeCommit.value} "Security notes"`,
    ),
  ],
}

export const PITCH: Film<PitchDraw> = {
  id: PITCH_ID,
  maxSec: PITCH_MAX_SEC,
  scenes: [s1, s2, s3, s4, s5, s6, s7],
}
