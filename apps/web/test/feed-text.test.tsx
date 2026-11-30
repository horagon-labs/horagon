// FeedText (first screen v2 §4, S10): every value from outside Horagon is shown through one
// component that strips controls and bidi overrides, cuts at `max` graphemes, isolates the
// direction in <bdi> and speaks in the machine voice. The lint at the end walks every component
// and page: a feed field rendered as a JSX child outside FeedText or feedText() fails it.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { FeedText, feedText, Matchup } from '../components/feed-text'

const WEB = join(import.meta.dirname, '..')
const ch = (cp: number) => String.fromCodePoint(cp)

describe('feedText', () => {
  it('strips C0 and C1 controls, DEL and every bidi embedding, override and isolate', () => {
    const dirty = [0x00, 0x09, 0x0a, 0x1b, 0x7f, 0x85, 0x9f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e]
      .concat([0x2066, 0x2067, 0x2068, 0x2069])
      .map(ch)
      .join('ATL')
    expect(feedText(dirty)).toBe('ATL'.repeat(15))
    // A right-to-left override cannot turn "BOS" into "SOB" on screen.
    expect(feedText(`${ch(0x202e)}BOS`)).toBe('BOS')
  })

  it('cuts at max graphemes, the "…" included, and leaves a short value whole', () => {
    expect(feedText('BOSTON CELTICS', 6)).toBe('BOSTO…')
    expect([...feedText('BOSTON CELTICS', 6)]).toHaveLength(6)
    expect(feedText('BOS', 6)).toBe('BOS')
    expect(feedText('BOSTON', 6)).toBe('BOSTON')
    expect(feedText(113)).toBe('113')
  })

  it('counts a flag or a family emoji as one grapheme, never cutting inside it', () => {
    const flag = `${ch(0x1f1fa)}${ch(0x1f1f8)}`
    const family = [0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467].map(ch).join('')
    expect(feedText(`${flag}${family}${flag}`, 3)).toBe(`${flag}${family}${flag}`)
    expect(feedText(`${flag}${family}${flag}x`, 3)).toBe(`${flag}${family}…`)
  })
})

describe('<FeedText>', () => {
  it('renders a text node in <bdi>, in the machine voice, never HTML and never a link', () => {
    const html = renderToStaticMarkup(<FeedText value={'<a href="x">ATL</a>'} max={80} />)
    expect(html).toBe('<bdi class="ledger ">&lt;a href=&quot;x&quot;&gt;ATL&lt;/a&gt;</bdi>')
    expect(renderToStaticMarkup(<FeedText value="BOS" className="text-ink" />)).toBe(
      '<bdi class="ledger text-ink">BOS</bdi>',
    )
  })

  it('binds a matchup with no-break spaces and cuts each code on its own', () => {
    const html = renderToStaticMarkup(<Matchup away="ATL" home={`${ch(0x202e)}BOSTON CELTICS`} />)
    expect(html).toBe(`<bdi class="ledger ">ATL${ch(0xa0)}@${ch(0xa0)}BOSTO…</bdi>`)
  })
})

// --- The lint ---------------------------------------------------------------------------------

/**
 * The score feed's fields, by property name. A check's `reason` is Horagon's own copy
 * (lib/trade-form.ts); the RPC error and the RPC host on /verify are asserted on their own below.
 */
const FEED_FIELDS = new Set(['home', 'away', 'homeScore', 'awayScore'])
/** Calls that clean a value: what they wrap is shown safely. */
const CLEANERS = new Set(['feedText', 'FeedText', 'Matchup'])

/** Every .tsx under a folder. */
function tsxFiles(dir: string): string[] {
  return readdirSync(join(WEB, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => join(WEB, dir, f))
}

/** True when `node` sits inside a FeedText/Matchup element or a feedText() call. */
function cleaned(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CLEANERS.has(n.expression.text))
      return true
    if (
      (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) &&
      ts.isIdentifier(n.tagName) &&
      CLEANERS.has(n.tagName.text)
    )
      return true
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) return false
  }
  return false
}

