import { HoragonError } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HoldButton } from '../components/chrono/hold-button'
import { DISC_R, HoldFace } from '../components/chrono/hold-face'
import { Pusher } from '../components/chrono/pusher'
import { errorEffect } from '../lib/chrono/errors'
import { market } from '../lib/chrono/fixtures'
import {
  DOUBLE_MS,
  HINT_MS,
  HOLD_MS,
  type HoldInput,
  type HoldResult,
  hold,
  holdWords,
  IDLE,
  type PointerKind,
  TAP_MS,
} from '../lib/chrono/hold'
import { type PusherInput, type PusherMode, pusherMode } from '../lib/chrono/pusher'

/** One input without its time: `run` stamps each with the time beside it. */
type Step = HoldInput extends infer I ? (I extends HoldInput ? Omit<I, 'at'> : never) : never

/** Runs inputs from IDLE, each at its time, and returns every result. */
function run(...inputs: [Step, number][]): HoldResult[] {
  let state = IDLE
  return inputs.map(([input, at]) => {
    const r = hold(state, { ...input, at } as HoldInput)
    state = r.state
    return r
  })
}

const down = (pointer: PointerKind = 'mouse'): Step => ({ kind: 'down', pointer })
const WOUND: Step = { kind: 'wound' }
const UP: Step = { kind: 'up' }
const LEAVE: Step = { kind: 'leave' }
const click = (detail: number, pointer: PointerKind | null = null): Step => ({
  kind: 'click',
  detail,
  pointer,
})
const key = (k: 'space' | 'enter', repeat = false): Step => ({ kind: 'keydown', key: k, repeat })
const keyUp = (k: 'space' | 'enter'): Step => ({ kind: 'keyup', key: k })
const calls = (r: HoldResult[]) => r.filter((x) => x.call).length
/** A touch or pen tap: down, up 80 ms later, then its click. */
const tap = (pointer: PointerKind, at: number, detail = 1): [Step, number][] => [
  [down(pointer), at],
  [UP, at + 80],
  [click(detail, pointer), at + 82],
]

