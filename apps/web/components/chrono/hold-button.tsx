'use client'
// Wind and release (first screen v2 §3.2-3.6, R20): hold until the bezel's ring closes (500 ms),
// then release to call. The rule itself is lib/chrono/hold.ts; this component feeds it the
// button's events and shows what it decides. On the left sits a 40 px bezel: its ring winds
// clockwise as two half-disc masks rotate by `transform` (compositor only; app/globals.css
// `.wind`), and the crown puts its face inside it (the needle at the price now, the ghost at the
// price after the call: components/chrono/hold-face.tsx). Under reduced motion the ring fills by
// opacity over the same 500 ms and nothing rotates: the wind is progress that carries meaning
// (`keep-motion`, risk 13). An early release slackens the ring and shakes the button once, only
// under no-preference. One 20 ms haptic at wound (R24), never at the receipt. A send in flight
// sets `aria-disabled`, not `disabled`, so focus stays on the button. `hold-safe` stops iOS from
// selecting text or opening its callout.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { DISABLED } from '../../lib/chrono/controls'
import { useFeel } from '../../lib/chrono/feel'
import { buzz, WOUND_BUZZ_MS } from '../../lib/chrono/haptics'
import {
  DOUBLE_MS,
  HINT_MS,
  HOLD_MS,
  type HoldFeedback,
  type HoldInput,
  type HoldState,
  hold,
  holdWords,
  IDLE,
  type PointerKind,
} from '../../lib/chrono/hold'

/** A send in flight looks like a button that cannot act now, without leaving the focus order. */
const SENDING =
  'aria-disabled:border aria-disabled:border-dashed aria-disabled:border-rule aria-disabled:bg-transparent aria-disabled:text-ink-muted'

/** The bezel's ring as it is drawn: empty, winding, a quarter (armed), or closed. */
export type Wind = 'idle' | 'winding' | 'quarter' | 'full'

/** The words of one moment: a transient line replaces the label, or sits under it. */
type Said = { kind: 'label' | 'line'; text: string } | null

const pointerOf = (type: string): PointerKind | null =>
  type === 'mouse' || type === 'touch' || type === 'pen' ? type : null

/** Restarts a one-shot CSS animation keyed on a data attribute (the shake, the pulse). */
function replay(el: Element | null, attr: string) {
  if (!el) return
  el.removeAttribute(attr)
  void (el as HTMLElement).offsetWidth
  el.setAttribute(attr, '')
}

