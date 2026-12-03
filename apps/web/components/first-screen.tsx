// The first screen of `/` (first-screen v2 §7, S9): the H1 by tense, the lead, the CTA block by
// state, the check link and the cost line; then, while nothing is open, the hero: last night's
// kept face at the winner's low, its moment chips, the readout and who moved the price. Server
// components only, with plain links and no script (0 client JS on `/`, R18, R30, R31): the chips
// are native radios, and CSS `:has()` shows the checked frame (app/globals.css, "Moment chips").
// Every box here has a fixed size, so each fallback takes exactly the room of what replaces it
// (CLS 0, §11.5), and no fallback line is longer than its data line (§10).
import type { NightGame } from '@horagon/sdk'
import type { ReactNode } from 'react'
import type { Upcoming } from '../lib/chrono/board'
import type { NightFrame } from '../lib/chrono/face-data'
import type { ScreenState } from '../lib/server/first-screen'
import {
  CHECK_FALLBACK,
  COST_LINE,
  CTA_FALLBACK,
  type Cta,
  checkLine,
  disclosure,
  FAN_JOB,
  faceLabel,
  HERO_EMPTY_TITLE,
  heroEmptyLine,
  heroFace,
  heroFrames,
  heroTitle,
  isOpenState,
  LEAD_IDLE,
  LEAD_OPEN,
  MOMENT_LABEL,
  momentLine,
  momentNote,
  momentSpoken,
  restFrame,
} from '../lib/server/hero'
import { type LastNight, lastNightHeadParts } from '../lib/server/last-night'
import { KeptFace } from './chrono/kept-face'
import { feedText, TEAM_MAX } from './feed-text'
import { LastNightStrip } from './last-night'

const cls = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

