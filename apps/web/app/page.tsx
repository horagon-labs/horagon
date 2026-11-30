// Tonight (Chronometer spec 4.1, R5; first-screen v2 §7, S9). The first screen comes first and
// streams (R38, §11.5): the H1 by tense and its lead render once the board answers or 400 ms pass,
// whichever is first, and every part that waits for data sits behind Suspense with a fallback of
// the same size, so the first paint is the final layout. While nothing is open (S1, S2, S5) the
// CTA block, the check link, the cost line and the hero follow: last night's story game as a kept
// face at the winner's low, with its moment chips, readout and disclosure (§7.2). Once a market
// is open (S3, S4) the open tense and the count lead, and the board's live faces are the hero
// (§7.7). Below: the board with the story card as its idle face (its tape, its tally and the
// night's other games), the proof rail, and the reference agent's note while its claim shows (W9).
// Which layout shows is one pure decision, `firstScreen` (lib/server/first-screen.ts); the first
// screen's words are lib/server/hero.ts. Every loader starts at once, side by side.
import type { Metadata } from 'next'
import { connection } from 'next/server'
import { Suspense } from 'react'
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
import { ProofRail } from '../components/proof-rail'
import { IdleFoot, StoryCard } from '../components/story-card'
import { TonightBoard } from '../components/tonight-board'
import { practiceStrip } from '../lib/chrono/practice'
import { HOME_TITLE, SITE_DESCRIPTION } from '../lib/meta'
import {
  initialBoard,
  initialLastNight,
  initialPractice,
  initialRecord,
  initialStory,
} from '../lib/server/api'
import {
  agentNoteHolds,
  firstScreen,
  type ScreenState,
  screenState,
  storyNight,
} from '../lib/server/first-screen'
import { CTA_CAP_MS, ctaOf, isOpenState, nightWhose } from '../lib/server/hero'
import { INITIAL_TIMEOUT_MS, type InitialBoard, within } from '../lib/server/initial'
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

/** The story's own wait when the first four used the whole first-frame budget. */
const STORY_FLOOR_MS = 200

type Story = Awaited<ReturnType<typeof initialStory>>

/** One request's loaders, started together; each part awaits only what it needs. */
interface Loads {
  started: number
  board: Promise<InitialBoard>
  lastNight: Promise<LastNight | null>
  practice: ReturnType<typeof initialPractice>
  record: ReturnType<typeof initialRecord>
  /** The night the story tells (storyNight) and its story, under what is left of the budget. */
  told: Promise<{ night: LastNight | null; story: Story }>
}

function startLoads(): Loads {
  const started = Date.now()
  const board = initialBoard()
  const lastNight = initialLastNight()
  const practice = initialPractice()
  const record = initialRecord()
  const told = (async () => {
    const [b, last] = await Promise.all([board, lastNight])
    const night = storyNight(b.games, b.now, last)
    const story = night
      ? await initialStory(
          night.date,
          Math.max(STORY_FLOOR_MS, INITIAL_TIMEOUT_MS - (Date.now() - started)),
        )
      : null
    return { night, story }
  })()
  return { started, board, lastNight, practice, record, told }
}

/** The CTA (§7.3): its data within CTA_CAP_MS of the request, else the fallback stays. */
async function CtaSlot({ loads, state }: { loads: Loads; state: ScreenState }) {
  const left = Math.max(0, CTA_CAP_MS - (Date.now() - loads.started))
  const got = await within(Promise.all([loads.board, loads.practice]), left)
  if (!got || got[0].games === undefined) return <CtaFallback />
  const [b, practice] = got
  return (
    <CtaBlock cta={ctaOf({ state, games: b.games, upcoming: b.upcoming, practice, now: b.now })} />
  )
}

/** The check link (§7.2): to the told story's own /verify, else the night's first market. */
async function CheckSlot({ loads }: { loads: Loads }) {
  const [b, { night, story }] = await Promise.all([loads.board, loads.told])
  const market = story?.game.market ?? night?.rows[0]?.market ?? null
  const whose = night ? nightWhose(lastNightHeadParts(night, b.now).head, night.date) : ''
  return <CheckLink market={market} whose={whose} />
}

/** The hero (§7.2, §10): the face, else the night's strip on a /nights miss, else empty. */
async function HeroSlot({ loads }: { loads: Loads }) {
  const [b, { night, story }] = await Promise.all([loads.board, loads.told])
  if (story && night) {
    const face = <HeroFace g={story.game} night={story.night} now={b.now} />
    if (face) return face
  }
  if (night) return <HeroStrip night={night} now={b.now} />
  return <HeroEmpty upcoming={b.upcoming} now={b.now} />
}

/** The proof rail (W6), under the first screen. */
async function ProofSlot({ loads }: { loads: Loads }) {
  const [record, { night, story }] = await Promise.all([loads.record, loads.told])
  return (
    <ProofRail record={record} proofMarket={story?.game.market ?? night?.rows[0]?.market ?? null} />
  )
}

/** The board and what follows it, laid out by `firstScreen` (§3). */
async function BoardSlot({ loads }: { loads: Loads }) {
  const [initial, lastNight, practice, { story }] = await Promise.all([
    loads.board,
    loads.lastNight,
    loads.practice,
    loads.told,
  ])
  const screen = firstScreen({ games: initial.games, now: initial.now, lastNight, story, practice })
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
              night && <LastNightStrip night={night} now={initial.now} />
            )}
            <PracticeStrip strip={strip} className="mt-6" />
          </>
        }
      />
      {/* After the board, so its late answer moves nothing above it (CLS 0). */}
      <Suspense fallback={null}>
        <ProofSlot loads={loads} />
      </Suspense>
      {agentNote && <AgentNote />}
    </>
  )
}

export default async function TonightPage() {
  // Per request: the board's data is live, and the build opens no DB or RPC connection.
  await connection()
  const loads = startLoads()
  // The tense needs to know whether a market is open: the board, within the CTA's own cap. A
  // board that is later than that is taken as nothing open (S2's tense, true of a finished game).
  const early = await within(loads.board, CTA_CAP_MS)
  const state = screenState(early?.games, early?.now ?? Math.floor(Date.now() / 1000))
  const open = isOpenState(state)
  return (
    <>
      <FirstScreenFrame
        state={state}
        cta={
          <Suspense fallback={<CtaFallback />}>
            <CtaSlot loads={loads} state={state} />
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
      {/* "#tonight": the CTA's target in S1, S2 and S5, clear of the sticky header. */}
      <div id="tonight" className="scroll-mt-20">
        <Suspense fallback={null}>
          <BoardSlot loads={loads} />
        </Suspense>
      </div>
    </>
  )
}