describe('hold v2: wind 500 ms, then release to call (first screen v2 §3.2, R20)', () => {
  it('a hold released at 499 ms is an early release; wound at 500, it calls on the release', () => {
    expect(HOLD_MS).toBe(500)
    const early = run([down(), 0], [UP, 499])
    expect(early.map((r) => r.call)).toEqual([false, false])
    expect(early[1]?.feedback).toBe('early')
    const held = run([down(), 0], [WOUND, 500], [UP, 520])
    expect(held[1]).toMatchObject({ call: false, feedback: 'wound' })
    expect(held[2]).toMatchObject({ call: true, feedback: null })
  })

  it('winds only while the press is down: a 499 ms press never gets the wound buzz', () => {
    // The component feeds `wound` from a 500 ms timer it clears on the up.
    const r = run([down('touch'), 0], [UP, 499])
    expect(r.some((x) => x.feedback === 'wound')).toBe(false)
    // A timer that fires late, after the up, winds nothing.
    expect(run([down(), 0], [UP, 300], [WOUND, 500])[2]?.feedback).toBeNull()
    expect(run([WOUND, 500])[0]?.feedback).toBeNull()
  })

  it('a release at 520 ms calls even when the throttled timer never fired', () => {
    expect(run([down(), 0], [UP, 520])[1]).toMatchObject({ call: true })
    expect(run([down('touch'), 0], [UP, 500])[1]?.call).toBe(true)
  })

  it('wound, then the pointer leaves or cancels: no call, "Not called", no shake', () => {
    const r = run([down(), 0], [WOUND, 500], [LEAVE, 700], [UP, 710], [click(1, 'mouse'), 712])
    expect(calls(r)).toBe(0)
    expect(r[2]?.feedback).toBe('not-called')
    expect(r.slice(3).map((x) => x.feedback)).toEqual([null, null])
    // Leaving before the ring closes slackens it, with no words.
    expect(run([down(), 0], [LEAVE, 200])[1]?.feedback).toBeNull()
  })

  it('mouse clicks at detail 1 and at detail 2 never call; a plain click says "Hold, then release"', () => {
    const single = run([down('mouse'), 0], [UP, 90], [click(1, 'mouse'), 91])
    expect(calls(single)).toBe(0)
    expect(single[1]?.feedback).toBe('hint')
    expect(single[2]?.feedback).toBeNull()
    const double = run(
      [down('mouse'), 0],
      [UP, 80],
      [click(1, 'mouse'), 81],
      [down('mouse'), 200],
      [UP, 260],
      [click(2, 'mouse'), 261],
    )
    expect(calls(double)).toBe(0)
    // A click the button saw no press for (dispatched, or pressed elsewhere): still nothing.
    const bare = run([click(1, 'mouse'), 0], [click(1, 'mouse'), 300])
    expect(calls(bare)).toBe(0)
    expect(bare.map((x) => x.feedback)).toEqual(['hint', 'hint'])
  })

  it('two touch taps at detail 1, 0.6 s apart, call; the first arms "Tap again"', () => {
    const r = run(...tap('touch', 0), ...tap('touch', 600))
    expect(r[2]).toMatchObject({ call: false, feedback: 'armed-tap' })
    expect(r[5]?.call).toBe(true)
    expect(calls(r)).toBe(1)
    // A pen taps the same way.
    expect(calls(run(...tap('pen', 0), ...tap('pen', 400)))).toBe(1)
  })

  it('a touch tap followed by one at detail 2 does not call, and disarms', () => {
    // After the disarm, one more tap only arms again.
    const r = run(...tap('touch', 0), ...tap('touch', 200, 2), ...tap('touch', 500))
    expect(calls(r)).toBe(0)
    expect(r[5]?.state.armedAt).toBeNull()
    expect(r[8]?.feedback).toBe('armed-tap')
  })

  it('arms again when the second tap comes after 1.5 s', () => {
    expect(DOUBLE_MS).toBe(1_500)
    const r = run(...tap('touch', 0), ...tap('touch', 1_600))
    expect(calls(r)).toBe(0)
    expect(r[5]?.feedback).toBe('armed-tap')
  })

  it('a touch press of 300 ms is an early release, and its click is not a tap', () => {
    const r = run([down('touch'), 0], [UP, 300], [click(1, 'touch'), 302])
    expect(r[1]?.feedback).toBe('early')
    expect(r[2]).toMatchObject({ call: false, feedback: null })
  })

  it('two detail-0 presses (VoiceOver, TalkBack, switch, voice control) call', () => {
    const r = run([click(0), 0], [click(0), 900])
    expect(r[0]).toMatchObject({ call: false, feedback: 'armed-press' })
    expect(r[1]?.call).toBe(true)
  })

  it('two Enters call; a held Enter (repeat) never does', () => {
    const two = run([key('enter'), 0], [keyUp('enter'), 80], [key('enter'), 700])
    expect(two[0]?.feedback).toBe('armed-press')
    expect(two[2]?.call).toBe(true)
    const held = run(
      [key('enter'), 0],
      [key('enter', true), 500],
      [key('enter', true), 533],
      [key('enter', true), 566],
      [key('enter', true), 1_400],
      [keyUp('enter'), 1_450],
    )
    expect(calls(held)).toBe(0)
  })

  it('Space held 500 ms calls on keyup; Space released at 300 ms is an early release', () => {
    const held = run([key('space'), 0], [WOUND, 500], [keyUp('space'), 560])
    expect(held[1]?.feedback).toBe('wound')
    expect(held[2]?.call).toBe(true)
    // The keyup decides when the timer was late.
    expect(run([key('space'), 0], [keyUp('space'), 510])[1]?.call).toBe(true)
    expect(run([key('space'), 0], [keyUp('space'), 300])[1]).toMatchObject({
      call: false,
      feedback: 'early',
    })
    // Repeats of a held Space start nothing new.
    const repeat = run([key('space'), 0], [key('space', true), 300], [keyUp('space'), 320])
    expect(repeat[2]?.feedback).toBe('early')
  })

  it('ignores the native click a browser fires after a handled Space or Enter', () => {
    // Space: the click follows the keyup. It must not arm the press-twice path.
    const space = run([key('space'), 0], [keyUp('space'), 300], [click(0), 305])
    expect(space[2]).toMatchObject({ call: false, feedback: null })
    expect(space[2]?.state.armedAt).toBeNull()
    // Enter: the click comes with the keydown. One Enter must not count as two presses.
    const enter = run([key('enter'), 0], [click(0), 2])
    expect(enter[1]).toMatchObject({ call: false, feedback: null })
    expect(enter[1]?.state.armedAt).toBe(0)
    // A click well after the key is a real assistive press: with the Enter's arm, it calls.
    expect(run([key('enter'), 0], [click(0), 600])[1]?.call).toBe(true)
  })

  it('the click that ends a hold that called is swallowed, and a later one only arms', () => {
    const r = run(
      [down('touch'), 0],
      [WOUND, 500],
      [UP, 900],
      [LEAVE, 901],
      [click(1, 'touch'), 905],
      [click(0), 3_000],
    )
    expect(calls(r)).toBe(1)
    expect(r[4]).toMatchObject({ call: false, feedback: null })
    expect(r[5]).toMatchObject({ call: false, feedback: 'armed-press' })
  })

  it('stops with no feedback when the button turns off mid-hold, and on blur', () => {
    const off = run([down(), 0], [{ kind: 'off' }, 200], [UP, 600])
    expect(off.map((r) => [r.call, r.feedback])).toEqual([
      [false, null],
      [false, null],
      [false, null],
    ])
    const blur = run(
      [key('space'), 0],
      [WOUND, 500],
      [{ kind: 'blur' }, 650],
      [keyUp('space'), 700],
    )
    expect(calls(blur)).toBe(0)
    expect(blur[2]?.feedback).toBe('not-called')
  })

  it('says each moment with the side and direction on screen', () => {
    expect(holdWords('call ATL')).toEqual({
      wound: 'Release to call ATL',
      armedPress: 'Press again to call ATL',
      armedTap: 'Tap again to call ATL',
      early: 'Hold until the ring closes, then release',
      notCalled: 'Not called',
      hint: 'Hold, then release',
    })
    expect(HINT_MS).toBe(1_400)
    expect(TAP_MS).toBeLessThan(HOLD_MS)
  })
})