/** An arrow drawn as a path (U+2192 is outside the built fonts, §8.3). */
function ArrowRight({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={cls('size-4 flex-none', className)}>
      <path
        d="M2.5 8h10M9 4.5 12.5 8 9 11.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** ▲, our model's mark, drawn as the face draws it (a path, never the U+25B2 glyph). */
function ModelMark() {
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true" className="mb-px inline size-2.5 align-baseline">
      <path d="M5 1.2 9.2 8.8H.8Z" className="fill-ink" />
    </svg>
  )
}

/**
 * ● for "markets open now", drawn (U+25CF is not in the built fonts), in the button's own ink: the
 * board's count line keeps the one Live blue dot (first-screen W4).
 */
function LiveDot() {
  return (
    <svg viewBox="0 0 8 8" aria-hidden="true" className="size-2 flex-none">
      <circle cx={4} cy={4} r={4} fill="currentColor" />
    </svg>
  )
}

/** The H1 by tense and its lead (§7.1, §7.2, §7.7): the LCP element, rendered before any data. */
export function HeroHead({ state }: { state: ScreenState }) {
  const open = isOpenState(state)
  return (
    <>
      {/* The fan's job, the first line under the brand in every tense: one 16 px line at 375,
          smaller than the H1, so the H1 stays the LCP element and §7.2 still ends above the
          banner's two-line top (y 755). */}
      <p className="mb-1 text-13 leading-4 font-medium text-ink lg:mb-2" data-fan-job>
        {FAN_JOB}
      </p>
      <h1
        id="hero-title"
        className="text-display font-medium text-balance text-ink"
        data-tense={open ? 'open' : 'idle'}
      >
        {heroTitle(state)}
      </h1>
      {/* Below sm each sentence of the idle lead is its own block (what, why trust, how): the
          same five lines at 375, and the H1 stays the largest text, so it is the LCP element. */}
      <p className="mt-3 text-lead text-pretty text-ink lg:mt-5" data-lead>
        {open
          ? LEAD_OPEN
          : LEAD_IDLE.map((s, i) => (
              <span key={s} className="block sm:inline">
                {i > 0 && ' '}
                {s}
              </span>
            ))}
      </p>
    </>
  )
}

/** The CTA block's own box: a 48 px button and up to two 16 px lines under it (84 px, §7.2). */
const CTA_BOX = 'min-h-[84px] w-full sm:w-[22rem] sm:flex-none'
const BUTTON =
  'flex h-12 w-full items-center justify-center gap-2 rounded-card px-5 text-15 font-medium'
const SUB = 'mt-1 line-clamp-2 h-8 text-13 leading-4 text-ink-muted'

/** The CTA block (§7.3): one primary link and its subline, chosen on the server by state. */
export function CtaBlock({ cta }: { cta: Cta }) {
  return (
    <div className={CTA_BOX} data-cta={cta.kind}>
      {/* A plain <a>: each target is its own document or an anchor on this one. */}
      <a href={cta.href} className={cls(BUTTON, 'bg-ink text-surface-raised')}>
        {cta.kind === 'open' && <LiveDot />}
        <span>{cta.label}</span>
        {cta.kind !== 'open' && <ArrowRight />}
      </a>
      <p className={SUB} data-cta-sub>
        {cta.sub}
      </p>
    </div>
  )
}

/**
 * The CTA's same-size fallback (§10): "Play along" and a static, true line. While its data may
 * still stream in, the button is disabled; `settled` (the data did not come in CTA_LATE_MS) makes
 * it a plain link to /practice, which tells the next practice time itself. Same box either way.
 */
export function CtaFallback({ settled = false }: { settled?: boolean }) {
  const look = cls(BUTTON, 'border border-rule bg-transparent')
  return (
    <div className={CTA_BOX} data-cta="fallback" data-cta-settled={settled ? '' : undefined}>
      {settled ? (
        <a href={CTA_FALLBACK.href} className={cls(look, 'text-ink')}>
          <span>{CTA_FALLBACK.label}</span>
          <ArrowRight />
        </a>
      ) : (
        // A disabled button while the data may still come: nothing to go to yet.
        <button type="button" disabled className={cls(look, 'text-ink-muted')}>
          {CTA_FALLBACK.label}
        </button>
      )}
      <p className={SUB} data-cta-sub>
        {CTA_FALLBACK.sub}
      </p>
    </div>
  )
}

const CHECK_BOX =
  'flex min-h-11 w-fit flex-none items-center gap-1.5 whitespace-nowrap text-14 sm:h-12 sm:min-h-0 sm:self-start'

const CHECK_LINK = cls(CHECK_BOX, 'text-ink underline underline-offset-4')

/** The secondary link (§7.2): to the story's own /verify, a plain <a> (R33). */
export function CheckLink({ market, whose }: { market: string | null; whose: string }) {
  if (!market) return <div className={CHECK_BOX} aria-hidden="true" data-check="none" />
  return (
    <a href={`/verify/${market}`} className={CHECK_LINK} data-check="link">
      {checkLine(whose)}
      <ArrowRight />
    </a>
  )
}

/** Its same-size fallback: shorter words than any night's, not yet a link (§10). */
export function CheckFallback() {
  return (
    <span className={cls(CHECK_BOX, 'text-ink-muted')} data-check="fallback">
      {CHECK_FALLBACK}
    </span>
  )
}

export function CostLine() {
  return (
    <p className="mt-1 text-12 leading-4 text-ink-muted sm:mt-2" data-cost>
      {COST_LINE}
    </p>
  )
}

// --- The hero face ---

/** The face's box at 375 / 768 / 1280 (§2.4: 200, 240, 320 px; fold ladder step 1 at 375). */
const FACE_BOX = 'relative size-[176px] flex-none sm:size-[240px] lg:size-[320px]'
/** The hero's grid: the face and the moment list side by side at 375, stacked from sm. */
const MOMENTS_GRID =
  'grid grid-cols-[176px_minmax(0,1fr)] items-start gap-x-3 gap-y-2 sm:grid-cols-1 sm:justify-items-center'
/** The moment list's box: five 35 px rows at 375 (ladder step 1), one 40 px row from sm. */
const CHIPS_BOX = 'h-[176px] w-full min-w-0 sm:h-10 sm:w-auto'
/** The readout's fixed three mono lines (12/16), then the disclosure's three (12/16). */
const READOUT_BOX = 'col-span-2 h-12 w-full font-mono text-12 leading-4 tabular-nums sm:col-span-1'
const DISCLOSURE_BOX = 'col-span-2 h-12 w-full text-12 leading-4 text-ink-muted sm:col-span-1'
const HERO_BOX = 'w-full sm:max-w-[26rem] sm:mx-auto lg:mx-0'

/**
 * The moment chips (R31): native radios in a fieldset, one per frame, styled as chips. Arrow keys
 * move within the group; each radio's description is its moment in words. Hidden with no `:has()`
 * (globals.css), so nothing pretends to work; the rest frame stays.
 */
function MomentChips({
  frames,
  rest,
  id,
  when,
}: {
  frames: NightFrame[]
  rest: NightFrame
  id: string
  /** "last night", "tonight", "last game night · wed, nov 25": whose game the legend names. */
  when: string
}) {
  return (
    <fieldset className={cls(CHIPS_BOX, 'm-0 border-0 p-0')} data-moment-chips>
      <legend className="sr-only">{`Moments of ${when === 'last night' ? "last night's" : 'the'} game`}</legend>
      <div className="flex h-full flex-col justify-between sm:flex-row sm:justify-center sm:gap-2">
        {frames.map((f) => (
          <label
            key={f}
            className="flex h-[35px] cursor-pointer items-center gap-2 rounded-full border border-rule px-3 text-13 text-ink has-checked:border-ink has-checked:bg-ink has-checked:text-surface-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink sm:h-10 sm:px-4"
            data-chip={f}
          >
            <input
              type="radio"
              name={`${id}-moment`}
              value={f}
              defaultChecked={f === rest}
              aria-describedby={`${id}-said-${f}`}
              className="sr-only"
            />
            {MOMENT_LABEL[f]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export interface HeroFaceProps {
  g: NightGame
  night: Pick<LastNight, 'date' | 'upsets'>
  now: number
}

/**
 * The hero (§7.2): last night's story game as a kept face at its rest frame (the Low, R25), the
 * other frames pre-rendered for the chips, the readout (line 1, then line 2 and 3 by moment) and
 * the disclosure in the sentence right after the price.
 */
export function HeroFace({ g, night, now }: HeroFaceProps) {
  const head = lastNightHeadParts(night, now).head
  const lastNight = head.startsWith('Last night')
  const frames = heroFrames(g)
  const rest = restFrame(g)
  const faces = frames
    .map((f) => ({ f, input: heroFace(g, f, now, lastNight) }))
    .filter((x): x is { f: NightFrame; input: NonNullable<typeof x.input> } => x.input !== null)
  if (!rest || faces.length === 0) return null
  const id = 'hero'
  const when = lastNight ? 'last night' : head.toLowerCase()
  return (
    <div className={cls(HERO_BOX, MOMENTS_GRID)} data-moments data-hero-game={g.id}>
      <div role="img" aria-label={faceLabel(g, when)} className={FACE_BOX} data-hero-face>
        {faces.map(({ f, input }) => (
          <div
            key={f}
            aria-hidden="true"
            className="xfade absolute inset-0"
            data-moment-frame={f}
            data-rest={f === rest ? '' : undefined}
          >
            <KeptFace input={input} surface="hero" size={200} words={false} />
          </div>
        ))}
      </div>
      {faces.length >= 2 ? (
        <MomentChips frames={faces.map((x) => x.f)} rest={rest} id={id} when={when} />
      ) : (
        <div className={CHIPS_BOX} />
      )}
      <div className={READOUT_BOX} data-readout>
        <p className="truncate text-ink">
          {`${feedText(g.away, TEAM_MAX)} @ ${feedText(g.home, TEAM_MAX)} · ${feedText(g.winner, TEAM_MAX)}'s chance to win · `}
          <ModelMark /> our model
        </p>
        <div className="grid h-8 text-ink" aria-hidden="true">
          {faces.map(({ f }) => (
            <p
              key={f}
              className="xfade col-start-1 row-start-1 line-clamp-2"
              data-moment-line={f}
              data-rest={f === rest ? '' : undefined}
            >
              {momentLine(g, f)}
              {momentNote(g, f) && <span className="block">{momentNote(g, f)}</span>}
            </p>
          ))}
        </div>
        {faces.map(({ f }) => (
          <span key={f} id={`${id}-said-${f}`} hidden>
            {momentSpoken(g, f)}
          </span>
        ))}
      </div>
      <p className={DISCLOSURE_BOX} data-disclosure>
        {disclosure(g)}
      </p>
    </div>
  )
}

/** A frame with no needle (§10 loading): the face's box while the night loads. */
const LOADING_FACE = {
  state: 'pre' as const,
  loading: true,
  price: null,
  model: null,
  timeLeft: 0,
  words: { side: '', now: 0 },
}

/** The hero's same-size fallback (§10, §11.5): a frame only, `aria-hidden`. */
export function HeroFallback() {
  return (
    <div className={cls(HERO_BOX, MOMENTS_GRID)} aria-hidden="true" data-hero-fallback>
      <div className={FACE_BOX}>
        <KeptFace input={LOADING_FACE} surface="hero" size={200} words={false} />
      </div>
      <div className={CHIPS_BOX} />
      <div className={READOUT_BOX} />
      <div className={DISCLOSURE_BOX} />
    </div>
  )
}

/** The hero box's height at each width: what HeroFace and HeroFallback take, for the others. */
const HERO_MIN = 'min-h-[288px] sm:min-h-[400px] lg:min-h-[480px]'

/**
 * /nights missed or was later than the hero's wait (§10 error): the night's strip, no face drawn,
 * in the face's room. The board then leaves the strip to the hero (firstScreen `hero`).
 */
export function HeroStrip({ night, now }: { night: LastNight; now: number }) {
  return (
    <div className={cls(HERO_BOX, HERO_MIN)} data-hero-strip>
      <LastNightStrip night={night} now={now} className="" />
    </div>
  )
}

/**
 * No final night in the last six days (§10 empty): a dashed card with one action. Only for an
 * observed absence (ToldNight `none`); a night that did not load keeps HeroFallback. `next` is
 * `nextNight`: its sentence is left out while the next game night is not known.
 */
export function HeroEmpty({ next, now }: { next: Upcoming | null | undefined; now: number }) {
  const line = heroEmptyLine(next, now)
  return (
    <div className={cls(HERO_BOX, HERO_MIN)} data-hero-empty>
      <section
        aria-labelledby="hero-empty"
        className="space-y-2 rounded-card border border-dashed border-rule p-5"
      >
        <h2 id="hero-empty" className="text-15 font-medium text-ink">
          {HERO_EMPTY_TITLE}
        </h2>
        {line && <p className="text-13 text-ink-muted">{line}</p>}
        <a
          href="#tonight"
          className="inline-flex min-h-11 items-center gap-1.5 text-14 text-ink underline underline-offset-4"
        >
          See the next game night
          <ArrowRight />
        </a>
      </section>
    </div>
  )
}

/** The idle first screen's frame: the head and CTAs on the left, the hero on the right from lg. */
export function FirstScreenFrame({
  state,
  cta,
  check,
  hero,
}: {
  state: ScreenState
  cta: ReactNode
  check: ReactNode
  hero: ReactNode
}) {
  const open = isOpenState(state)
  return (
    <section
      aria-labelledby="hero-title"
      className={cls(
        'mb-8',
        !open && 'lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-x-16',
      )}
      data-hero
      data-first-screen={open ? 'open' : 'idle'}
    >
      <div className="min-w-0 sm:max-w-[60ch] lg:pt-2">
        <HeroHead state={state} />
        {/* 12 px below sm, not 20: with the proof line's 24 px over the header (S10), the
            disclosure still ends above a two-line legal banner at 375×812 (y 755). */}
        <div className="mt-3 flex flex-col sm:mt-5 sm:flex-row sm:items-start sm:gap-6 lg:mt-7">
          {cta}
          {!open && check}
        </div>
        {!open && <CostLine />}
      </div>
      {!open && <div className="mt-4 sm:mt-6 lg:mt-0">{hero}</div>}
    </section>
  )
}
