// The pitch film (R11 revision 3.1, pitch-script-v3.md) as data: seven scenes, one voice request
// each, sent exactly as the script writes it; the subtitles; the beats; every shot with its
// planned place; and every caption with its sources. Caption numbers are read from PITCH_FACTS,
// never typed. Scene 4 waits for the user's P4-01A take and is not voiced; its slots are marked.
import type { ClipSpec } from '../../film/clip'
import type { Fact, Film, FilmCaption, FilmScene, FilmShot, Token } from '../../film/types'
import { PITCH_FACTS as F, PITCH_TOKENS as T } from './facts'

export type PitchDraw =
  | { draw: 'question' }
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
  beats: [
    { before: 'The market on that game', ms: 800 },
    { before: 'This is Horagon', ms: 500 },
  ],
  shots: [
    shot('P1-01', 'remotion', 0, 3, { draw: 'question' }),
    shot('P1-02', 'remotion', 5, 6, { draw: 'hero' }, 'The market on that game'),
    shot('P1-03', 'remotion', 13, 2.5, { draw: 'heroFinal' }, 'They won by one'),
    shot(
      'P1-04',
      'site-clip',
      16,
      2.5,
      {
        draw: 'clip',
        clip: { file: 'P1-04.mp4', fromSec: 0, lenSec: 3, url: `${site}/game/nba-401909330` },
      },
      'This is Horagon',
    ),
    shot('P1-05', 'site-clip', 19, 2.5, {
      draw: 'clip',
      clip: { file: 'P1-05.mp4', fromSec: 0, lenSec: 3, url: `${site}/` },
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
        },
      },
      'At our first read',
    ),
  ],
  captions: [
    cap(`One ${F.seed.value} mUSDC seed per game, the only liquidity it gets`, [F.seed], 0, 6),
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
      `Closed ${F.haltLatency.value} s after our first read of the final`,
      [F.haltLatency, F.liveGame],
      30,
      33,
      { anchor: 'and trading stops' },
    ),
  ],
}

// ---- scene 4: one gesture (waits for the user's take) ------------------------------------------

