// The kept face (first-screen v2 §2): one pure function, `faceModel`, decides every layer of a
// market's face, and the server `KeptFace` (components/chrono/kept-face.tsx) only draws it. Each
// layer carries one meaning, and a change of state is a change of shape and words, never of
// colour alone (§2.2): every drawn part names its meaning, its band, its primitive and its form,
// and a test holds that no two meanings share all three. Geometry is the Dial's 200-unit box
// (lib/chrono/geometry.ts); the ring's share and dash come from components/chrono/dial-look.ts,
// the client Dial's own, so the two faces agree on every DialState (the parity test).
import type { GameStatus } from '@horagon/sdk'
import {
  priceDigits,
  ringDash,
  ringShare,
  STALE_ARC,
  STALE_CASE,
} from '../../components/chrono/dial-look'
import { countdown, gameClock, percent } from '../format'
import { phaseLine, recordedHeading, recordingLine, unsureTitle } from './call-words'
import { NO_MARKET, OPEN_UNTIL_FINAL, spanAfterTip } from './copy'
import { arcPath, MIN_ANGLE, type Point, polar, priceToAngle } from './geometry'
import { PRACTICE_SPEED } from './practice'
import { type DialState, isTrading } from './state'
import { isStoppedFace } from './stop'
import { etClock, inMinutes } from './time'

/** The face's centre in its 200-unit box. */
export const FACE_C = 100

/**
 * Where a face is drawn, and the sizes it is drawn at (§2.4). The hero is 200 px at 375, 240 at
 * 768 and 320 at 1280; the sheet's dial is 240 and its inline one 224.
 */
export type FaceSurface =
  | 'hero'
  | 'game'
  | 'sheet'
  | 'inline'
  | 'story'
  | 'row'
  | 'button'
  | 'receipt'

export const FACE_SIZES: Readonly<Record<FaceSurface, readonly number[]>> = {
  hero: [200, 240, 320],
  game: [288],
  sheet: [240],
  inline: [224],
  story: [96],
  row: [48],
  button: [40],
  receipt: [64],
}

/** The marks of the density budget (§2.4), one per row of its table. */
export type FaceMark =
  | 'case'
  | 'ring'
  | 'ticks'
  | 'needle'
  | 'model'
  | 'closeIndex'
  | 'stopPin'
  | 'wedge'
  | 'ghost'
  | 'pending'
  | 'entry'
  | 'engraving'
  | 'number'

/**
 * How a mark is drawn on a surface: `yes`, `no`, or the table's reduced forms: the case as a
 * single rim only (`single`), the ring as the wind only (`wind`), the scale's two ends only
 * (`ends`), the needle as a hollow before and a solid after (`before-after`).
 */
export type Density = 'yes' | 'no' | 'single' | 'wind' | 'ends' | 'before-after'

const Y = 'yes'
const N = 'no'

/** §2.4, column by column. ◆ on the hero is "holder only": it is drawn when there is an entry. */
export const FACE_DENSITY: Readonly<Record<FaceSurface, Readonly<Record<FaceMark, Density>>>> = {
  hero: {
    case: Y,
    ring: Y,
    ticks: Y,
    needle: Y,
    model: Y,
    closeIndex: Y,
    stopPin: Y,
    wedge: Y,
    ghost: N,
    pending: N,
    entry: Y,
    engraving: Y,
    number: Y,
  },
  game: {
    case: Y,
    ring: Y,
    ticks: Y,
    needle: Y,
    model: Y,
    closeIndex: Y,
    stopPin: Y,
    wedge: Y,
    ghost: N,
    pending: N,
    entry: Y,
    engraving: Y,
    number: Y,
  },
  sheet: {
    case: Y,
    ring: Y,
    ticks: Y,
    needle: Y,
    model: Y,
    closeIndex: Y,
    stopPin: Y,
    wedge: Y,
    ghost: Y,
    pending: Y,
    entry: Y,
    engraving: N,
    number: Y,
  },
  inline: {
    case: Y,
    ring: Y,
    ticks: Y,
    needle: Y,
    model: Y,
    closeIndex: Y,
    stopPin: Y,
    wedge: Y,
    ghost: Y,
    pending: Y,
    entry: Y,
    engraving: N,
    number: Y,
  },
  story: {
    case: Y,
    ring: Y,
    ticks: 'ends',
    needle: Y,
    model: Y,
    closeIndex: Y,
    stopPin: N,
    wedge: N,
    ghost: N,
    pending: N,
    entry: N,
    engraving: N,
    number: Y,
  },
  row: {
    case: 'single',
    ring: Y,
    ticks: N,
    needle: Y,
    model: Y,
    closeIndex: N,
    stopPin: N,
    wedge: N,
    ghost: N,
    pending: N,
    entry: N,
    engraving: N,
    number: N,
  },
  button: {
    case: N,
    ring: 'wind',
    ticks: N,
    needle: Y,
    model: N,
    closeIndex: N,
    stopPin: N,
    wedge: N,
    ghost: Y,
    pending: N,
    entry: N,
    engraving: N,
    number: N,
  },
  receipt: {
    case: N,
    ring: N,
    ticks: 'ends',
    needle: 'before-after',
    model: N,
    closeIndex: N,
    stopPin: N,
    wedge: N,
    ghost: N,
    pending: N,
    entry: Y,
    engraving: N,
    number: N,
  },
}

