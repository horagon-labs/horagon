// The result read's server parts (first screen v2 §6, S11a): the eyebrow and scoreline, the
// stranger's context, the resolved face, the movement, "Where this check stops" and the glossary.
// No hooks and no client module: on /verify/<market> they render on the server and ship no JS,
// so the head reads and prints with JS off. The check island (components/verify-run.tsx) places
// them in order around its own parts; when the server could not reach our record, it loads this
// module on demand and draws the same parts in the browser. Every link is a plain <a> (R33).
import type { ReactNode } from 'react'
import { whoMoved } from '../lib/agent'
import { faceModel } from '../lib/chrono/face'
import { percent } from '../lib/format'
import { glue } from '../lib/glue'
import { resultFace } from '../lib/result-face'
import {
  eyebrow,
  GLOSSARY,
  type Milestone,
  movement,
  type ResultData,
  STOP_LINES,
  scoreState,
  team,
} from '../lib/result-read'
import { KeptFace } from './chrono/kept-face'
import { FeedText, feedText, TEAM_MAX } from './feed-text'
import { Glyph } from './glyph'

const LINK = 'text-ink underline underline-offset-4'
/** The face's width: 200 px at 375, 240 from 768 (§6 item 5). */
export const FACE_PX = { narrow: 200, wide: 240 } as const

/** The server-rendered parts, each placed by the island. */
export interface ResultSlots {
  score: ReactNode
  context: ReactNode
  face: ReactNode
  faceWords: ReactNode
  movement: ReactNode
  stop: ReactNode
  glossary: ReactNode
  /** The face's side: the home side's chance (true), else the away side's. */
  faceHome: boolean
}

/** Eyebrow (mono 12) and scoreline (mono display, both teams at one size and weight). */
export function ResultScore({ d }: { d: ResultData }) {
  const g = d.game
  // One line for a screen reader; the visual below reads in pieces. team() and feedText() clean
  // the feed's words as FeedText does.
  const spoken = `${team(g.away)} ${feedText(g.awayScore, 4)}, ${team(g.home)} ${feedText(g.homeScore, 4)}, ${scoreState(g)}`
  return (
    <div className="space-y-2" data-result-score>
      <p className="ledger text-12 uppercase tracking-[0.12em] text-ink-muted">{eyebrow(g)}</p>
      <p className="ledger text-display font-medium text-ink" data-scoreline>
        <span className="sr-only" data-scoreline-spoken>
          {spoken}
        </span>
        <span aria-hidden="true">
          <FeedText value={g.away} max={TEAM_MAX} /> <FeedText value={g.awayScore} max={4} />
          <span className="text-ink-muted"> · </span>
          <FeedText value={g.home} max={TEAM_MAX} /> <FeedText value={g.homeScore} max={4} />
          {/* The state takes its own line at every width: the display step fits the two
              scores in one line of the card, not the state too, so no line starts on a
              separator. */}
          <span className="block whitespace-nowrap">{scoreState(g)}</span>
        </span>
      </p>
    </div>
  )
}

/** For a stranger handed the link (case B); the island hides it for a holder. */
export const CONTEXT_LINE = glue(
  'Horagon runs one play-money market per NBA game on Solana devnet. This page checks one result in your own browser.',
)

export function ResultContext() {
  return (
    <p className="text-body text-ink-muted" data-result-context>
      {CONTEXT_LINE}
    </p>
  )
}

/** The resolved face (KeptFace, 0 JS) at 200 px, 240 from 768; its words go under the engraving. */
export function ResultFaceSvg({ d, now }: { d: ResultData; now: number }) {
  const f = resultFace(d, now)
  return <KeptFace input={f.input} surface="hero" size={FACE_PX.narrow} words={false} />
}

/**
 * The face's words: its state line, then where the price stood when trading closed, then, in
 * the sentence right after that price, who moved it (§5.3).
 */
export function ResultFaceWords({ d, now }: { d: ResultData; now: number }) {
  const f = resultFace(d, now)
  // KeptFace's own words (faceModel's lines): the island shows them under the engraving ring, so
  // the face itself is drawn without them (words={false}).
  const lines = faceModel(f.input, { surface: 'hero', size: FACE_PX.narrow }).lines
  const moved = whoMoved(d.game.activity, d.resolution.status === 'open')
  return (
    <div className="space-y-1 text-center text-13 text-ink-muted" data-face-words>
      {lines.map((line, i) => (
        <p key={line} className={i === 0 ? 'text-ink' : undefined}>
          {line}
        </p>
      ))}
      {f.close !== null && (
        <>
          <p data-close-line>
            Price when trading closed, at the bar on the rim:{' '}
            <span className="ledger text-ink">
              <FeedText value={f.side} max={TEAM_MAX} /> {percent(f.close)}
            </span>
          </p>
          <p data-who-moved>
            {moved.lead} <span className="ledger text-12">{moved.tally}</span>
          </p>
        </>
      )}
    </div>
  )
}

