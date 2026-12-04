// Tonight (Chronometer spec 4.1, R5; first-screen v2 §7, S9). The first screen comes first and
// streams (R38, §11.5): the H1 by tense and its lead render once the board answers or 400 ms pass,
// whichever is first, and every part that waits for data sits behind Suspense with a fallback of
// the same size, so the first paint is the final layout. While nothing is open (S1, S2, S5) the
// CTA block, the check link, the cost line and the hero follow: last night's story game as a kept
// face at the winner's low, with its moment chips, readout and disclosure (§7.2). Once a market
// is open (S3, S4) the open tense and the count lead, and the board's live faces are the hero
// (§7.7). Below: the board with the story card as its idle face (its tape, its tally and the
// night's other games), the mechanism rail, and the reference agent's note while its claim shows
// (W9). The record's count is the proof line's, in the layout (first screen v2 §5.1, S10). Right
// under the first screen, in every state: the proof strip and the chain tape, from one peeked
// GET /proof (docs/fleet-and-proof.md 4.6).
// Which layout shows is one pure decision, `firstScreen` (lib/server/first-screen.ts); the first
// screen's words are lib/server/hero.ts. Every loader starts at once, side by side. A slot says
// "none" only from an answer that said so: a late or failed read keeps its fallback (§10). The
// hero waits up to HERO_STORY_MS for last night and its story, the board only for the first
// frame's budget, and the night's strip shows in one place: the hero's while it shows, else the
// board's. On a cold load whose night comes after the board's wait, the hero has the face and the
// board keeps its Night dial with no story card (that state's one placement); a warm load has both.
import type { Metadata } from 'next'
import { connection } from 'next/server'
import { Suspense } from 'react'
import { boardGlyphs } from '../components/board-glyphs'
import { ChainTape } from '../components/chain-tape'
import { AgentNote } from '../components/chrono/agent-line'
import { HowItWorks } from '../components/chrono/hero'
import { PracticeCard } from '../components/chrono/practice-card'
import { PracticeStrip } from '../components/chrono/practice-strip'
import {
  CheckFallback,
  CheckLink,
  CtaBlock,
  CtaFallback,
  FirstScreenFrame,
  HeroEmpty,
  HeroFace,
  HeroFallback,
  HeroStrip,
} from '../components/first-screen'
import { LastNightStrip } from '../components/last-night'
import { PitchFilm } from '../components/pitch-film'
import { ProofRail } from '../components/proof-rail'
import { ProofStrip } from '../components/proof-strip'
import { IdleFoot, StoryCard } from '../components/story-card'
import { TonightBoard } from '../components/tonight-board'
import { practiceStrip } from '../lib/chrono/practice'
import { HOME_TITLE, SITE_DESCRIPTION } from '../lib/meta'
import { TAPE_ROWS, TAPE_ROWS_OPEN } from '../lib/proof'
import {
  initialBoard,
  initialLastNight,
  initialPractice,
  initialStory,
  proofWithin,
} from '../lib/server/api'
import {
  agentNoteHolds,
  firstScreen,
  screenState,
  type ToldNight,
  toldNight,
} from '../lib/server/first-screen'
import {
  CTA_CAP_MS,
  CTA_LATE_MS,
  ctaOf,
  heroDraws,
  isOpenState,
  nextNight,
  nightWhose,
} from '../lib/server/hero'
import { HERO_STORY_MS, INITIAL_TIMEOUT_MS, type InitialBoard, within } from '../lib/server/initial'
import { type LastNight, lastNightHeadParts, rowsOfNight } from '../lib/server/last-night'

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: SITE_DESCRIPTION,
  openGraph: {
    title: HOME_TITLE,
    description: SITE_DESCRIPTION,
    type: 'website',
    siteName: 'Horagon',
  },
  twitter: { title: HOME_TITLE, description: SITE_DESCRIPTION, card: 'summary_large_image' },
}

/** The story's own wait when the first three used the whole first-frame budget. */
const STORY_FLOOR_MS = 200

type Story = Awaited<ReturnType<typeof initialStory>>