/** The smallest mark a face draws, and its thinnest stroke, in rendered px (§2.4). */
export const MIN_MARK_PX = 4
export const MIN_STROKE_PX = 1
/**
 * The shortest dash or gap a face draws, in rendered px. Below it a dash pattern reads as a solid
 * line, and the halted ring (`3 3`) and the challenge ring (`1.5 3`) would be told apart by tone
 * alone (§2.2). A pattern is scaled up, its ratio kept, until its shortest segment reaches it.
 */
export const MIN_DASH_PX = 2
/** The ring band's outer edge (§2.2, r86-r92): the case keeps clear of it. */
export const RING_BAND_OUTER = 92

/**
 * The least ratio of two rendered ring widths that reads as two weights: below it the heavier
 * and the lighter ring would look alike, told apart by colour alone (§2.2).
 */
export const WEIGHT_STEP = 1.25

/** The challenged case's rim in rendered px (§2.3 row 14, "2 px error rim"), at every size. */
export const CHALLENGED_RIM_PX = 2

/** The gap between the price and our model past which the stood-still wedge is drawn (§2.1). */
export const WEDGE_MIN_GAP = 0.04

/** The words when the polls fail (spec 4.4): the face keeps its last frame. */
export const STALE_LINE = 'Prices are not updating · retrying'
/** No market two minutes after it should have opened (§2.3 row 2). */
export const OPENING_LATE = 'Opening late'
/** How late a market may open before the face says so: 2 min after tip-off − 60 min. */
export const OPENING_LATE_SECS = 120
/** Row 16's words. */
export const PRACTICE_FACE_LINE = `Practice · a real NBA game from earlier this season, replayed ${PRACTICE_SPEED}× faster`
/** Row 6's words while no fan has traded. */
export const BOT_SETS_PRICE =
  'Until fans trade, our disclosed bot sets this price from our win model. Your call moves it.'
/**
 * Row 6's words while no fan has traded and Horagon's fleet agents traded too
 * (docs/fleet-and-proof.md): the bot no longer sets the price alone, and some fleet agents trade
 * away from the model by design.
 */
export const AGENTS_SET_PRICE =
  'Until fans trade, our disclosed agents set this price: our bot from our win model, our fleet by its own rules. Your call moves it.'
/** The engravings cut into the case (§2.1). */
export const ENGRAVING = { 'last-night': 'Last night', practice: `${PRACTICE_SPEED}×` } as const

/** The call's phases while the face shows the pending band (§3.3). */
export type CallPhase = 'preparing' | 'signing' | 'sending' | 'recording'
const PHASE_LINE: Record<Exclude<CallPhase, 'recording'>, string> = {
  preparing: phaseLine('building', 'call'),
  signing: phaseLine('signing', 'call'),
  sending: phaseLine('submitting', 'call'),
}
export const UNSURE_LINE = `${unsureTitle('call')}…`
export const RECORDED_LINE = recordedHeading('call')

/** The data behind the face's words: real values only, each optional where the data may lack it. */
export interface FaceWords {
  /** The side the needle names ("ATL"): the home side on a market face, the winner on the hero. */
  side: string
  /** Unix seconds, chain-adjusted where the caller has a chain time. */
  now: number
  gameStatus?: GameStatus
  /** Tip-off, unix seconds. */
  tipoff?: number
  /** When the market opens (tip-off − PRE_OPEN_SECS). */
  opensAt?: number
  /** The market's end_ts, its time limit. */
  endTs?: number | null
  /** Seconds of trading left, for the closing countdown. */
  secsLeft?: number | null
  /** When trading stopped, and from what (`NightGame.closedAt`). */
  closedAt?: { ts: number; from: 'halt' | 'final-read' } | null
  firstFinalReadTs?: number | null
  challengeEndsAt?: number | null
  /** Where the reference agent reached its cap (`agent.cappedAt`, `capKind`). */
  cap?: { period: number; clockSecs: number | null; kind: 'swaps' | 'budget' } | null
  result?: { winner: string; winnerScore: number; loserScore: number; recycled: boolean } | null
  /** The newest scoring run, by `findRuns`, with the named side's price before and after. */
  run?: { team: string; scored: number; allowed: number; from: number; to: number } | null
  phase?: CallPhase | null
  /** Seconds since the call was sent, for "Recording your call · 3 s". */
  phaseSecs?: number
  /** Who traded this market (`activity`): calls by our bot, fans and other bots. */
  /** `fleet`: Horagon's fleet agents' swaps, a part of `others` (absent or 0 when none). */
  moved?: { agent: number; fans: number; others: number; fleet?: number } | null
  voidStatus?: 'postponed' | 'canceled'
}

/**
 * Everything a face draws, from real data: the caller reads it from the API (adapters below, and
 * the board's and the game screen's own reads). Prices are the named side's, 0..1.
 */