export function HoldButton(p: {
  label: string
  /** What the press does, for its own words: "call ATL" → "Release to call ATL". */
  act: string
  onConfirm: () => void
  disabled?: boolean
  /** A send is in flight: the button keeps the focus and takes no press (§3.2). */
  pending?: boolean
  /**
   * The crown's own words for its one polite region (§3.3): the phase of a send in flight, or
   * what came of it. The button's hold words take the region while a hold speaks.
   */
  status?: string
  /**
   * What the label crossfades on, when not the label itself: "Recording your call · 3 s" changes
   * every second, and only a new phase crossfades (§9 "Phase label").
   */
  labelKey?: string
  /** The recording phase: a 6 px seconds tick beside the count (§9 "Recording"). */
  tick?: boolean
  /** A hold or a first press began: the caller may start loading what the send needs. */
  onPressStart?: () => void
  /** The face inside the bezel; none draws the ring alone. */
  face?: ReactNode
  tone?: 'lume' | 'brass'
  className?: string
}) {
  const [feel] = useFeel()
  const state = useRef<HoldState>(IDLE)
  const [view, setView] = useState<HoldState>(IDLE)
  const [armed, setArmed] = useState<'press' | 'tap' | null>(null)
  const [said, setSaid] = useState<Said>(null)
  const [spoken, setSpoken] = useState('')
  const [sent, setSent] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const armTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const sayTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const sentTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const button = useRef<HTMLButtonElement>(null)
  const bezel = useRef<HTMLSpanElement>(null)
  const pending = p.pending === true
  const off = p.disabled === true || pending
  const words = holdWords(p.act)
  // The timers outlive a render: keep the latest of what they call.
  const onConfirmRef = useRef(p.onConfirm)
  onConfirmRef.current = p.onConfirm
  const feelRef = useRef(feel)
  feelRef.current = feel
  const offRef = useRef(off)
  offRef.current = off
  const pendingRef = useRef(pending)
  pendingRef.current = pending
  const wordsRef = useRef(words)
  wordsRef.current = words

  useEffect(
    () => () => {
      for (const t of [timer, armTimer, sayTimer, sentTimer]) clearTimeout(t.current)
    },
    [],
  )
  // Turned off mid-hold (a halt, a send in flight): everything stops, with no early-release
  // feedback (§3.2).
  useEffect(() => {
    if (!off) return
    clearTimeout(timer.current)
    clearTimeout(armTimer.current)
    state.current = hold(state.current, { kind: 'off', at: performance.now() }).state
    setView(state.current)
    setArmed(null)
  }, [off])
  // The ring stays closed while the call is out; it opens once the send is over.
  useEffect(() => {
    if (!pending) setSent(false)
  }, [pending])

  function say(next: Said, live: string) {
    clearTimeout(sayTimer.current)
    setSaid(next)
    setSpoken(live)
    sayTimer.current = setTimeout(() => {
      setSaid(null)
      setSpoken('')
    }, HINT_MS)
  }

  function feedback(f: HoldFeedback) {
    const w = wordsRef.current
    switch (f) {
      case 'wound':
        buzz(feelRef.current, WOUND_BUZZ_MS)
        return
      case 'early':
        say({ kind: 'line', text: w.early }, w.early)
        replay(button.current, 'data-shake')
        return
      case 'not-called':
        say({ kind: 'label', text: w.notCalled }, w.notCalled)
        return
      case 'hint':
        say({ kind: 'label', text: w.hint }, w.hint)
        replay(bezel.current, 'data-pulse')
        return
      case 'armed-press':
      case 'armed-tap': {
        const by = f === 'armed-tap' ? 'tap' : 'press'
        clearTimeout(sayTimer.current)
        setSaid(null)
        setArmed(by)
        setSpoken(by === 'tap' ? w.armedTap : w.armedPress)
        clearTimeout(armTimer.current)
        armTimer.current = setTimeout(() => {
          setArmed(null)
          setSpoken('')
        }, DOUBLE_MS)
      }
    }
  }

  function apply(input: HoldInput) {
    if (offRef.current) return
    const r = hold(state.current, input)
    state.current = r.state
    setView(r.state)
    if (r.state.armedAt === null) setArmed(null)
    if (r.feedback) feedback(r.feedback)
    if (r.call) {
      clearTimeout(timer.current)
      clearTimeout(armTimer.current)
      setSpoken('')
      setSent(true)
      // A call the caller refused at once (its check failed) never turns pending.
      clearTimeout(sentTimer.current)
      sentTimer.current = setTimeout(() => {
        if (!pendingRef.current) setSent(false)
      }, 600)
      onConfirmRef.current()
    }
  }

  const startTimer = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => apply({ kind: 'wound', at: performance.now() }), HOLD_MS)
  }
  const stopTimer = () => clearTimeout(timer.current)

  const down = view.downAt !== null
  const wind: Wind =
    pending || sent ? 'full' : down ? (view.wound ? 'full' : 'winding') : armed ? 'quarter' : 'idle'
  const label =
    said?.kind === 'label'
      ? said.text
      : !off && down && view.wound
        ? words.wound
        : !off && armed
          ? armed === 'tap'
            ? words.armedTap
            : words.armedPress
          : p.label
  const line = said?.kind === 'line' && !off ? said.text : null

  return (
    <div className={p.className}>
      <button
        ref={button}
        type="button"
        disabled={p.disabled === true && !pending}
        aria-disabled={pending ? true : undefined}
        onPointerDown={(e) => {
          if (off || e.button !== 0) return
          // A touch or pen pointer is captured by the button it went down on, so it would hear no
          // leave until the lift: let it go, so sliding off after the wind is a leave (§3.2).
          const el = e.currentTarget
          if (e.pointerType !== 'mouse' && el.hasPointerCapture?.(e.pointerId)) {
            el.releasePointerCapture(e.pointerId)
          }
          p.onPressStart?.()
          apply({
            kind: 'down',
            at: performance.now(),
            pointer: pointerOf(e.pointerType) ?? 'mouse',
          })
          if (state.current.downAt !== null) startTimer()
        }}
        onPointerUp={(e) => {
          stopTimer()
          // An up the button still hears off its own box (a pointer it kept) is a leave, never
          // a call: completion happens on the button only (WCAG 2.5.2). 4 px of slack covers the
          // press's 0.98 scale at the edge.
          const r = e.currentTarget.getBoundingClientRect()
          const outside =
            e.clientX < r.left - 4 ||
            e.clientX > r.right + 4 ||
            e.clientY < r.top - 4 ||
            e.clientY > r.bottom + 4
          apply({ kind: outside ? 'leave' : 'up', at: performance.now() })
        }}
        onPointerLeave={() => {
          stopTimer()
          apply({ kind: 'leave', at: performance.now() })
        }}
        onPointerCancel={() => {
          stopTimer()
          apply({ kind: 'leave', at: performance.now() })
        }}
        onClick={(e) => {
          const type = (e.nativeEvent as Partial<PointerEvent>).pointerType ?? ''
          apply({
            kind: 'click',
            at: performance.now(),
            detail: e.detail,
            pointer: pointerOf(type),
          })
        }}
        onKeyDown={(e) => {
          const key = e.key === ' ' ? 'space' : e.key === 'Enter' ? 'enter' : null
          if (!key) return
          // The browser's own click for this key is not a press (§3.2): Enter never fires it, and
          // a page under the button never scrolls on Space.
          e.preventDefault()
          if (off) return
          if (!e.repeat) p.onPressStart?.()
          const wasDown = state.current.downAt !== null
          apply({ kind: 'keydown', at: performance.now(), key, repeat: e.repeat })
          if (!wasDown && state.current.downAt !== null) startTimer()
        }}
        onKeyUp={(e) => {
          if (e.key !== ' ') return
          e.preventDefault()
          stopTimer()
          apply({ kind: 'keyup', at: performance.now(), key: 'space' })
        }}
        onBlur={() => {
          stopTimer()
          apply({ kind: 'blur', at: performance.now() })
        }}
        onAnimationEnd={(e) => {
          if (e.target === button.current) button.current?.removeAttribute('data-shake')
        }}
        onContextMenu={(e) => e.preventDefault()}
        data-pressing={down ? 'true' : undefined}
        data-wind={wind}
        className={`hold-safe hold-press group flex min-h-14 w-full items-center gap-3 rounded-card px-4 text-left font-semibold text-surface ${DISABLED} ${SENDING} ${
          p.tone === 'brass' ? 'bg-brass-500' : 'bg-ink'
        }`}
      >
        <span
          ref={bezel}
          aria-hidden="true"
          onAnimationEnd={() => bezel.current?.removeAttribute('data-pulse')}
          className="hold-bezel relative size-10 shrink-0 rounded-full bg-surface/25 group-disabled:bg-rule-faint group-aria-disabled:bg-rule-faint"
          data-hold-bezel
        >
          <span
            className="wind keep-motion text-surface group-disabled:text-ink-muted group-aria-disabled:text-ink-muted"
            data-progress
          >
            <span>
              <i />
            </span>
            <span>
              <i />
            </span>
          </span>
          {p.face ?? (
            <span className="absolute inset-1 rounded-full bg-ink group-disabled:bg-surface group-aria-disabled:bg-surface" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center">
          <span
            key={said || !off ? label : (p.labelKey ?? label)}
            className="xfade hold-label text-19 tabular-nums"
          >
            {label}
            {p.tick && pending && (
              <span
                aria-hidden="true"
                className="sec-tick ml-2 inline-block size-1.5 rounded-full bg-current align-middle"
                data-sec-tick
              />
            )}
          </span>
          {line && (
            <span key={line} className="xfade hold-label text-12 font-medium">
              {line}
            </span>
          )}
        </span>
      </button>
      <span aria-live="polite" className="sr-only">
        {spoken && !off ? spoken : (p.status ?? '')}
      </span>
    </div>
  )
}
