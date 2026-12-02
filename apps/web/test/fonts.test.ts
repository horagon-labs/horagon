// Self-hosted fonts (first screen v2 §8.2, S10, risk 12): next/font/local with the committed OFL
// latin woff2 files, so no font host is reached at build or at runtime, and the metric-adjusted
// fallbacks Next computes from those files, pinned here, so a swapped file that would shift the
// first paint fails this test. The e2e (test/e2e/trust.spec.ts) checks the served @font-face.

import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

const WEB = join(import.meta.dirname, '..')
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8')

// Next's own font code: the same fontkit and the same metric math `next build` runs.
const require = createRequire(import.meta.url)
const NEXT = dirname(require.resolve('next/package.json'))
const fontkit = require(join(NEXT, 'dist/compiled/@next/font/dist/fontkit'))
const { getFallbackMetricsFromFontFile } = require(
  join(NEXT, 'dist/compiled/@next/font/dist/local/get-fallback-metrics-from-font-file'),
)
const open = (file: string) => {
  const create = fontkit.default?.default ?? fontkit.default ?? fontkit
  return create(readFileSync(join(WEB, 'app', 'fonts', file)))
}

const FONTS = {
  'space-grotesk-latin.woff2': { family: 'Space Grotesk', sizeAdjust: '110.84%', ascent: '88.78%' },
  'jetbrains-mono-latin.woff2': { family: 'JetBrains Mono' },
} as const

/** The Arial-adjusted fallback Next computes, for the proportional family only. */
const ARIAL = { 'space-grotesk-latin.woff2': FONTS['space-grotesk-latin.woff2'] } as const

/**
 * The mono stand-in's own glyph width, in em: Courier New's 1229 of 2048 units (cour.ttf, every
 * glyph), which Liberation Mono and Cousine are metric-compatible with.
 */
const COURIER_ADVANCE = 1229 / 2048

/** The @font-face named `family` in globals.css, as property → value. */
function face(family: string): Record<string, string> {
  const css = read('app', 'globals.css')
  for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = m[1] ?? ''
    const props: Record<string, string> = {}
    for (const d of body.split(';')) {
      const i = d.indexOf(':')
      if (i > 0)
        props[d.slice(0, i).trim()] = d
          .slice(i + 1)
          .replace(/\s+/g, ' ')
          .trim()
    }
    if (props['font-family'] === `"${family}"`) return props
  }
  throw new Error(`no @font-face for ${family}`)
}

const pct = (x: number) => `${(x * 100).toFixed(2)}%`

describe('the fonts are self-hosted (§8.2)', () => {
  it('loads both families with next/font/local from the committed files, never from Google', () => {
    const layout = read('app', 'layout.tsx')
    expect(layout).toContain("import localFont from 'next/font/local'")
    for (const file of Object.keys(FONTS)) expect(layout).toContain(`src: './fonts/${file}'`)
    // Arial for Space Grotesk; JetBrains Mono gets the monospace stand-in below, and nothing else.
    expect(layout.match(/adjustFontFallback: 'Arial'/g)).toHaveLength(1)
    expect(layout.match(/adjustFontFallback: false/g)).toHaveLength(1)
    expect(layout).toMatch(
      /jetbrains-mono-latin\.woff2'[^}]*adjustFontFallback: false,\s*fallback: \["'Horagon Mono Fallback'"\]/,
    )
    expect(layout.match(/display: 'swap'/g)).toHaveLength(2)
    for (const dir of ['app', 'components', 'lib']) {
      for (const f of readdirSync(join(WEB, dir), { recursive: true, encoding: 'utf8' })) {
        if (!/\.(tsx?|css)$/.test(f)) continue
        const src = read(dir, f)
        expect(src, f).not.toContain('next/font/google')
        expect(src, f).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
      }
    }
  })

  it('commits real woff2 files under the OFL, with the licence beside them', () => {
    for (const [file, want] of Object.entries(FONTS)) {
      const bytes = readFileSync(join(WEB, 'app', 'fonts', file))
      expect(bytes.subarray(0, 4).toString('latin1'), file).toBe('wOF2')
      expect(open(file).familyName, file).toMatch(new RegExp(`^${want.family}\\b`))
    }
    const licence = read('app', 'fonts', 'LICENSE.txt')
    expect(licence).toContain('SIL Open Font License')
    expect(read('..', '..', '.gitattributes')).toMatch(/^\*\.woff2 binary$/m)
  })
})

describe('the metric-adjusted fallbacks (§8.2, risk 12)', () => {
  it('are what Next computes from the committed files: the swap moves nothing', () => {
    for (const [file, want] of Object.entries(ARIAL)) {
      const m = getFallbackMetricsFromFontFile(open(file), 'sans-serif')
      expect(m.fallbackFont, file).toBe('Arial')
      expect(m.sizeAdjust, file).toBe(want.sizeAdjust)
      expect(m.ascentOverride, file).toBe(want.ascent)
      expect(m.lineGapOverride, file).toBe('0.00%')
    }
  })

  it('gives JetBrains Mono a monospace stand-in of its own width and height', () => {
    const font = open('jetbrains-mono-latin.woff2')
    const em = font.unitsPerEm
    // Every glyph the copy sets in mono is one advance wide: the font is monospaced.
    const widths = new Set(
      [...'0123456789:.·×–—…%$ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'].map(
        (c) => font.glyphForCodePoint(c.codePointAt(0) ?? 0).advanceWidth,
      ),
    )
    expect([...widths]).toEqual([0.6 * em])
    const size = font.glyphForCodePoint(48).advanceWidth / em / COURIER_ADVANCE
    const f = face('Horagon Mono Fallback')
    expect(f).toEqual({
      'font-family': '"Horagon Mono Fallback"',
      src: 'local("Courier New"), local("CourierNewPSMT"), local("Liberation Mono"), local("Cousine")',
      'size-adjust': pct(size),
      'ascent-override': pct(font.ascent / em / size),
      'descent-override': `${Math.round((-font.descent / em / size) * 100)}%`,
      'line-gap-override': `${(font.lineGap / em) * 100}%`,
    })
    // At the face's own rounding, a 40-character mono line moves under a tenth of a pixel at 16 px.
    const scaled = Number.parseFloat(f['size-adjust'] ?? '0') / 100
    expect(Math.abs(scaled * COURIER_ADVANCE - 0.6) * 40 * 16).toBeLessThan(0.1)
  })

  it('keeps the latin glyphs the copy uses: · × – — … and the no-break space', () => {
    for (const file of Object.keys(FONTS)) {
      const font = open(file)
      for (const cp of [0xb7, 0xd7, 0x2013, 0x2014, 0x2026, 0xa0, 0x2212, 0x2191, 0x2193]) {
        expect(font.hasGlyphForCodePoint(cp), `${file} U+${cp.toString(16)}`).toBe(true)
      }
    }
  })
})