export interface FaceInput {
  state: DialState
  /** First load: the frame only. */
  loading?: boolean
  /** The polls are failing: an error arc over the top, the case cut clear of it. */
  stale?: boolean
  /** League PRACTICE: the double ink rim and the speed engraved. */
  practice?: boolean
  /**
   * The market: `open` (it exists), `scheduled` (it opens later), `late` (it should have opened
   * OPENING_LATE_SECS ago) or `never` (the game started with none). Default `open`.
   */
  market?: 'open' | 'scheduled' | 'late' | 'never'
  /** Where the needle points, or null for none (needlePrice: pinned at 1 or 0 once final). */
  price: number | null
  model: number | null
  /** The ring's share: the time left of [open, end_ts] while trading, frozen at the close. */
  timeLeft: number
  /** A proposed result: the share of the challenge window left (dotted, counting down). */
  challengeLeft?: number | null
  /** Where the price stood when trading stopped: the CloseIndex. */
  stopPrice?: number | null
  /** The agent's cap with no price change since: the stop-pin, and the wedge past 4 points. */
  stoodStill?: boolean
  /** The holder's average entry: the ◆. */
  entry?: number | null
  /** The quote for the call being set: the ghost needle; `pending` while a new one loads. */
  quote?: { after: number; pending?: boolean; shake?: boolean } | null
  /** The call's state: asked (pending band), unsure (dotted band), recorded (receipt ticks). */
  call?: { kind: 'asked' | 'unsure' | 'recorded'; before: number; after: number } | null
  /** The receipt face: the price before (hollow needle) and after (solid needle). */
  receipt?: { before: number; after: number } | null
  /** The call button's wind, 0..1. */
  wind?: number | null
  engraving?: 'last-night' | null
  /** No Live blue: last night's face, and Practice on `/`. */
  quiet?: boolean
  /** Clutch time: the ticks recede. */
  clutch?: boolean
  words: FaceWords
}

/** The rows of §2.3 the face can be in, plus the aux states. */
export type FaceRow =
  | 'loading'
  | 'void'
  | 'scheduled'
  | 'opening-late'
  | 'no-market'
  | 'market-open'
  | 'live'
  | 'run'
  | 'stood-still'
  | 'asked'
  | 'unsure'
  | 'receipt'
  | 'halted'
  | 'closed'
  | 'proposed'
  | 'challenged'
  | 'final'

/** The bands of §2.2, by radius in the 200-unit box. */
export type FaceBand = 'case' | 'ring' | 'scale' | 'inner' | 'marks' | 'hub'

/** One meaning, one geometry (§2.2): what a drawn part means, and the form that says it. */
export interface Shape {
  meaning: string
  band: FaceBand
  primitive: 'rim' | 'stroke' | 'sector' | 'arc' | 'path' | 'bar' | 'circle' | 'needle' | 'text'
  /** The dash pattern, the fill, or the weight that tells this meaning apart. */
  form: string
}

export interface FaceRing extends Shape {
  d: string
  share: number
  dash: string | undefined
  width: number
  tone: 'live' | 'ink' | 'muted' | 'error'
  blink: boolean
}

export interface FaceNeedle extends Shape {
  angle: number
  dash: string | undefined
  width: number
  tone: 'live' | 'ink' | 'muted'
  /** Drawn from the hub to this radius. */
  length: number
  /** A hollow outline (the receipt's "before"), else a stroke. */
  hollow: boolean
  d?: string
}

export interface FaceModel {
  row: FaceRow
  surface: FaceSurface
  size: number
  /** Rendered px per unit of the 200-unit box. */
  px: number
  case:
    | (Shape & { radii: number[]; width: number; tone: 'ink' | 'error'; cut: string | null })
    | null
  stale: (Shape & { d: string; width: number }) | null
  track: (Shape & { width: number; dash: string | undefined }) | null
  ring: FaceRing | null
  ticks:
    | (Shape & { lines: { a: Point; b: Point; width: number }[]; blink: boolean; recede: boolean })
    | null
  numerals: { at: Point; text: string; size: number }[]
  needles: FaceNeedle[]
  model: (Shape & { d: string; angle: number; extent: number }) | null
  modelArc: (Shape & { d: string; width: number; dash: string }) | null
  closeIndex: (Shape & { angle: number; from: number; to: number; width: number }) | null
  stopPin: (Shape & { at: Point; r: number; width: number }) | null
  wedge: (Shape & { d: string; width: number }) | null
  ghost: (FaceNeedle & { pending: boolean; shake: boolean }) | null
  pending: (Shape & { d: string; width: number; dash: string | undefined }) | null
  /** Each tick a radial bar `extent` units long and `across` units wide. */
  receiptTicks: (Shape & { d: string; width: number; extent: number; across: number })[]
  entry: (Shape & { d: string; angle: number; extent: number; tone: 'live' | 'ink' }) | null
  engraving: (Shape & { text: string; at: Point; size: number }) | null
  hub: { r: number; pin: number }
  number: { text: string; percent: boolean; tone: 'ink' | 'muted' } | null
  /** The face's words, the state line first (stateLine v2, §2.3). */
  lines: string[]
  /**
   * The big number in words ("ATL's chance 6%") when no line already states the price: the
   * number itself is drawn `aria-hidden`, so this is how it reaches assistive tech.
   */
  spoken: string | null
  /** What a screen reader hears: the lines, then the spoken number. */
  label: string
}

const C = FACE_C
const round3 = (n: number) => Math.round(n * 1000) / 1000
/** Rounded up to 0.001, so a size kept at a floor never rounds below it. */
const up3 = (n: number) => Math.ceil(n * 1000 - 1e-6) / 1000
const finite = (x: number | null | undefined): x is number => x != null && Number.isFinite(x)

/** `rotate(a 100 100)`, to the hundredth, as the client Needle writes it. */
export const rotateAt = (angle: number): string =>
  `rotate(${Math.round(angle * 100) / 100} ${C} ${C})`

