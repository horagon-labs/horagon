// The needle's CSS spring (M4, v2 §9; culture A2, R8): one `linear()` per bounce in
// app/globals.css, each sampled from motion's spring at NEEDLE_VISUAL_SECS, settling within
// 650 ms; a move picks the curve of its springBounce, so the overshoot grows with the size of the
// move and stays within ±0.02 of the old useSpring's (0.6 s, springBounce). Only transform
// animates; reduced motion keeps its 120 ms crossfade by opacity; the closing pulse runs only with
// no reduced-motion wish. The CSS is read as written.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spring } from 'motion'
import { describe, expect, it } from 'vitest'
import { springBounce } from '../lib/chrono/clutch'
import {
  NEEDLE_BOUNCES,
  NEEDLE_MS,
  NEEDLE_STOPS,
  NEEDLE_VISUAL_SECS,
  needleBounce,
  PULSE_LAST_SECS,
  PULSE_MS,
  sampledEase,
  XFADE_MS,
} from '../lib/chrono/motion-tokens'

const css = readFileSync(join(import.meta.dirname, '..', 'app', 'globals.css'), 'utf8')
const flat = css.replace(/\s+/g, ' ')

/** The body of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const i = flat.indexOf(`${selector} {`)
  if (i < 0) throw new Error(`no rule ${selector}`)
  const open = flat.indexOf('{', i)
  return flat.slice(open + 1, flat.indexOf('}', open))
}

/** The body of `@keyframes name`. */
function keyframes(name: string): string {
  const m = new RegExp(`@keyframes ${name} \\{((?:[^{}]*\\{[^{}]*\\})*)[^{}]*\\}`).exec(flat)
  if (!m?.[1]) throw new Error(`no keyframes ${name}`)
  return m[1]
}

/** A JS spring, 0 → 1, as motion runs it. */
const js = (bounce: number, visualDuration = NEEDLE_VISUAL_SECS) => {
  const g = spring({ keyframes: [0, 1], visualDuration, bounce })
  return (ms: number) => g.next(ms).value
}

/** The stops of the curve for bounce `i`, as written in the CSS. */
const stopsOf = (i: number): number[] =>
  (/linear\(([^)]*)\)/.exec(rule(`.needle-swing[data-bounce="${i}"]`))?.[1] ?? '')
    .split(',')
    .map((v) => Number(v.trim()))

/** A CSS curve at `ms`: evenly spaced stops, joined by straight lines (CSS `linear()`). */
function cssAt(stops: readonly number[], ms: number): number {
  const x = (Math.min(Math.max(ms, 0), NEEDLE_MS) / NEEDLE_MS) * (stops.length - 1)
  const i = Math.min(Math.floor(x), stops.length - 2)
  const a = stops[i] as number
  const b = stops[i + 1] as number
  return a + (b - a) * (x - i)
}

/** The highest value a curve reaches over 2 s. */
const peak = (f: (ms: number) => number): number => {
  let p = 0
  for (let ms = 0; ms <= 2_000; ms++) p = Math.max(p, f(ms))
  return p
}

const TIERS = NEEDLE_BOUNCES.map((b, i) => ({ b, i }))