const s4: PitchScene = {
  id: 'S4',
  title: 'One gesture',
  tts: 'For a fan: free play money, a wallet in your browser, and you hold to call your team. The button only says what is true: sending, recording, then a receipt once the chain confirms. On Solana, our sponsor pays the fee, so a wallet holding zero SOL can call, and the receipt lands in seconds.',
  subtitle:
    'For a fan: free play money, a wallet in your browser, and you hold to call your team. The button only says what is true: sending, recording, then a receipt once the chain confirms. On Solana, our sponsor pays the fee, so a wallet holding 0 SOL can call, and the receipt lands in seconds.',
  plannedSec: 24,
  beats: [{ before: 'The button only says', ms: 400 }],
  blocked:
    "waits for the user's P4-01A take (blocker B2); its last line is gated on the take's counter",
  shots: [
    shot('P4-01A', 'user', 0, 10, {
      draw: 'slate',
      title: 'USER TAKE P4-01A PENDING',
      lines: [
        'The hold-to-call ritual at 375 × 812, recorded by the user (script §5, version A)',
        'Strip: www.horagon.xyz/practice · recorded by the builder on a Practice market · team wallet · never counted',
      ],
      tokens: [T.take, T.callConfirm],
    }),
    shot('P4-02', 'remotion', 13, 4, {
      draw: 'slate',
      title: 'CHAIN CARD OF THIS CALL PENDING',
      lines: [
        'Devnet getTransaction of the take: fee payer, the take wallet’s SOL before and after',
      ],
      tokens: [T.takeSig, T.takeSol],
    }),
    shot('P4-03', 'remotion', 19, 4, { draw: 'fanCall' }),
  ],
  captions: [
    withSource(
      cap('Trading sits behind "I am 18 or older" · play money, no real value', [], 0, 4),
      'apps/web/components/age-dialog.tsx:19; README "Play money"',
    ),
    cap(`Hold ${F.holdSec.value} s to call · release early and nothing is sent`, [F.holdSec], 4, 9),
    cap(
      '"Call recorded" appears only after the chain confirms · this take: {{call_confirm_s}} s',
      [],
      9,
      13,
      {
        tokens: [T.callConfirm],
        source: 'apps/web/lib/chrono/call-words.ts (recordedHeading); the take',
      },
    ),
    cap('This call · fee paid by the sponsor · wallet {{take_sol}} SOL', [], 13, 19, {
      tokens: [T.takeSol],
      source: 'devnet getTransaction of {{take_sig}}, read at render',
    }),
    cap(
      `The first fan call on a counted market · fee paid by the sponsor · wallet ${F.fanSolAfter.value} SOL`,
      [F.fanSolBefore, F.fanSolAfter, F.fanSig],
      19,
      24,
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
  shots: [
    shot('P5-02', 'live-clip', 0, 5, {
      draw: 'clip',
      clip: {
        file: 'P5-02-nba-401910064-2026-12-01T0322.mp4',
        fromSec: 23,
        lenSec: 12,
        url: `${site}/game/nba-401910064`,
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
    cap(`Real MCP session, recorded ${F.mcpAt.value} · public devnet RPC`, [F.mcpAt], 23, 30, {
      anchor: 'or with any AI agent',
    }),
  ],
}

// ---- scene 6: so far ---------------------------------------------------------------------------

const s6: PitchScene = {
  id: 'S6',
  title: 'So far',
  tts: "Over three counted nights, our bot made nine hundred seventy-three swaps. Fans made one. Our pre-registered metric, wallets trading on three different nights, stands at zero of a hundred, so far. The next move can be yours, or your agent's, through our open agent kit. Agents are counted as bots, never as fans.",
  subtitle: `Over ${F.nights.value} counted nights, our bot made ${F.botTotal.value} swaps. Fans made ${F.fanTotal.value}. Our pre-registered metric, wallets trading on 3 different nights, stands at {{fans_3night}} of ${F.target.value}, so far. The next move can be yours, or your agent's, through our open agent kit. Agents are counted as bots, never as fans.`,
  plannedSec: 24,
  beats: [{ before: 'The next move', ms: 400 }],
  shots: [
    shot('P6-01', 'remotion', 0, 6, { draw: 'nights' }),
    shot('P6-02', 'remotion', 8, 4, { draw: 'quote' }, 'Our pre-registered metric'),
    shot(
      'P6-03',
      'site-clip',
      13,
      3.5,
      {
        draw: 'clip',
        clip: {
          file: 'P6-03.mp4',
          fromSec: 0,
          lenSec: 5,
          url: `${site}/nights/2026-11-29/opengraph-image`,
          push: 0.04,
        },
      },
      'The next move',
    ),
    shot('P6-04', 'remotion', 18, 4, { draw: 'agentKit' }, 'through our open agent kit'),
  ],
  captions: [
    cap(
      `${F.nightRange.value}: ${F.markets.value} markets, all final on chain`,
      [F.nightRange, F.markets],
      0,
      4,
    ),
    cap(
      `Bot ${F.swapsByNight.value} = ${F.botTotal.value} swaps · fans ${F.fanTotal.value} swap, ${F.fanTotal.value} wallet`,
      [F.swapsByNight, F.botTotal, F.fanTotal],
      4,
      8,
      { anchor: 'Fans made one' },
    ),
    cap(
      `3-Night Fans: {{fans_3night}} of a target of ${F.target.value}`,
      [F.target, F.metricsQuote],
      8,
      13,
      {
        anchor: 'Our pre-registered metric',
        tokens: [T.fans3],
      },
    ),
    withSource(
      cap('Every share card names who moved the price', [], 13, 18, { anchor: 'The next move' }),
      'apps/web/lib/og-card.ts:102',
    ),
    withSource(
      cap('Outside agents: dry run by default · counted as bots', [], 18, 24, {
        anchor: 'Agents are counted',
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