/** An annular sector from `r1` to `r2` between two angles, clockwise from the smaller one. */
export function sectorPath(r1: number, r2: number, a: number, b: number): string {
  const [from, to] = a <= b ? [a, b] : [b, a]
  const large = to - from > 180 ? 1 : 0
  const o1 = polar(C, C, r2, from)
  const o2 = polar(C, C, r2, to)
  const i2 = polar(C, C, r1, to)
  const i1 = polar(C, C, r1, from)
  return `M ${o1.x} ${o1.y} A ${r2} ${r2} 0 ${large} 1 ${o2.x} ${o2.y} L ${i2.x} ${i2.y} A ${r1} ${r1} 0 ${large} 0 ${i1.x} ${i1.y} Z`
}

const pathOf = (...pts: Point[]) =>
  `${pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join('')}Z`

/** Which row of §2.3 the input is in: the first match wins. */
export function faceRow(i: FaceInput): FaceRow {
  if (i.loading) return 'loading'
  switch (i.state) {
    case 'void':
      return 'void'
    case 'resolved':
      return 'final'
    case 'challenged':
      return 'challenged'
    case 'proposed':
      return 'proposed'
    case 'closed':
      return 'closed'
    case 'halted':
      return 'halted'
    default:
      break
  }
  const market = i.market ?? 'open'
  if (i.state === 'pre' && market !== 'open') {
    return market === 'late' ? 'opening-late' : market === 'never' ? 'no-market' : 'scheduled'
  }
  if (i.call?.kind === 'recorded') return 'receipt'
  if (i.call?.kind === 'unsure') return 'unsure'
  if (i.call?.kind === 'asked') return 'asked'
  if (i.stoodStill) return 'stood-still'
  if (i.words.run) return 'run'
  return i.state === 'pre' ? 'market-open' : 'live'
}

/** "Q4 2:37" for a period and its clock. */
const periodClock = (period: number, clockSecs: number | null) =>
  gameClock({ status: 'live', period, clockSecs, scheduledTipoff: '' })

/** The state line of a row (stateLine v2, §2.3), from real values only. */
function stateWords(row: FaceRow, i: FaceInput): string | null {
  const w = i.words
  switch (row) {
    case 'loading':
      return null
    case 'void':
      return w.voidStatus === 'canceled' ? 'Game canceled' : 'Game postponed'
    case 'scheduled': {
      if (!finite(w.opensAt)) return 'Trading opens 60 min before tip-off'
      // Past its time and inside the OPENING_LATE_SECS grace: no countdown clamped to "in 1 min".
      if (w.opensAt <= w.now) return `Trading opens ${etClock(w.opensAt)} · any moment now`
      return `Trading opens ${etClock(w.opensAt)} · ${inMinutes(w.opensAt - w.now)}`
    }
    case 'opening-late':
      return OPENING_LATE
    case 'no-market':
      return NO_MARKET
    case 'market-open':
      return finite(w.tipoff) && w.tipoff > w.now
        ? `Market open · tip-off ${inMinutes(w.tipoff - w.now)}`
        : 'Market open · tip-off soon'
    case 'run': {
      const r = w.run
      if (r) {
        return `${r.team} ${r.scored}–${r.allowed} run · ${w.side} from ${percent(r.from)} to ${percent(r.to)}`
      }
      return liveWords(i)
    }
    case 'live':
      return liveWords(i)
    case 'stood-still':
      return stoodWords(w) ?? liveWords(i)
    case 'asked':
      if (w.phase === 'recording') return recordingLine('call', w.phaseSecs ?? 0)
      return PHASE_LINE[w.phase ?? 'preparing']
    case 'unsure':
      return UNSURE_LINE
    case 'receipt':
      return RECORDED_LINE
    case 'halted':
      return 'Trading halted'
    case 'closed':
      return closedWords(w)
    case 'proposed': {
      // "a guardian", not the map's "anyone": the program's `challenge` takes a guardian's
      // signature only (programs/horagon `is_guardian`), as copy.ts already says.
      // Ruling (controller, S7 round 2): this wording is accepted as is; never "anyone".
      if (!finite(w.challengeEndsAt)) return 'Result proposed · the challenge window is open'
      if (w.challengeEndsAt <= w.now) return 'Challenge window closed · finalizing'
      return `Result proposed · a guardian can challenge for ${countdown(w.challengeEndsAt, w.now)} more`
    }
    case 'challenged':
      return 'Result under review'
    case 'final': {
      const r = w.result
      if (!r) return 'Result final on chain'
      const seed = r.recycled ? ' · house seed returned' : ''
      return `Result final on chain · ${r.winner} won ${r.winnerScore}–${r.loserScore}${seed}`
    }
  }
}

/** Row 4: "ATL's chance to win 41% · our model 40% · open until our first read of the final". */
function liveWords(i: FaceInput): string {
  const w = i.words
  const parts = [`${w.side}'s chance to win ${percent(i.price)}`]
  if (finite(i.model)) parts.push(`our model ${percent(i.model)}`)
  parts.push(
    i.state === 'closing' && finite(w.secsLeft)
      ? `closes in ${countdown(w.secsLeft, 0)}`
      : OPEN_UNTIL_FINAL,
  )
  return parts.join(' · ')
}

/** Row 7: "Price stood still from Q4 2:37 · our bot had used its budget for this game". */
function stoodWords(w: FaceWords): string | null {
  if (!w.cap) return null
  const what = w.cap.kind === 'budget' ? 'budget' : 'trades'
  return `Price stood still from ${periodClock(w.cap.period, w.cap.clockSecs)} · our bot had used its ${what} for this game`
}

