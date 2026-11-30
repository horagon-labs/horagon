// Glue (first screen v2 §4, skill §6.2): the compounds that must never break across a line, in
// one list (lib/glue.ts). Every heading, button, summary, label and legend the pages render is
// already glued: glue() changes nothing in it. And no message carries a broken escape: a " "
// typed into JSX text, or a string holding the backslash itself, shows six characters on screen.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { type Night, type NightGame, NightSchema } from '@horagon/sdk'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import LimitsPage from '../app/limits/page'
import { boardGlyphs } from '../components/board-glyphs'
import { BoardView } from '../components/chrono/board-view'
import { Gallery } from '../components/chrono/gallery'
import { HowItWorks } from '../components/chrono/hero'
import { CostLine, HeroHead } from '../components/first-screen'
import { ProofLine } from '../components/proof-line'
import { ProofRail } from '../components/proof-rail'
import { SiteFooter } from '../components/site-footer'
import { StoryCard } from '../components/story-card'
import { evening, NOW, portfolio, position } from '../lib/chrono/fixtures'
import { GLUE_RULES, glue, NBSP, WORD_JOINER } from '../lib/glue'
import { latestStory, peekRecord } from '../lib/server/api'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('../lib/server/api', () => ({ peekRecord: vi.fn(), latestStory: vi.fn() }))

const WEB = join(import.meta.dirname, '..')
const ROOT = join(WEB, '..', '..')
const REAL = NightSchema.parse(
  JSON.parse(
    readFileSync(join(ROOT, 'tests', 'fixtures', 'nights', '2026-11-25.night.json'), 'utf8'),
  ),
) as Night
const MIN_OKC = REAL.games.find((g) => g.id === 'nba-401909320') as NightGame

describe('glue()', () => {
  it('binds each compound of the list, and gluing twice changes nothing', () => {
    const cases: [string, string][] = [
      ['ATL @ BOS', `ATL${NBSP}@${NBSP}BOS`],
      ['tip-off 7:30 PM ET', `tip-off 7:30${NBSP}PM${NBSP}ET`],
      ['Q4 2:37 left', `Q4${NBSP}2:37 left`],
      ['Get 1,000 play mUSDC', `Get 1,000${NBSP}play${NBSP}mUSDC`],
      ['on Solana devnet', `on Solana${NBSP}devnet`],
      ['Hold to call ATL', `Hold${NBSP}to${NBSP}call${NBSP}ATL`],
      ['7 of 7 checks', `7${NBSP}of${NBSP}7 checks`],
      ['6× faster', `6×${NBSP}faster`],
      ['one pm-AMM pool', `one pm-${WORD_JOINER}AMM pool`],
    ]
    for (const [raw, glued] of cases) {
      expect(glue(raw), raw).toBe(glued)
      expect(glue(glued), raw).toBe(glued)
    }
    expect(GLUE_RULES.every((r) => r.match.global)).toBe(true)
    expect(glue('horagon:bot moves the price')).toBe('horagon:bot moves the price')
  })
})

/** The text of every heading, button, summary, label, legend and term in `html`. */
function shortText(html: string): string[] {
  const out: string[] = []
  for (const m of html.matchAll(
    /<(h[1-3]|button|summary|label|legend|dt)\b[^>]*>([\s\S]*?)<\/\1>/g,
  )) {
    const t = (m[2] as string)
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .trim()
    if (t) out.push(t)
  }
  return out
}

describe('every short label the pages render is glued (§4)', () => {
  it('holds for the faces, the board, the story, the proof line, the footer and /limits', async () => {
    vi.mocked(peekRecord).mockReturnValue({ markets: 14, final: 12 })
    vi.mocked(latestStory).mockResolvedValue({ told: null, story: { night: REAL, game: MIN_OKC } })
    const noop = () => {}
    const pages = [
      renderToStaticMarkup(<Gallery />),
      renderToStaticMarkup(
        <BoardView
          glyphs={boardGlyphs()}
          games={evening()}
          portfolio={portfolio([position()])}
          now={NOW}
          health={{ stale: false, error: undefined }}
          follows={['CLE']}
          onToggleFollow={noop}
          selectedId={null}
          onSelect={noop}
          hoverId={null}
          onHover={noop}
        />,
      ),
      renderToStaticMarkup(<StoryCard story={{ night: REAL, game: MIN_OKC }} now={NOW} />),
      // The first screen's own words (first screen v2 S9) in every tense.
      ...(['rest', 'later', 'preopen', 'live', 'after'] as const).map((state) =>
        renderToStaticMarkup(<HeroHead state={state} />),
      ),
      renderToStaticMarkup(<CostLine />),
      renderToStaticMarkup(<HowItWorks />),
      renderToStaticMarkup(<ProofRail />),
      renderToStaticMarkup(<ProofLine record={{ markets: 14, final: 12 }} />),
      renderToStaticMarkup(<SiteFooter />),
      renderToStaticMarkup(await LimitsPage()),
    ]
    const labels = pages.flatMap(shortText)
    expect(labels.length).toBeGreaterThan(40)
    const unglued = labels.filter((t) => glue(t) !== t)
    expect(unglued).toEqual([])
  })
})

describe('no broken escape in a message (§4)', () => {
  const files = ['app', 'components', 'lib'].flatMap((dir) =>
    readdirSync(join(WEB, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => join(WEB, dir, f)),
  )

  it('types no "\\u00a0" into JSX text and holds no backslash escape as text in a string', () => {
    const broken: string[] = []
    for (const file of files) {
      const src = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      )
      const visit = (node: ts.Node) => {
        // A RegExp source is code, not a message: its escapes are meant (components/feed-text.tsx).
        const pattern =
          node.parent !== undefined &&
          ts.isNewExpression(node.parent) &&
          ts.isIdentifier(node.parent.expression) &&
          node.parent.expression.text === 'RegExp'
        const text = pattern
          ? null
          : ts.isJsxText(node)
            ? node.text
            : ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
              ? node.text
              : ts.isTemplateExpression(node)
                ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('')
                : null
        // A cooked string holding " " as six characters, or the bare "00a0" a lost
        // backslash leaves behind, next to a letter or a digit.
        if (text !== null && /\\u[0-9a-f]{4}|(?<![\w\\])u?00a0(?![\w])/i.test(text)) {
          const { line } = src.getLineAndCharacterOfPosition(node.getStart())
          broken.push(`${relative(WEB, file)}:${line + 1}`)
        }
        ts.forEachChild(node, visit)
      }
      visit(src)
    }
    expect(broken).toEqual([])
    // Parses every source file: seconds on a busy CI runner, so it gets its own time.
  }, 30_000)
})