/** One request's loaders, started together; each part awaits only what it needs. */
interface Loads {
  started: number
  board: Promise<InitialBoard>
  /**
   * Last night within HERO_STORY_MS of the request (the hero's side: `told`, `story`); null only
   * for an observed absence, undefined when it did not load in that time.
   */
  lastNight: Promise<LastNight | null | undefined>
  /** The same shared read within the first frame's budget: the board's. */
  boardLastNight: Promise<LastNight | null | undefined>
  practice: ReturnType<typeof initialPractice>
  /** The night the story tells (`toldNight`): found, seen to be none, or not loaded. */
  told: Promise<ToldNight>
  /**
   * Its story, within HERO_STORY_MS of the request: the hero and the check link, which both stream
   * in boxes of their own size, so they can wait for it.
   */
  story: Promise<Story>
  /**
   * The story the hero draws as a face (`heroDraws`); null when it has none to draw, and the hero
   * shows the night's strip instead.
   */
  heroStory: Promise<Story>
}

function startLoads(): Loads {
  const started = Date.now()
  const left = (budget: number) => Math.max(STORY_FLOOR_MS, budget - (Date.now() - started))
  const board = initialBoard()
  // One shared read, which may outlast both waits: each side takes what came in its own budget.
  const night = initialLastNight()
  const lastNight = within(night, left(HERO_STORY_MS))
  const boardLastNight = within(night, left(INITIAL_TIMEOUT_MS))
  const practice = initialPractice()
  // The record's count is the proof line's (app/layout.tsx), peeked there and never awaited.
  const told = Promise.all([board, lastNight]).then(([b, last]) => toldNight(b.games, b.now, last))
  const story = told.then((t) =>
    t.kind === 'found'
      ? initialStory(t.night.date, left(HERO_STORY_MS), t.night.settled === true)
      : null,
  )
  const heroStory = Promise.all([board, story]).then(([b, s]) =>
    s && heroDraws(s.game, b.now) ? s : null,
  )
  return { started, board, lastNight, boardLastNight, practice, told, story, heroStory }
}

/** What is left of the first frame's budget for the board's own waits. */
const boardLeft = (loads: Loads) =>
  Math.max(STORY_FLOOR_MS, INITIAL_TIMEOUT_MS - (Date.now() - loads.started))

/**
 * The CTA (§7.3): the page's Suspense shows the same-size fallback from the first paint, and the
 * real CTA streams into the same box when its data comes, up to CTA_LATE_MS after the request.
 * Data that never comes (or a board that did not answer) leaves the fallback settled: its static,
 * true line and a link to /practice, never a check that reads as still running. Its state is its
 * own board's, not the tense's: a board later than CTA_CAP_MS leaves the tense at "nothing
 * open", and the CTA must still lead to the markets that are open.
 */
async function CtaSlot({ loads }: { loads: Loads }) {
  const left = Math.max(0, CTA_LATE_MS - (Date.now() - loads.started))
  const got = await within(Promise.all([loads.board, loads.practice]), left)
  if (!got || got[0].games === undefined) return <CtaFallback settled />
  const [b, practice] = got
  return (
    <CtaBlock
      cta={ctaOf({
        state: screenState(b.games, b.now),
        games: b.games,
        upcoming: b.upcoming,
        noneAhead: b.noneAhead,
        practice,
        now: b.now,
      })}
    />
  )
}

/** The check link (§7.2): to the told story's own /verify, else the night's first market. */
async function CheckSlot({ loads }: { loads: Loads }) {
  const [b, told, story] = await Promise.all([loads.board, loads.told, loads.story])
  const night = told.kind === 'found' ? told.night : null
  const market = story?.game.market ?? night?.rows[0]?.market ?? null
  const whose = night ? nightWhose(lastNightHeadParts(night, b.now).head, night.date) : ''
  return <CheckLink market={market} whose={whose} />
}

/**
 * The hero (§7.2, §10): the face; the night's strip when /nights missed or outlasted the hero's
 * wait; the empty card only for an observed absence; and while the night did not load, the
 * same-size fallback stays, so a late or failed read never reads as "none".
 */
async function HeroSlot({ loads }: { loads: Loads }) {
  const [b, told, story] = await Promise.all([loads.board, loads.told, loads.heroStory])
  if (told.kind === 'unknown') return <HeroFallback />
  if (told.kind === 'none') return <HeroEmpty next={nextNight(b)} now={b.now} />
  return story ? (
    <HeroFace g={story.game} night={story.night} now={b.now} />
  ) : (
    <HeroStrip night={told.night} now={b.now} />
  )
}

/**
 * The board and what follows it, laid out by `firstScreen` (§3). It waits for last night and the
 * story only within the first frame's budget. While the hero shows the night it takes the hero's
 * story (`heroStory`): when the hero has no face to draw it shows the night's strip, and the board
 * then shows neither the story card nor the strip (one placement per state).
 */
