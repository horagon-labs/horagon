// The dial flight by transform alone (M3, lib/chrono/dial-flight.ts): the inline script turns the
// browser's group animation (transform, width, height, backdrop-filter) into one of transform
// only, its start size folded into a scale. Here it runs against a stand-in for the browser; the
// real flight is measured in test/e2e/dial-flight.spec.ts.
import { describe, expect, it } from 'vitest'
import { DIAL_FLIGHT_SCRIPT, nonceOf } from '../lib/chrono/dial-flight'
import { contentSecurityPolicy } from '../lib/csp'

type Frame = Record<string, string | number>

/** One running animation: its pseudo-element and its keyframes, as the browser would give them. */
function animation(pseudo: string | null, frames: Frame[]) {
  const effect = {
    pseudoElement: pseudo,
    frames,
    getKeyframes: () => effect.frames,
    setKeyframes: (next: Frame[]) => {
      effect.frames = next
    },
  }
  return { effect }
}

/** Runs the script in a stand-in for the browser, fires `pagereveal`, and awaits `ready`. */
async function reveal(anims: ReturnType<typeof animation>[], endWidth: string, vt = true) {
  const listeners: Record<string, (e: unknown) => void> = {}
  let ready: Promise<void> = Promise.resolve()
  const run = new Function('addEventListener', 'document', 'getComputedStyle', DIAL_FLIGHT_SCRIPT)
  run(
    (type: string, fn: (e: unknown) => void) => {
      listeners[type] = fn
    },
    { documentElement: {}, getAnimations: () => anims },
    () => ({ width: endWidth }),
  )
  if (vt) ready = Promise.resolve()
  listeners.pagereveal?.({ viewTransition: vt ? { ready } : null })
  await ready
  await Promise.resolve()
}

describe('the dial flight script', () => {
  it("rewrites the group's start into its transform times the width ratio, and nothing else", async () => {
    const group = animation('::view-transition-group(dial-nba-1)', [
      {
        offset: 0,
        transform: 'matrix(1, 0, 0, 1, 16, 640)',
        width: '48px',
        height: '48px',
        backdropFilter: 'none',
      },
    ])
    const old = animation('::view-transition-old(dial-nba-1)', [{ opacity: 1 }, { opacity: 0 }])
    await reveal([group, old], '288px')
    expect(group.effect.frames).toEqual([
      { offset: 0, transform: `matrix(1, 0, 0, 1, 16, 640) scale(${48 / 288})` },
    ])
    expect(old.effect.frames).toEqual([{ opacity: 1 }, { opacity: 0 }])
  })

  it('leaves every page animation alone, and does nothing without a transition', async () => {
    const page = animation(null, [{ transform: 'none' }])
    await reveal([page], '288px')
    expect(page.effect.frames).toEqual([{ transform: 'none' }])
    const group = animation('::view-transition-group(dial-nba-1)', [
      { offset: 0, transform: 'none', width: '48px' },
    ])
    await reveal([group], '288px', false)
    expect(group.effect.frames).toEqual([{ offset: 0, transform: 'none', width: '48px' }])
  })

  it('is small, since it is in the HTML of every page', () => {
    expect(DIAL_FLIGHT_SCRIPT.length).toBeLessThan(600)
    expect(() => new Function(DIAL_FLIGHT_SCRIPT)).not.toThrow()
  })
})

describe('nonceOf', () => {
  it("reads the request's nonce from the policy proxy.ts set", () => {
    const policy = contentSecurityPolicy({
      nonce: 'abc+/123==',
      dev: false,
      apiBase: '/api/v1',
      pathname: '/',
    })
    expect(nonceOf(policy)).toBe('abc+/123==')
  })

  it('gives null with no policy or no nonce, so no script is written without one', () => {
    expect(nonceOf(null)).toBeNull()
    expect(nonceOf("default-src 'self'")).toBeNull()
  })
})
