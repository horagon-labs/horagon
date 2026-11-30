// Every character the UI can set is in the self-hosted fonts (first screen v2 §8.3, S10, risk 12).
// The walk reads every string literal, template text and JSX text in app, components and lib with
// the TypeScript parser, and asks both committed fonts (app/fonts) for each code point through
// Next's own fontkit. A symbol outside them would fall to a system font: ◆ ▲ → ● ★ ✓ and the rest
// are drawn by components/glyph.tsx from public/glyphs.svg instead, and this test keeps them out.

import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import type { GlyphName } from '../components/glyph'

const WEB = join(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const fontkit = require(
  join(dirname(require.resolve('next/package.json')), 'dist/compiled/@next/font/dist/fontkit'),
)
const create = fontkit.default?.default ?? fontkit.default ?? fontkit
const FONTS = ['space-grotesk-latin.woff2', 'jetbrains-mono-latin.woff2'].map((f) =>
  create(readFileSync(join(WEB, 'app', 'fonts', f))),
)

/** Drawn by nothing: the word joiner that binds "pm-AMM" (lib/glue.ts), and line breaks. */
const INVISIBLE = new Set([0x2060, 0x0a, 0x0d, 0x09])

/** Server-drawn images set their own font (satori), never the page's: not walked. */
const NOT_PAGE_TEXT = /(opengraph|twitter|apple)-image\.tsx$|^app[\\/]icon|^app[\\/]api[\\/]/

/** Every user-reachable string in a source file, with its line. */
function strings(file: string): { text: string; line: number }[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const out: { text: string; line: number }[] = []
  const add = (node: ts.Node, text: string) =>
    out.push({ text, line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1 })
  const visit = (node: ts.Node) => {
    // An import path or a module name is not text anyone reads.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text)
    else if (ts.isTemplateExpression(node)) {
      add(node, node.head.text)
      for (const span of node.templateSpans) add(span, span.literal.text)
    } else if (ts.isJsxText(node)) add(node, node.text)
    ts.forEachChild(node, visit)
  }
  visit(src)
  return out
}

const sources = ['app', 'components', 'lib']
  .flatMap((dir) =>
    readdirSync(join(WEB, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => join(dir, f)),
  )
  .filter((f) => !NOT_PAGE_TEXT.test(f))

describe('every character the UI sets is in the self-hosted fonts (§8.3)', () => {
  it('reads the fonts: latin is in, the old symbols are out', () => {
    for (const font of FONTS) {
      for (const c of '·×–—…') expect(font.hasGlyphForCodePoint(c.codePointAt(0))).toBe(true)
      for (const c of '◆▲→●★☆✕▸↗▾━┅√✓✗') {
        expect(font.hasGlyphForCodePoint(c.codePointAt(0)), c).toBe(false)
      }
    }
  })

  it('finds no string in app, components or lib with a character outside both fonts', () => {
    expect(sources.length).toBeGreaterThan(150)
    const misses: string[] = []
    for (const file of sources) {
      for (const { text, line } of strings(join(WEB, file))) {
        for (const ch of text) {
          const cp = ch.codePointAt(0) as number
          if (INVISIBLE.has(cp)) continue
          if (FONTS.every((f) => f.hasGlyphForCodePoint(cp))) continue
          misses.push(
            `${relative(WEB, join(WEB, file))}:${line} U+${cp.toString(16).padStart(4, '0')} ${ch}`,
          )
        }
      }
    }
    expect(misses).toEqual([])
    // Parses every source file: seconds on a busy CI runner, so it gets its own time.
  }, 30_000)
})

describe('the glyph sprite (public/glyphs.svg)', () => {
  const sprite = readFileSync(join(WEB, 'public', 'glyphs.svg'), 'utf8')
  const names = [
    ...readFileSync(join(WEB, 'components', 'glyph.tsx'), 'utf8').matchAll(/\| '([\w-]+)'/g),
  ].map((m) => m[1] as GlyphName)

  it('holds one 16-unit symbol for every name the component takes, painted in currentColor', () => {
    expect(names.length).toBeGreaterThanOrEqual(15)
    for (const name of names) {
      const symbol = new RegExp(`<symbol id="${name}" viewBox="0 0 16 16">(.*?)</symbol>`).exec(
        sprite,
      )
      expect(symbol, name).not.toBeNull()
      expect(symbol?.[1], name).toContain('currentColor')
    }
    expect([...sprite.matchAll(/<symbol id="/g)]).toHaveLength(names.length)
  })

  it('strokes 1.5 units, carries no script, link or colour of its own', () => {
    expect(sprite).not.toMatch(/<script|href=|on\w+=|#[0-9a-f]{3,6}\b/i)
    for (const w of sprite.matchAll(/stroke-width="([\d.]+)"/g)) expect(w[1]).toBe('1.5')
  })
})
