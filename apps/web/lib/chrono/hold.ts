// The HoldButton's rule, v2 (first screen v2 §3.2, R20): wind for half a second, then release to
// call. Completion is on the up event, so moving off the button aborts (WCAG 2.5.2). A plain
// mouse click never calls, and neither does any click with `detail` 2 or more (an OS double-click,
// a double tap). Space is a true hold. Enter, assistive technology (`detail` 0: VoiceOver,
// TalkBack, switch and voice control) and a touch or pen tap press twice within 1.5 s; the first
// press arms. A held Enter (keydown with `repeat`) never calls, and the click a browser fires
// after a handled Space or Enter is not a press. The timer decides, never the animation: the
// component feeds `wound` from a 500 ms timer, and an up after 500 ms calls even when that timer
// was throttled. Pure: the component (components/chrono/hold-button.tsx) feeds it events with
// their `performance.now()` and acts on what it returns.
export const HOLD_MS = 500
export const DOUBLE_MS = 1_500
/** A touch or pen press shorter than this is a tap (the press-twice path), not an early release. */
export const TAP_MS = 250
/** The native click that follows a handled Space or Enter arrives within this many ms. */
export const KEY_CLICK_MS = 250
/** The click that ends a pointer gesture follows its up within a few ms. */
export const SWALLOW_MS = 1_000
/** How long an early-release hint, "Not called" or "Hold, then release" stays (§3.2, §3.4). */
export const HINT_MS = 1_400

export type PointerKind = 'mouse' | 'touch' | 'pen'

export interface HoldState {
  /** performance.now() of the press going down (pointer or Space), while it is still down. */
  downAt: number | null
  /** What is held down: a pointer of a kind, or the Space key. */
  via: PointerKind | 'space' | null
  /** The timer reached 500 ms while the press was down. */
  wound: boolean
  /** When a first press armed the press-twice path, while the second may still come. */
  armedAt: number | null
  /** The last pointer up or leave: the click that follows it belongs to that gesture. */
  upAt: number | null
  /** That gesture was a touch or pen tap, so its click is a press. */
  tapped: boolean
  /** The last handled Space or Enter: the native click it fires is not a press. */
  keyAt: number | null
}

export const IDLE: HoldState = {
  downAt: null,
  via: null,
  wound: false,
  armedAt: null,
  upAt: null,
  tapped: false,
  keyAt: null,
}

export type HoldInput =
  | { kind: 'down'; at: number; pointer: PointerKind }
  /** The 500 ms timer fired. */
  | { kind: 'wound'; at: number }
  | { kind: 'up'; at: number }
  /** pointerleave or pointercancel: a pointer's press ends without a call. */
  | { kind: 'leave'; at: number }
  /** The button lost the focus: any press ends without a call (a Space hold included). */
  | { kind: 'blur'; at: number }
  /** A click: `pointer` is the click's pointerType when the browser gives one. */
  | { kind: 'click'; at: number; detail: number; pointer: PointerKind | null }
  | { kind: 'keydown'; at: number; key: 'space' | 'enter'; repeat: boolean }
  | { kind: 'keyup'; at: number; key: 'space' | 'enter' }
  /** The button turned off (a halt, a send in flight): everything stops, with no feedback. */
  | { kind: 'off'; at: number }

/**
 * What the button says and does after an input:
 * - `wound`: "Release to call ATL" and the 20 ms haptic (R24);
 * - `early`: released under 500 ms; the bezel slackens, one shake, "Hold until the ring closes";
 * - `not-called`: left or cancelled while wound; "Not called", no shake;
 * - `hint`: a mouse click; the face pulses once, "Hold, then release";
 * - `armed-press` / `armed-tap`: a first press; "Press again to call" / "Tap again to call".
 */
export type HoldFeedback = 'wound' | 'early' | 'not-called' | 'hint' | 'armed-press' | 'armed-tap'

export interface HoldResult {
  state: HoldState
  call: boolean
  feedback: HoldFeedback | null
}

const result = (state: HoldState, feedback: HoldFeedback | null = null): HoldResult => ({
  state,
  call: false,
  feedback,
})

const released = (s: HoldState): HoldState => ({ ...s, downAt: null, via: null, wound: false })