describe('the needle spring (M4, A2)', () => {
  it('runs NEEDLE_MS with no curve of its own; each bounce sets its own', () => {
    expect(rule('.needle-swing')).toBe(` animation: needle-swing ${NEEDLE_MS}ms both; `)
  })

  it.each(TIERS)('samples the JS spring of bounce $b into linear() over NEEDLE_MS', ({ b, i }) => {
    const stops = stopsOf(i)
    expect(stops).toHaveLength(NEEDLE_STOPS)
    expect(`linear(${stops.join(', ')})`).toBe(sampledEase(js(b)))
  })

  it.each(TIERS)('settles within 650 ms at bounce $b, on the price at the end', ({ b, i }) => {
    expect(NEEDLE_MS).toBeLessThanOrEqual(650)
    const stops = stopsOf(i)
    expect(stops.at(-1)).toBe(1)
    const f = js(b)
    let cssSettled = 0
    let jsSettled = 0
    for (let ms = 0; ms <= 2_000; ms++) {
      if (Math.abs(cssAt(stops, ms) - 1) > 0.005) cssSettled = ms
      if (Math.abs(f(ms) - 1) > 0.005) jsSettled = ms
    }
    expect(cssSettled).toBeLessThan(650)
    expect(jsSettled).toBeLessThan(650)
  })

  it.each(TIERS)('follows the JS spring of bounce $b within 0.02 throughout', ({ b, i }) => {
    const stops = stopsOf(i)
    const f = js(b)
    let worst = 0
    for (let ms = 0; ms <= NEEDLE_MS; ms++)
      worst = Math.max(worst, Math.abs(cssAt(stops, ms) - f(ms)))
    expect(worst).toBeLessThanOrEqual(0.02)
  })

  it('overshoots more for a bigger move, within ±0.02 of the old 0.6 s spring at every size', () => {
    let last = 0
    for (let pts = 0; pts <= 30; pts++) {
      const bounce = springBounce(pts / 100)
      const i = needleBounce(bounce)
      expect(Math.abs((NEEDLE_BOUNCES[i] as number) - bounce)).toBeLessThanOrEqual(0.025 + 1e-9)
      const over = peak((ms) => cssAt(stopsOf(i), ms)) - 1
      const old = peak(js(bounce, 0.6)) - 1
      expect(Math.abs(over - old)).toBeLessThanOrEqual(0.02)
      expect(over).toBeGreaterThanOrEqual(last)
      last = over
    }
    // A small move barely passes the price; a big one swings well past it and comes back.
    expect(peak((ms) => cssAt(stopsOf(0), ms)) - 1).toBeLessThan(0.01)
    expect(peak((ms) => cssAt(stopsOf(3), ms)) - 1).toBeGreaterThan(0.04)
  })

  it('maps a bounce to the nearest curve', () => {
    expect([0.15, 0.17, 0.18, 0.225, 0.26, 0.3, 0.9, -1].map(needleBounce)).toEqual([
      0, 0, 1, 2, 2, 3, 3, 0,
    ])
  })

  it('animates transform only, from the old angle back to the new one', () => {
    const k = keyframes('needle-swing')
    expect(k).toMatch(/from \{ transform: rotate\(var\(--needle-from\)\); \}/)
    expect(k).toMatch(/to \{ transform: rotate\(0deg\); \}/)
    expect(k.replace(/transform: [^;]+;/g, '')).not.toMatch(/[a-z-]+:/)
  })
})

describe('reduced motion (M4, v2 §9): a 120 ms crossfade, nothing moves', () => {
  it('exempts only the crossfade from both reduced-motion blocks', () => {
    expect(flat).toContain(
      '@media (prefers-reduced-motion: reduce) { html:not([data-motion="full"]) *:not(.keep-motion):not(.xfade) { animation: none; transition: none; } }',
    )
    expect(flat).toContain(
      'html[data-motion="reduced"] *:not(.keep-motion):not(.xfade) { animation: none; transition: none; }',
    )
  })

  it('crossfades by opacity alone in XFADE_MS', () => {
    expect(rule('.xfade-in')).toContain(`animation: xfade-in ${XFADE_MS}ms linear both;`)
    expect(rule('.xfade-out')).toContain(`animation: xfade-out ${XFADE_MS}ms linear both;`)
    expect(keyframes('xfade-in')).toMatch(/^ ?from \{ opacity: 0; \} ?$/)
    expect(keyframes('xfade-out')).toMatch(/^ ?to \{ opacity: 0; \} ?$/)
  })
})

describe('the closing pulse (M4)', () => {
  it('is still and unseen by default, and runs only with no reduced-motion wish', () => {
    const base = rule('.deadline-pulse')
    expect(base).toContain('opacity: 0;')
    expect(base).not.toContain('animation')
    // The no-preference block that holds the pulse (the hold's own block comes earlier).
    const media = [
      ...flat.matchAll(/@media \(prefers-reduced-motion: no-preference\) \{(.*?\} ?)\}/g),
    ]
      .map((m) => m[1])
      .find((b) => b?.includes('.deadline-pulse'))
    expect(media).toContain(
      `html:not([data-motion="reduced"]) .deadline-pulse { animation: deadline-pulse ${PULSE_MS.near}ms`,
    )
    expect(media).toContain(
      `html:not([data-motion="reduced"]) .deadline-pulse[data-deadline="last"] { animation-duration: ${PULSE_MS.last}ms; }`,
    )
    // Nowhere else does the pulse animate.
    expect(flat.match(/animation: deadline-pulse/g)).toHaveLength(1)
    expect(PULSE_LAST_SECS).toBe(60)
  })

  it('animates transform and opacity only', () => {
    const k = keyframes('deadline-pulse')
    expect(k.replace(/(transform|opacity): [^;]+;/g, '')).not.toMatch(/[a-z-]+:/)
  })
})