async function BoardSlot({ loads, hero }: { loads: Loads; hero: boolean }) {
  const wait = boardLeft(loads)
  const [initial, lastNight, practice, story] = await Promise.all([
    loads.board,
    loads.boardLastNight,
    loads.practice,
    within(hero ? loads.heroStory : loads.story, wait).then((s) => s ?? null),
  ])
  const screen = firstScreen({
    games: initial.games,
    now: initial.now,
    lastNight: lastNight ?? null,
    story,
    practice,
    hero,
  })
  const { night } = screen
  const rows = story ? rowsOfNight(story.night, story.game.id) : []
  const strip = practiceStrip(practice, initial.now)
  // S6: the run on the court leads the idle face (never with FLAG_PRACTICE off).
  const lead =
    screen.lead && practice ? (
      <PracticeCard run={screen.lead} counterparty={practice.counterparty} />
    ) : undefined
  const face =
    screen.face === 'story' && story ? (
      <StoryCard story={story} now={initial.now} variant={screen.compact ? 'lg-full' : 'full'} />
    ) : screen.face === 'strip' && night ? (
      <LastNightStrip night={night} now={initial.now} className="" />
    ) : undefined
  // While a run leads, the foot drops the strip's own "Practice game live" line.
  const foot =
    screen.idle && night ? (
      <IdleFoot rows={rows} date={night.date} strip={screen.compact ? null : strip} />
    ) : undefined
  // W9: the agent note only while its claim shows (agent calls on the story night, or a listed
  // market moved tonight).
  const agentNote = agentNoteHolds(initial.games, initial.now, story?.night)
  return (
    <>
      {/* The open foot follows the board whenever no idle face shows: S3/S4 (or no night to
          tell) from the first frame, and S1/S2 once the poll sees the first market open (G4).
          "How it works" under the board at 375, the compact story, then the Practice line. */}
      <TonightBoard
        initial={initial}
        state={screen.state}
        glyphs={boardGlyphs()}
        idleLead={lead}
        idleFace={face}
        idleFoot={foot}
        openFoot={
          <>
            <HowItWorks className="mt-4 sm:hidden" />
            {story ? (
              <div className="mt-8">
                <StoryCard story={story} now={initial.now} variant="compact" rows={rows} />
              </div>
            ) : (
              screen.openStrip && night && <LastNightStrip night={night} now={initial.now} />
            )}
            <PracticeStrip strip={strip} className="mt-6" />
          </>
        }
      />
      {/* The mechanism rail (C5): static text, so it waits for nothing (the counts are the proof
          line's, in the layout). */}
      <ProofRail />
      {agentNote && <AgentNote />}
    </>
  )
}

export default async function TonightPage() {
  // Per request: the board's data is live, and the build opens no DB or RPC connection.
  await connection()
  const loads = startLoads()
  // The first-glance proof (docs/fleet-and-proof.md 4.6), in every state: the held counts at once,
  // or one read within PROOF_CAP_MS, started beside the board's so it adds no serial wait.
  const proofRead = proofWithin()
  // The tense needs to know whether a market is open: the board, within the CTA's own cap. A
  // board that is later than that is taken as nothing open (S2's tense, true of a finished game).
  const early = await within(loads.board, CTA_CAP_MS)
  const state = screenState(early?.games, early?.now ?? Math.floor(Date.now() / 1000))
  const open = isOpenState(state)
  const proof = await proofRead
  return (
    <>
      <FirstScreenFrame
        state={state}
        cta={
          <Suspense fallback={<CtaFallback />}>
            <CtaSlot loads={loads} />
          </Suspense>
        }
        check={
          <Suspense fallback={<CheckFallback />}>
            <CheckSlot loads={loads} />
          </Suspense>
        }
        hero={
          open ? null : (
            <Suspense fallback={<HeroFallback />}>
              <HeroSlot loads={loads} />
            </Suspense>
          )
        }
      />
      {/* The pitch film (components/pitch-film.tsx): right under the first screen while nothing is
          on the court; after the live board while a market is open. */}
      {!open && <PitchFilm />}
      <ProofStrip proof={proof} />
      {/* Shorter while a market is open, so the live board stays near the fold. */}
      <ChainTape proof={proof} rows={open ? TAPE_ROWS_OPEN : TAPE_ROWS} />
      {/* "#tonight": the CTA's target in S1, S2 and S5, clear of the sticky header. */}
      <div id="tonight" className="scroll-mt-20">
        <Suspense fallback={null}>
          <BoardSlot loads={loads} hero={!open} />
        </Suspense>
      </div>
      {open && <PitchFilm className="mt-8" />}
    </>
  )
}