/**
 * Row 12: "Closed on chain 4 s after our first read of the final · 35 min before its time
 * limit". The seconds show only with the halt's block time; without it the close is the first
 * Final read, and the line says so (S8 degrade).
 */
function closedWords(w: FaceWords): string {
  const final = w.gameStatus === 'final' || w.closedAt != null
  if (!final) return 'Trading closed · result pending'
  const at = w.closedAt
  let head = 'Closed after our first read of the final'
  if (at?.from === 'halt' && finite(w.firstFinalReadTs)) {
    head = `Closed on chain ${Math.max(0, at.ts - w.firstFinalReadTs)} s after our first read of the final`
  } else if (at?.from === 'final-read') {
    head = 'Closed at our first read of the final'
  }
  if (at && finite(w.endTs) && w.endTs > at.ts) {
    return `${head} · ${spanAfterTip(w.endTs - at.ts)} before its time limit`
  }
  return head
}

/** Row 6: who moved the price, in words; the face itself draws no tails (§2.1). */
function movedWords(m: FaceWords['moved']): string | null {
  if (!m) return null
  // Horagon's fleet is a part of `others`: named as ours, never as somebody else's bots.
  const fleet = Math.min(Math.max(0, m.fleet ?? 0), m.others)
  const counts = [`${m.agent} by our bot`]
  if (fleet > 0) counts.push(`${fleet} by our fleet agents`)
  counts.push(`${m.fans} by fans`)
  if (m.others - fleet > 0) counts.push(`${m.others - fleet} by other bots`)
  const tally = `Calls so far: ${counts.join(' · ')}`
  if (m.fans > 0) return tally
  return `${fleet > 0 ? AGENTS_SET_PRICE : BOT_SETS_PRICE} ${tally}`
}

export interface FaceOptions {
  surface: FaceSurface
  /** The rendered size in px; the surface's first size when left out. */
  size?: number
}

/**
 * The face of `input` on `surface` at `size` px (§2.1-2.4): every layer, with the marks the
 * density budget leaves out dropped, and each mark kept at MIN_MARK_PX and each stroke at
 * MIN_STROKE_PX or more at the rendered size.
 */
