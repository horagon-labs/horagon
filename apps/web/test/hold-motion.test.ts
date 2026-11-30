// The HoldButton's motion in CSS (first screen v2 §3.6, §9, S5): the wind is transform only, the
// reduced-motion wind is opacity only, the shake and the pulse live only under no-preference, and
// the one label crossfade is opacity at 120 ms in every setting.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8').replaceAll('\r', '')

const block = (media: string) => {
  const at = css.indexOf(`@media ${media}`)
  const chunks: string[] = []
  let from = at
  while (from !== -1) {
    const end = css.indexOf('\n}\n', from)
    chunks.push(css.slice(from, end))
    from = css.indexOf(`@media ${media}`, end)
  }
  return chunks.join('\n')
}

const ms = (v: string) => (v.endsWith('ms') ? Number.parseFloat(v) : Number.parseFloat(v) * 1000)

describe('the wind and release in CSS (first screen v2 §3.6, §9)', () => {
  it('winds the ring by transform only: two half masks, 250 ms each, linear; slackens in 160 ms', () => {
    const transitions = [...css.matchAll(/\.wind[^{]*\{([^}]*)\}/g)]
      .map((m) => m[1]?.match(/transition:\s*([^;]+);/)?.[1])
      .filter((t): t is string => t !== undefined && t !== 'none')
    expect(transitions.length).toBeGreaterThan(0)
    for (const t of transitions) expect(t).toMatch(/^(transform|opacity) /)
    expect(css).toContain('transition: transform 250ms linear;')
    expect(css).toContain('transition: transform 250ms linear 250ms;')
    expect(css).toContain('transition: transform 160ms cubic-bezier(0.16, 1, 0.3, 1);')
    // Nothing in the wind animates a layout or paint property.
    expect(css).not.toMatch(
      /\.wind[^{]*\{[^}]*(stroke-dashoffset|width|height|clip-path)\s*[^;]*transition/,
    )
  })

  it('under reduced motion nothing rotates: the ring fills by opacity over the 500 ms of the hold', () => {
    for (const reduced of [
      block('(prefers-reduced-motion: reduce)'),
      css.slice(css.indexOf('html[data-motion="reduced"] .wind {')),
    ]) {
      // `[data-wind] .wind > span i` (0,3,3) outranks the winding rule (0,3,2): never a turn.
      expect(reduced).toMatch(
        /\[data-wind\] \.wind > span i \{\s*transform: rotate\(0deg\);\s*transition: none;/,
      )
      expect(reduced).toMatch(
        /\[data-wind="winding"\] \.wind \{\s*opacity: 1;\s*transition: opacity 500ms linear;/,
      )
      // Back to empty in the 120 ms crossfade.
      expect(reduced).toMatch(/\.wind \{\s*opacity: 0;\s*transition: opacity 120ms linear;/)
    }
  })

  it('shakes once, presses and pulses only under no-preference or the app\'s own "full" switch', () => {
    expect(css).toMatch(/--animate-shake-once: chrono-shake 0\.3s ease-in-out 1;/)
    for (const sel of [
      '.hold-press[data-shake]',
      '.hold-press[data-pressing]',
      '.hold-bezel[data-pulse]',
    ]) {
      const hits = [
        ...css.matchAll(new RegExp(`([^{}\\n]*)${sel.replace(/[.[\]]/g, '\\$&')} \\{`, 'g')),
      ]
      expect(hits.length, sel).toBe(2)
      for (const h of hits) {
        const prefix = h[1] ?? ''
        const before = css.slice(0, h.index)
        const inNoPref =
          before.lastIndexOf('@media (prefers-reduced-motion: no-preference)') >
          before.lastIndexOf('\n}\n')
        expect(
          (inNoPref && prefix.includes('html:not([data-motion="reduced"])')) ||
            prefix.includes('html[data-motion="full"]'),
          `${sel}: ${prefix}`,
        ).toBe(true)
      }
    }
    // The shake and the pulse are transforms.
    expect(css).toMatch(/@keyframes chrono-shake \{\s*25% \{\s*transform: translateX\(-1\.5px\);/)
    expect(css).toMatch(/@keyframes hold-pulse \{\s*50% \{\s*transform: scale\(1\.08\);/)
  })

  it('lets the label crossfade through both reduced-motion blocks: opacity only, 120 ms', () => {
    expect(css).toContain(
      'html:not([data-motion="full"]) *:not(.keep-motion):not(.xfade) {\n    animation: none;\n    transition: none;',
    )
    expect(css).toContain(
      'html[data-motion="reduced"] *:not(.keep-motion):not(.xfade) {\n  animation: none;\n  transition: none;',
    )
    // Unindented: a top-level rule, in no media block, so it runs in every motion setting.
    const xfade = css.match(/\n\.xfade \{\n {2}animation: (\S+) (\S+) [^;]*;\n\}/)
    expect(xfade?.[1]).toBe('xfade-in')
    expect(ms(xfade?.[2] ?? '')).toBeLessThanOrEqual(120)
    const frames = css.match(/@keyframes xfade-in \{([\s\S]*?)\n\}/)?.[1] ?? ''
    const props = [...frames.matchAll(/([a-z-]+):/g)].map((m) => m[1])
    expect(props).toEqual(['opacity'])
  })
})
