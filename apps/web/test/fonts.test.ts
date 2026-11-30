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
  'jetbrains-mono-latin.woff2': {
    family: 'JetBrains Mono',
    sizeAdjust: '131.49%',
    ascent: '77.57%',
  },
} as const

describe('the fonts are self-hosted (§8.2)', () => {
  it('loads both families with next/font/local from the committed files, never from Google', () => {
    const layout = read('app', 'layout.tsx')
    expect(layout).toContain("import localFont from 'next/font/local'")
    for (const file of Object.keys(FONTS)) expect(layout).toContain(`src: './fonts/${file}'`)
    expect(layout.match(/adjustFontFallback: 'Arial'/g)).toHaveLength(2)
    expect(layout).toContain("display: 'swap'")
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
    for (const [file, want] of Object.entries(FONTS)) {
      const m = getFallbackMetricsFromFontFile(open(file), 'sans-serif')
      expect(m.fallbackFont, file).toBe('Arial')
      expect(m.sizeAdjust, file).toBe(want.sizeAdjust)
      expect(m.ascentOverride, file).toBe(want.ascent)
      expect(m.lineGapOverride, file).toBe('0.00%')
    }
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