export function faceModel(input: FaceInput, opts: FaceOptions): FaceModel {
  const surface = opts.surface
  const size = opts.size ?? (FACE_SIZES[surface][0] as number)
  const px = size / 200
  const density = FACE_DENSITY[surface]
  const has = (m: FaceMark) => density[m] !== 'no'
  /** A stroke of `w` units, kept at MIN_STROKE_PX rendered. */
  const stroke = (w: number) => up3(Math.max(w, MIN_STROKE_PX / px))
  /** How much a mark of `extent` units grows to stay MIN_MARK_PX rendered. */
  const grow = (extent: number) => Math.max(1, MIN_MARK_PX / (extent * px))
  /**
   * A dash pattern scaled with the stroke it dashes, then, where its shortest segment would
   * render under MIN_DASH_PX, scaled up as a whole (its ratio kept) until it reaches it.
   */
  const dashOf = (dash: string | undefined, base: number, w: number) => {
    if (!dash) return undefined
    const segs = dash.split(' ').map((d) => (Number(d) * w) / base)
    const k = Math.max(1, MIN_DASH_PX / px / Math.min(...segs))
    return segs.map((s) => up3(s * k)).join(' ')
  }

  const row = faceRow(input)
  const state = input.state
  const loading = row === 'loading'
  const quiet = input.quiet === true || input.engraving === 'last-night'
  const trading = isTrading(state)
  const price = state === 'void' || loading || !finite(input.price) ? null : input.price
  const model = state === 'void' || loading || !finite(input.model) ? null : input.model
  const noMarket = state === 'pre' && (input.market ?? 'open') !== 'open'
  const liveTone = (): 'live' | 'ink' => (quiet ? 'ink' : 'live')

  // Case (rim): NBA single, Practice double hairline, a result under review a 2 px error rim.
  // The Practice rim's inner hairline sits 3 px in, kept clear of the ring band (r92 and out)
  // and MIN_STROKE_PX clear of the outer rim. Where both cannot hold (the 96 px story readout:
  // 0.9 px between the rims) the case falls back to the single rim, as on the row, and the
  // Practice words stay. Ruling to log in §17.
  // The challenged rim is CHALLENGED_RIM_PX rendered at every size, and at least WEIGHT_STEP
  // over the NBA rim: where the 1 px floor holds the single rim (the story, the row), a 2-unit
  // rim would be drawn as that same hairline, a result under review told apart by colour alone.
  // Its centre moves in from r97 only as far as keeps it inside the 200-unit box, never into the
  // ring band.
  let face: FaceModel['case'] = null
  if (has('case')) {
    const challenged = state === 'challenged'
    const hair = stroke(0.75)
    const single = stroke(1.5)
    const innerRim = up3(Math.max(97 - Math.max(2.5, 3 / px), RING_BAND_OUTER + hair / 2))
    const fits = (97 - hair / 2 - (innerRim + hair / 2)) * px >= MIN_STROKE_PX - 1e-9
    const practice = input.practice === true && density.case !== 'single' && fits
    const heavy = up3(Math.max(stroke(2), CHALLENGED_RIM_PX / px, WEIGHT_STEP * single))
    const width = challenged ? heavy : practice ? hair : single
    const outer = challenged
      ? up3(Math.max(RING_BAND_OUTER + heavy / 2, Math.min(97, C - heavy / 2)))
      : 97
    face = {
      meaning: challenged ? 'case-challenged' : practice ? 'case-practice' : 'case-nba',
      band: 'case',
      primitive: 'rim',
      form: challenged ? 'heavy' : practice ? 'double' : 'single',
      radii: practice && !challenged ? [97, innerRim] : [outer],
      width,
      tone: challenged ? 'error' : 'ink',
      cut: input.stale && !challenged ? arcPath(C, C, 97, ...STALE_CASE) : null,
    }
  }
  const stale =
    input.stale && face
      ? {
          meaning: 'stale',
          band: 'case' as const,
          primitive: 'arc' as const,
          form: 'error-arc',
          d: arcPath(C, C, 97, ...STALE_ARC),
          width: stroke(2),
        }
      : null

  // Ring band (r86-r92): the track, then the time ring in its state's form.
  const ringW = (w: number) => stroke(w)
  const track: FaceModel['track'] =
    has('ring') && density.ring !== 'wind'
      ? {
          meaning: row === 'opening-late' ? 'track-late' : 'track',
          band: 'ring',
          primitive: 'stroke',
          form: row === 'opening-late' ? 'dash-2-4' : 'track',
          width: ringW(3),
          dash: row === 'opening-late' ? dashOf('2 4', 3, ringW(3)) : undefined,
        }
      : density.ring === 'wind'
        ? {
            meaning: 'track',
            band: 'ring',
            primitive: 'stroke',
            form: 'track',
            width: ringW(3),
            dash: undefined,
          }
        : null
  let ring: FaceRing | null = null
  if (density.ring === 'wind') {
    const share = Math.min(1, Math.max(0, input.wind ?? 0))
    if (share > 0) {
      ring = {
        meaning: 'wind',
        band: 'ring',
        primitive: 'stroke',
        form: 'wind',
        d: arcPath(C, C, 89, 0, 360 * share),
        share,
        dash: undefined,
        width: ringW(3),
        tone: 'ink',
        blink: false,
      }
    }
  } else if (has('ring') && !loading && !noMarket && state !== 'resolved') {
    const proposed = state === 'proposed'
    const share =
      proposed && finite(input.challengeLeft)
        ? Math.min(1, Math.max(0, input.challengeLeft))
        : ringShare(state, input.timeLeft)
    const dash = ringDash(state)
    const closing = state === 'closing'
    // The closing and frozen rings differ from the live one by weight alone. Where the 1 px floor
    // leaves less than WEIGHT_STEP between them (the 48 px row), the weight cannot be read: the
    // closing ring is drawn as the live one and the frozen ring is dropped; their words stay.
    // §2.4 gives the row a ring with its state's dash: a closed row is the one face that draws
    // none, since no 1 px form reads as frozen without colour. Ruling to log in §17.
    // Halted and challenge differ by dash, which MIN_DASH_PX keeps readable at every size.
    const weighs = (heavy: number, light: number) => ringW(heavy) / ringW(light) >= WEIGHT_STEP
    const kind =
      state === 'halted'
        ? 'halted'
        : proposed
          ? 'challenge'
          : closing && weighs(4.5, 3)
            ? 'closing'
            : trading
              ? 'live'
              : 'frozen'
    const width = ringW(kind === 'closing' ? 4.5 : kind === 'frozen' ? 1.5 : 3)
    const d = kind === 'frozen' && !weighs(3, 1.5) ? '' : arcPath(C, C, 89, 0, 360 * share)
    if (d) {
      ring = {
        meaning: `ring-${kind}`,
        band: 'ring',
        primitive: 'stroke',
        form: dash
          ? `dash-${dash.replace(' ', '-')}`
          : kind === 'closing'
            ? 'heavy'
            : kind === 'frozen'
              ? 'hairline'
              : 'solid',
        d,
        share,
        dash: dashOf(dash, 3, width),
        width,
        tone:
          kind === 'live' || kind === 'closing' ? liveTone() : kind === 'halted' ? 'ink' : 'muted',
        blink: kind === 'closing',
      }
    }
  }

  // Scale (r74-r84): ticks, all or the ends; the numerals 0 / 50 / 100 from the hero to the sheet.
  let ticks: FaceModel['ticks'] = null
  const numerals: FaceModel['numerals'] = []
  if (has('ticks')) {
    const ends = density.ticks === 'ends'
    const at = ends ? [0, 1] : Array.from({ length: 11 }, (_, k) => k / 10)
    ticks = {
      meaning: 'scale',
      band: 'scale',
      primitive: 'stroke',
      form: 'ticks',
      lines: at.map((t) => {
        const a = priceToAngle(t)
        const major = t === 0 || t === 0.5 || t === 1
        const inner = major ? 76 : 80
        return { a: polar(C, C, 84, a), b: polar(C, C, inner, a), width: stroke(major ? 1.5 : 1) }
      }),
      blink: state === 'closing',
      recede: input.clutch === true,
    }
    if (!ends && density.number === 'yes') {
      for (const [t, r, a] of [
        [0, 70, -142],
        [0.5, 69, 0],
        [1, 70, 142],
      ] as const) {
        numerals.push({ at: polar(C, C, r, a), text: String(t * 100), size: 9 })
      }
    }
  }

  // Needles: the price, solid while trading, ink-muted after the close, dashed toward a proposal;
  // the receipt's hollow before and solid after.
  const needles: FaceNeedle[] = []
  const needleTone = (): 'live' | 'ink' | 'muted' => (trading ? liveTone() : 'muted')
  if (density.needle === 'before-after') {
    const r = input.receipt
    if (r && finite(r.before) && finite(r.after)) {
      const w = stroke(1)
      for (const [kind, p] of [
        ['before', r.before],
        ['after', r.after],
      ] as const) {
        const a = priceToAngle(p)
        const half = Math.max(5, (MIN_MARK_PX / px) * 0.75)
        const tip = polar(C, C, 72, a)
        const l = polar(C, C, half, a - 90)
        const rr = polar(C, C, half, a + 90)
        needles.push({
          meaning: `receipt-${kind}`,
          band: 'hub',
          primitive: 'needle',
          form: kind === 'before' ? 'hollow' : 'filled',
          angle: a,
          dash: undefined,
          width: w,
          tone: kind === 'before' ? 'muted' : 'ink',
          length: 72,
          hollow: kind === 'before',
          d: pathOf(l, tip, rr),
        })
      }
    }
  } else if (has('needle') && price !== null) {
    const proposed = state === 'proposed'
    const width = stroke(2.5)
    needles.push({
      meaning: proposed ? 'needle-proposed' : 'needle',
      band: 'hub',
      primitive: 'needle',
      form: proposed ? 'dash-6-4' : 'solid',
      angle: priceToAngle(price),
      dash: proposed ? dashOf('6 4', 2.5, width) : undefined,
      width,
      tone: needleTone(),
      length: 72,
      hollow: false,
    })
  }

  // ▲ our model: a path at r86 -> r78.5, the Dial's own points, grown on a small face.
  let modelMark: FaceModel['model'] = null
  if (has('model') && model !== null) {
    const a = priceToAngle(model)
    const g = grow(7.5)
    const half = 3.8 * g
    const tip = 86 - 7.5 * g
    modelMark = {
      meaning: 'model',
      band: 'marks',
      primitive: 'path',
      form: 'triangle',
      angle: a,
      extent: 7.5 * g,
      d: pathOf(polar(C, C, 86, a - half), polar(C, C, 86, a + half), polar(C, C, tip, a)),
    }
  }

  // Before a market: our model's chance as one dashed arc in the inner band, 0 to the ▲.
  const modelArc: FaceModel['modelArc'] =
    has('model') && model !== null && noMarket && row === 'scheduled'
      ? {
          meaning: 'model-arc',
          band: 'inner',
          primitive: 'arc',
          form: 'dash-7-4',
          d: arcPath(C, C, 65, MIN_ANGLE, priceToAngle(model)),
          width: stroke(2),
          dash: dashOf('7 4', 2, stroke(2)) as string,
        }
      : null

  // CloseIndex: a brass bar r84 -> r93 where the price stood when trading stopped.
  const closeIndex: FaceModel['closeIndex'] =
    has('closeIndex') && !loading && finite(input.stopPrice) && isStoppedFace(state)
      ? {
          meaning: 'close-index',
          band: 'marks',
          primitive: 'bar',
          form: 'bar',
          angle: priceToAngle(input.stopPrice),
          from: 84,
          to: 93,
          width: stroke(1.8),
        }
      : null

  // Stood still: a hollow brass pin at the needle's tip, and past a 4-point gap a hollow outlined
  // sector in the scale band from the needle to the ▲.
  const still = input.stoodStill === true && price !== null && state !== 'void'
  const stopPin: FaceModel['stopPin'] =
    has('stopPin') && still
      ? {
          meaning: 'stop-pin',
          band: 'marks',
          primitive: 'circle',
          form: 'hollow',
          at: polar(C, C, 72, priceToAngle(price)),
          r: up3(Math.max(3, MIN_MARK_PX / px / 2)),
          width: stroke(1.25),
        }
      : null
  const wedge: FaceModel['wedge'] =
    has('wedge') && still && model !== null && Math.abs(price - model) > WEDGE_MIN_GAP
      ? {
          meaning: 'stood-still',
          band: 'scale',
          primitive: 'sector',
          form: 'outline',
          d: sectorPath(74, 84, priceToAngle(price), priceToAngle(model)),
          width: stroke(MIN_STROKE_PX / px),
        }
      : null

  // The ghost: the price after your call, dashed 4 3; a plain rule while a new quote loads.
  let ghost: FaceModel['ghost'] = null
  const q = input.quote
  if (has('ghost') && q && finite(q.after) && price !== null) {
    const width = stroke(1.5)
    ghost = {
      meaning: q.pending ? 'ghost-requote' : 'ghost',
      band: 'hub',
      primitive: 'needle',
      form: q.pending ? 'rule' : 'dash-4-3',
      angle: priceToAngle(q.after),
      dash: q.pending ? undefined : dashOf('4 3', 1.5, width),
      width,
      tone: q.pending ? 'muted' : liveTone(),
      length: 70,
      hollow: false,
      pending: q.pending === true,
      shake: q.shake === true,
    }
  }

  // The call: asked = a filled sector (25 % ink) in the inner band, needle to ghost; unsure = the
  // same sector as a dotted outline; recorded = the band clears and two receipt ticks stay.
  let pending: FaceModel['pending'] = null
  const receiptTicks: FaceModel['receiptTicks'] = []
  const call = input.call
  if (has('pending') && call && finite(call.before) && finite(call.after) && trading) {
    const [a, b] = [priceToAngle(call.before), priceToAngle(call.after)]
    if (call.kind === 'asked' || call.kind === 'unsure') {
      pending = {
        meaning: call.kind === 'asked' ? 'pending' : 'unsure',
        band: 'inner',
        primitive: 'sector',
        form: call.kind === 'asked' ? 'fill-25' : 'dot-outline',
        d: sectorPath(60, 70, a, a === b ? b + 0.5 : b),
        width: stroke(1),
        dash: call.kind === 'unsure' ? dashOf('1 2', 1, stroke(1)) : undefined,
      }
    } else {
      for (const [kind, angle] of [
        ['before', a],
        ['after', b],
      ] as const) {
        const half = Math.max(1.2, MIN_MARK_PX / px / 4)
        const p = (r: number, d: number) => polar(C, C, r, angle + (d / r) * (180 / Math.PI))
        // Marks (§2.2): radial bars 6 units long, where the pending band cleared.
        receiptTicks.push({
          meaning: `tick-${kind}`,
          band: 'marks',
          primitive: 'bar',
          form: kind === 'before' ? 'hollow' : 'filled',
          d: pathOf(p(70, -half), p(70, half), p(64, half), p(64, -half)),
          width: stroke(0.75),
          extent: 6,
          across: half * 2,
        })
      }
    }
  }

  // ◆ your entry: a path at r86, live, staying live on a stopped face; ink on a quiet face (last
  // night's, Practice on `/`), which carries no Live blue.
  let entry: FaceModel['entry'] = null
  if (has('entry') && finite(input.entry) && state !== 'void' && !loading) {
    const a = priceToAngle(input.entry)
    const half = 4 * grow(8)
    const at = (r: number, side: number) =>
      polar(C, C, r, a + ((side * half) / 86) * (180 / Math.PI))
    entry = {
      meaning: 'entry',
      band: 'marks',
      primitive: 'path',
      form: 'diamond',
      angle: a,
      extent: half * 2,
      d: pathOf(at(86 + half, 0), at(86, 1), at(86 - half, 0), at(86, -1)),
      tone: liveTone(),
    }
  }

  // Engraving: "Last night" on the hero, the speed on Practice, at 6 o'clock in the bottom gap.
  const text =
    input.engraving === 'last-night'
      ? ENGRAVING['last-night']
      : input.practice
        ? ENGRAVING.practice
        : null
  const engraving: FaceModel['engraving'] =
    has('engraving') && text
      ? {
          meaning: 'engraving',
          band: 'case',
          primitive: 'text',
          form: 'engraved',
          text,
          at: { x: C, y: 178 },
          size: 9,
        }
      : null

  // The big number: the named side's price, ink while it trades, muted once it stopped. A
  // needle pinned at 100 or 0, final or turned toward a proposed side, is no price: no number.
  const pinned =
    (state === 'resolved' || state === 'proposed') && price !== null && (price === 0 || price === 1)
  const number: FaceModel['number'] =
    density.number === 'yes' && !loading && state !== 'void' && !noMarket && !pinned
      ? {
          text: priceDigits(price),
          percent: price !== null,
          tone: trading || state === 'halted' ? 'ink' : 'muted',
        }
      : null

  const lines: string[] = []
  if (input.stale) lines.push(STALE_LINE)
  const head = stateWords(row, input)
  if (head) lines.push(head)
  // A stood-still frame after the close (the hero's) still says where the price stood still.
  if (row !== 'stood-still' && input.stoodStill && price !== null) {
    const stood = stoodWords(input.words)
    if (stood) lines.push(stood)
  }
  if (input.practice) lines.push(PRACTICE_FACE_LINE)
  const moved = trading && !noMarket ? movedWords(input.words.moved) : null
  if (moved) lines.push(moved)
  // The big number is drawn aria-hidden: say it unless the state line already does (row 4).
  const said = number?.percent && price !== null ? percent(price) : null
  const spoken =
    said && !lines.some((l) => l.startsWith(`${input.words.side}'s chance to win ${said}`))
      ? `${input.words.side}'s chance ${said}`
      : null

  return {
    row,
    surface,
    size,
    px,
    case: face,
    stale,
    track,
    ring,
    ticks,
    numerals,
    needles,
    model: modelMark,
    modelArc,
    closeIndex,
    stopPin,
    wedge,
    ghost,
    pending,
    receiptTicks,
    entry,
    engraving,
    hub: {
      r: up3(Math.max(5, MIN_MARK_PX / px / 2)),
      pin: round3(Math.max(1.6, MIN_STROKE_PX / px)),
    },
    number,
    lines,
    spoken,
    label: loading ? 'Loading' : [...lines, ...(spoken ? [spoken] : [])].join('. '),
  }
}

/** Every drawn part of a face, with its meaning and form: what the shape-grammar test reads. */
export function faceShapes(f: FaceModel): Shape[] {
  const out: (Shape | null)[] = [
    f.case,
    f.stale,
    f.track,
    f.ring,
    f.ticks,
    ...f.needles,
    f.model,
    f.modelArc,
    f.closeIndex,
    f.stopPin,
    f.wedge,
    f.ghost,
    f.pending,
    ...f.receiptTicks,
    f.entry,
    f.engraving,
  ]
  return out.filter((s): s is Shape => s !== null)
}