/** A press on the press-twice path: the second within 1.5 s calls, else this one arms. */
function press(s: HoldState, at: number, by: 'armed-press' | 'armed-tap'): HoldResult {
  if (s.armedAt !== null && at - s.armedAt <= DOUBLE_MS) {
    return { state: { ...s, armedAt: null, tapped: false }, call: true, feedback: null }
  }
  return result({ ...s, armedAt: at, tapped: false }, by)
}

export function hold(s: HoldState, i: HoldInput): HoldResult {
  switch (i.kind) {
    case 'down':
      // A press that starts while another is held (a second finger) changes nothing.
      if (s.downAt !== null) return result(s)
      return result({ ...s, downAt: i.at, via: i.pointer, wound: false, upAt: null, tapped: false })
    case 'wound':
      if (s.downAt === null || s.wound) return result(s)
      return result({ ...s, wound: true }, 'wound')
    case 'up': {
      if (s.downAt === null || s.via === 'space') return result(s)
      const held = i.at - s.downAt
      const after = { ...released(s), upAt: i.at }
      // The timer may be throttled: a release after 500 ms calls by itself.
      if (s.wound || held >= HOLD_MS) {
        return { state: { ...after, armedAt: null }, call: true, feedback: null }
      }
      if (held < TAP_MS) {
        // A quick touch or pen press is a tap: its click arms (or calls, if armed).
        if (s.via !== 'mouse') return result({ ...after, tapped: true })
        // A quick mouse press is a plain click: it never calls.
        return result(after, 'hint')
      }
      return result(after, 'early')
    }
    case 'leave':
      if (s.downAt === null || s.via === 'space') return result(s)
      return result({ ...released(s), upAt: i.at }, s.wound ? 'not-called' : null)
    case 'blur':
      if (s.downAt === null) return result(s)
      return result({ ...released(s), upAt: i.at }, s.wound ? 'not-called' : null)
    case 'click': {
      // An OS double-click or a double tap never calls, and disarms.
      if (i.detail >= 2) return result({ ...s, armedAt: null, tapped: false, upAt: null })
      if (i.detail === 0) {
        // The click a browser fires for a handled Space or Enter.
        if (s.keyAt !== null && i.at - s.keyAt <= KEY_CLICK_MS) return result({ ...s, keyAt: null })
        // Assistive technology: press twice.
        return press(s, i.at, 'armed-press')
      }
      // The click that ends a pointer gesture on this button: a tap's is a press, any other's
      // was answered at the up (a call, an early release, a plain mouse click).
      if (s.upAt !== null && i.at - s.upAt <= SWALLOW_MS) {
        const next = { ...s, upAt: null }
        return s.tapped ? press(next, i.at, 'armed-tap') : result(next)
      }
      // A click this button saw no press for: a mouse never calls; any other (a screen reader's
      // synthesized tap may come as `detail` 1, Gate B) presses twice.
      if (i.pointer === 'mouse') return result(s, 'hint')
      return press(s, i.at, 'armed-tap')
    }
    case 'keydown':
      // A held key repeats keydown: never a press, never a new hold.
      if (i.repeat) return result(s)
      if (i.key === 'enter') return press({ ...s, keyAt: i.at }, i.at, 'armed-press')
      if (s.downAt !== null) return result(s)
      return result({ ...s, downAt: i.at, via: 'space', wound: false, keyAt: i.at })
    case 'keyup': {
      if (i.key !== 'space' || s.via !== 'space' || s.downAt === null) return result(s)
      const held = i.at - s.downAt
      const after = { ...released(s), keyAt: i.at }
      if (s.wound || held >= HOLD_MS) {
        return { state: { ...after, armedAt: null }, call: true, feedback: null }
      }
      return result(after, 'early')
    }
    case 'off':
      return result(IDLE)
  }
}

/** The words of each state of the press, for the side and direction on screen ("call ATL"). */
export const holdWords = (act: string) => ({
  wound: `Release to ${act}`,
  armedPress: `Press again to ${act}`,
  armedTap: `Tap again to ${act}`,
  early: 'Hold until the ring closes, then release',
  notCalled: 'Not called',
  hint: 'Hold, then release',
})