/** A feed field read in a JSX child: `{g.home}`, `{`${g.away} @ ${g.home}`}`, `{g.homeScore ?? '–'}`. */
function lint(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const hits: string[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      const scan = (n: ts.Node) => {
        if (
          ts.isPropertyAccessExpression(n) &&
          FEED_FIELDS.has(n.name.text) &&
          !cleaned(n) &&
          // A side named 'home' or 'away' compared, not shown: `side === 'home'`.
          !ts.isBinaryExpression(n.parent)
        ) {
          const { line } = source.getLineAndCharacterOfPosition(n.getStart())
          hits.push(`${relative(WEB, file)}:${line + 1} ${n.getText()}`)
        }
        // A nested element is checked on its own.
        if (!ts.isJsxElement(n) && !ts.isJsxSelfClosingElement(n)) ts.forEachChild(n, scan)
      }
      scan(node.expression)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return hits
}

describe('the FeedText lint (§4)', () => {
  const files = [...tsxFiles('components'), ...tsxFiles('app')]

  it('walks every component and page', () => {
    expect(files.length).toBeGreaterThan(60)
  })

  it('catches a raw feed field, and passes one shown through FeedText or feedText()', () => {
    const probe = (code: string) => {
      const s = ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true)
      let n = 0
      const v = (node: ts.Node) => {
        if (
          ts.isPropertyAccessExpression(node) &&
          FEED_FIELDS.has(node.name.text) &&
          !cleaned(node)
        )
          n += 1
        ts.forEachChild(node, v)
      }
      v(s)
      return n
    }
    expect(probe('const a = <p>{g.home}</p>')).toBe(1)
    expect(probe('const a = <p><FeedText value={g.home} /></p>')).toBe(0)
    expect(probe('const a = <p>{feedText(g.away, 6)} wins</p>')).toBe(0)
  })

  it('finds no feed field rendered outside FeedText', () => {
    expect(files.flatMap(lint)).toEqual([])
  })
})

describe('/verify shows what the viewer and the RPC supply through FeedText (§4)', () => {
  const src = readFileSync(join(WEB, 'components', 'verify-run.tsx'), 'utf8')

  it('names the RPC host the viewer typed, and the RPC error, as feed text', () => {
    expect(src).toContain('<FeedText value={rpcHost(ranAt)} max={60} />')
    // The printed sheet's status line names it too, as feed text (S11b).
    expect(src).toContain('<FeedText value={printed.host} max={60} />')
    expect(src).toContain('<FeedText value={rpcError} max={160} />')
    // Never raw: the error and the host appear nowhere else as a JSX child.
    expect(src).not.toMatch(/(?<!=)\{rpcError\}/)
    expect(src).not.toMatch(/(?<!=)\{(endpoint|ranAt)\}/)
  })

  it('shows every value a check read (evidence labels, URLs, hashes) as feed text', () => {
    expect(src).toContain('<FeedText value={v.value} max={600} />')
    expect(src).not.toMatch(/(?<!=)\{v\.value\}/)
  })
})

describe('the source holds no hidden direction', () => {
  it('has no raw bidi embedding, override or isolate in any web source file (escapes only)', () => {
    const hidden = /[\u202a-\u202e\u2066-\u2069]/u
    const found: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) {
          if (!['node_modules', '.next', 'coverage', '.out', 'runs'].includes(e.name)) walk(p)
        } else if (/\.(tsx?|mjs|css|md|json)$/.test(e.name)) {
          readFileSync(p, 'utf8')
            .split('\n')
            .forEach((line, i) => {
              if (hidden.test(line)) found.push(`${relative(WEB, p)}:${i + 1}`)
            })
        }
      }
    }
    for (const d of ['app', 'components', 'lib', 'content', 'scripts', 'test']) walk(join(WEB, d))
    expect(found.length === 0 ? [] : found).toEqual([])
  })
})