/** A milestone's dot: done filled, now ringed, next hollow (shape, never colour alone). */
function Dot({ state }: { state: Milestone['state'] }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0" data-dot={state}>
      {state === 'now' && (
        <circle cx="8" cy="8" r="7" className="fill-none stroke-ink" strokeWidth="1.5" />
      )}
      <circle
        cx="8"
        cy="8"
        r={state === 'now' ? 3.5 : 5}
        strokeWidth="1.5"
        className={state === 'next' ? 'fill-surface-raised stroke-rule' : 'fill-ink stroke-ink'}
      />
    </svg>
  )
}

/** The movement (§6 item 6): our record's times in ET · UTC, each step with its explorer link. */
export function ResultMovement({ d, now }: { d: ResultData; now: number }) {
  const steps = movement(d, now)
  return (
    <section aria-labelledby="movement-title" className="space-y-3" data-movement>
      <h2 id="movement-title" className="text-title font-medium text-ink">
        How it moved
      </h2>
      <p className="text-13 text-ink-muted print:hidden">
        Times from our record, in ET and UTC. Each step on chain links to its transaction.
      </p>
      <ol className="relative">
        {steps.map((s, i) => (
          <li
            key={s.key}
            className="relative grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 pb-4 last:pb-0"
            data-step={s.key}
            data-state={s.state}
          >
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute top-5 bottom-0 left-[7.25px] w-[1.5px] ${s.state === 'next' ? 'bg-rule-faint' : 'bg-ink'}`}
              />
            )}
            <span className="pt-0.5">
              <Dot state={s.state} />
            </span>
            <div className="min-w-0 space-y-0.5">
              <p className={`text-13 ${s.state === 'next' ? 'text-ink-muted' : 'text-ink'}`}>
                {s.label}
                {s.state === 'next' && <span className="text-ink-muted"> · not yet</span>}
                {s.state === 'now' && <span className="sr-only"> (the step now)</span>}
              </p>
              {(s.time || s.note) && (
                <p className="ledger text-12 text-ink-muted">
                  {[s.time ? glue(s.time) : null, s.note].filter(Boolean).join(' ')}
                </p>
              )}
              {s.href && (
                <a
                  href={s.href}
                  target="_blank"
                  rel="noreferrer"
                  className={`${LINK} inline-flex min-h-11 items-center gap-1 text-13 print:hidden`}
                >
                  View on explorer
                  <span className="sr-only"> ({s.label})</span>
                  <Glyph name="arrow-out" />
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** "Where this check stops" (§6 item 10), then the limits link. */
export function ResultStop() {
  return (
    <section
      aria-labelledby="stop-title"
      className="space-y-2 rounded-card border border-rule p-4"
      data-stop
    >
      <h2 id="stop-title" className="text-15 font-medium text-ink">
        Where this check stops
      </h2>
      <p className="text-body text-ink">{STOP_LINES.join(' ')}</p>
      <p className="text-13 print:hidden">
        <a href="/limits" className={`${LINK} inline-flex min-h-11 items-center gap-1`}>
          What we keep, and what we cannot vouch for
          <Glyph name="arrow" />
        </a>
      </p>
    </section>
  )
}

/** "Words used here" (§6 item 11): a <dl>, in the UI voice. */
export function ResultGlossary() {
  return (
    <section aria-labelledby="words-title" className="space-y-3" data-glossary>
      <h2 id="words-title" className="text-title font-medium text-ink">
        Words used here
      </h2>
      <dl className="space-y-3">
        {GLOSSARY.map((w) => (
          <div key={w.term} className="border-t border-rule-faint pt-3">
            <dt className="text-13 font-medium text-ink">{w.term}</dt>
            <dd className="text-13 text-ink-muted">{glue(w.gloss)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Every part of the read for one market, for the island to place. */
export function resultSlots(d: ResultData, now: number): ResultSlots {
  return {
    score: <ResultScore d={d} />,
    context: <ResultContext />,
    face: <ResultFaceSvg d={d} now={now} />,
    faceWords: <ResultFaceWords d={d} now={now} />,
    movement: <ResultMovement d={d} now={now} />,
    stop: <ResultStop />,
    glossary: <ResultGlossary />,
    faceHome: resultFace(d, now).home,
  }
}

/** No market at the address, or our record could not be read: the page says which. */
export function ResultMissing({ kind }: { kind: 'not-found' | 'unavailable' }) {
  return (
    <section className="mx-auto max-w-[62ch] space-y-4 py-6" data-result-missing={kind}>
      <p className="ledger text-12 uppercase tracking-[0.12em] text-ink-muted">Result</p>
      <h1 className="text-display font-medium text-ink">
        {kind === 'not-found'
          ? 'There is no Horagon market at this address.'
          : 'Our record did not answer, so this result cannot be read right now.'}
      </h1>
      <p className="text-body text-ink-muted">
        {kind === 'not-found'
          ? 'Check the link, or open a result from a game page.'
          : 'Reload the page in a moment to ask again.'}
      </p>
      <p>
        <a href="/" className={`${LINK} inline-flex min-h-11 items-center text-15`}>
          See tonight's games
        </a>
      </p>
    </section>
  )
}