describe('HoldButton (first screen v2 §3.2, §3.6)', () => {
  const button = (over: Partial<Parameters<typeof HoldButton>[0]> = {}) =>
    renderToStaticMarkup(
      <HoldButton label="Hold to call CLE" act="call CLE" onConfirm={() => {}} {...over} />,
    )

  it('is a hold-safe button with its bezel, an idle wind and an empty live region', () => {
    const html = button()
    expect(html).toMatch(/^<div><button type="button" data-wind="idle" class="hold-safe /)
    expect(html).toContain('>Hold to call CLE</span>')
    expect(html).toContain('<span aria-live="polite" class="sr-only"></span>')
    // The ring is progress that carries meaning: it keeps its own reduced-motion rule.
    expect(html).toMatch(/class="wind keep-motion[^"]*" data-progress="true"/)
    expect(html).toContain('data-hold-bezel="true"')
    // The label crossfades when it changes.
    expect(html).toContain('class="xfade hold-label text-19 tabular-nums"')
  })

  it('keeps the focus while a send is in flight: aria-disabled, not disabled, the ring closed', () => {
    const html = button({ pending: true, disabled: true, label: 'Preparing…' })
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('data-wind="full"')
    expect(html).not.toContain('animate-spin')
    expect(html).toContain('>Preparing…</span>')
    // It looks like a button that cannot act now, in the controls' own disabled look.
    expect(html).toContain('aria-disabled:border-dashed')
  })

  it('is disabled outright when it cannot act for a reason other than a send', () => {
    const html = button({ disabled: true })
    expect(html).toContain('disabled=""')
    expect(html).not.toContain('aria-disabled="')
  })

  it('draws the face it is given inside the bezel, else the ring alone', () => {
    expect(button({ face: <svg data-face="" /> })).toContain('<svg data-face=""></svg>')
    expect(button()).toMatch(
      /data-progress="true"><span><i><\/i><\/span><span><i><\/i><\/span><\/span><span class="absolute inset-1 rounded-full/,
    )
  })
})

describe('HoldFace (first screen v2 §2.4 "Button face 40", §3.6)', () => {
  it('draws the needle at the price now and the ghost at the price after the call', () => {
    const html = renderToStaticMarkup(<HoldFace state="live" price={0.62} ghost={0.627} />)
    expect(html).toContain('data-needle="price"')
    expect(html).toContain('data-needle="ghost"')
    // The paper disc, edged in ink, leaves the bezel's ring 4 of its 20 px.
    expect(DISC_R).toBe(80)
    expect(html).toContain(`r="${DISC_R}" stroke-width="6" class="fill-surface stroke-ink"`)
  })

  it('draws no needle without a price, and no ghost without a quote', () => {
    const bare = renderToStaticMarkup(<HoldFace state="live" price={null} ghost={null} />)
    expect(bare).not.toContain('data-needle')
    const now = renderToStaticMarkup(<HoldFace state="live" price={0.62} ghost={null} />)
    expect(now).toContain('data-needle="price"')
    expect(now).not.toContain('data-needle="ghost"')
  })
})

describe('pusherMode (spec 3.2, 4.3, 6.1)', () => {
  const base: PusherInput = {
    state: 'live',
    ready: 'ready',
    balance: '493.74',
    effect: null,
    failedAction: 'buy',
    secsLeft: 3_730,
  }
  const mode = (over: Partial<PusherInput>) => pusherMode({ ...base, ...over })

  it('shows the two buy buttons while trading, with the close countdown near the end', () => {
    expect(mode({})).toEqual({ kind: 'buy', locked: false, note: null })
    expect(mode({ state: 'closing', secsLeft: 252 })).toEqual({
      kind: 'buy',
      locked: false,
      note: 'closes in 4:12',
    })
    expect(mode({ state: 'halted' })).toEqual({ kind: 'buy', locked: true, note: null })
  })

  it('turns into the faucet for an empty wallet or a buy without the funds', () => {
    expect(mode({ balance: '0' })).toEqual({ kind: 'faucet' })
    const poor = errorEffect(new HoragonError('INSUFFICIENT_FUNDS', 'poor'))
    expect(mode({ effect: poor, failedAction: 'buy' })).toEqual({ kind: 'faucet' })
    expect(mode({ ready: 'loading', balance: undefined }).kind).toBe('buy')
  })

  it('shows the buy buttons to a visitor with no wallet: the crown sets it up (R5)', () => {
    expect(mode({ ready: 'no-wallet', balance: undefined })).toEqual({
      kind: 'buy',
      locked: false,
      note: null,
    })
  })

  it('keeps the buy buttons when a sell fails for funds, and once the error is cleared (I3)', () => {
    const poor = errorEffect(new HoragonError('INSUFFICIENT_FUNDS', 'poor'))
    expect(mode({ effect: poor, failedAction: 'sell' })).toEqual(mode({}))
    expect(mode({ effect: null, failedAction: 'buy' })).toEqual({
      kind: 'buy',
      locked: false,
      note: null,
    })
  })

  it('reads an unknown balance (RPC down) as not known, not as an empty wallet (M1)', () => {
    expect(mode({ balance: null })).toEqual({ kind: 'buy', locked: false, note: null })
  })

  it('says one line once trading is over, and nothing once there is a result', () => {
    expect(mode({ state: 'closed' })).toEqual({
      kind: 'line',
      text: "Trading closed. The result goes on-chain no earlier than the market's end time, then a guardian can challenge it before it is final.",
    })
    // With the game, the time comes from its own market's end_ts.
    const tip = Date.parse('2026-11-28T00:00:00Z') / 1000
    const close = (endTs: number) => ({
      scheduledTipoff: '2026-11-28T00:00:00.000Z',
      markets: [{ ...market(), endTs }],
    })
    expect(mode({ state: 'closed', close: close(tip + 10_800) })).toEqual({
      kind: 'line',
      text: 'Trading closed. The result goes on-chain no earlier than 3 h after tip-off, then a guardian can challenge it before it is final.',
    })
    expect(mode({ state: 'closed', close: close(tip + 7_800) })).toMatchObject({
      text: expect.stringContaining('no earlier than 2 h 10 min after tip-off'),
    })
    expect(mode({ state: 'pre', secsLeft: null })).toEqual({
      kind: 'line',
      text: 'Trading opens 60 min before tip-off',
    })
    // A game already on the court gets no market any more (R5c M3).
    expect(mode({ state: 'pre', secsLeft: null, started: true })).toEqual({
      kind: 'line',
      text: 'No market for this game',
    })
    for (const state of ['resolved', 'challenged', 'proposed', 'void'] as const) {
      expect(mode({ state })).toEqual({ kind: 'none' })
    }
  })
})

describe('Pusher (spec 3.2)', () => {
  const pusher = (mode: PusherMode, over: Partial<Parameters<typeof Pusher>[0]> = {}) =>
    renderToStaticMarkup(
      <Pusher
        mode={mode}
        home="CLE"
        away="MEM"
        price={0.77}
        onPick={() => {}}
        funding={false}
        onFaucet={() => {}}
        {...over}
      />,
    )

  it('names each side with its price', () => {
    const html = pusher({ kind: 'buy', locked: false, note: null })
    expect(html).toContain('>Back CLE · 77%</button>')
    expect(html).toContain('>Back MEM · 23%</button>')
    // In the Scorebug's order: away on the left, home on the right (culture review A1).
    expect(html.indexOf('Back MEM')).toBeLessThan(html.indexOf('Back CLE'))
    expect(html).not.toContain('aria-pressed="')
  })

  it('locks both buttons when halted and marks the picked side on desktop', () => {
    expect(pusher({ kind: 'buy', locked: true, note: null }).match(/disabled=""/g)).toHaveLength(2)
    const desk = pusher({ kind: 'buy', locked: false, note: null }, { selected: 'away' })
    expect(desk).toContain('aria-pressed="false"')
    expect(desk).toContain('aria-pressed="true"')
  })

  it('offers the faucet and the lines', () => {
    expect(pusher({ kind: 'faucet' })).toContain('Get 1,000 play mUSDC')
    expect(pusher({ kind: 'faucet' }, { funding: true })).toContain('Requesting…')
    expect(pusher({ kind: 'line', text: 'Trading closed, waiting for the result' })).toContain(
      'Trading closed, waiting for the result',
    )
    expect(pusher({ kind: 'none' })).toBe('')
  })
})
