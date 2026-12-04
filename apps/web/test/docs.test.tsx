// /docs (app/docs/page.tsx, lib/docs.ts): every list it shows is held to the code it describes, so
// the page cannot name a route the API lacks, a code with the wrong status, a tool the MCP server
// does not register, or a command, a cap or an example the agent guide does not hold.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { STATUS_BY_CODE } from '@horagon/api'
import { HORAGON_ERROR_CODES, HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import docsImage from '../app/docs/opengraph-image'
import DocsPage from '../app/docs/page'
import * as docsTwitter from '../app/docs/twitter-image'
import { DOCS_LINES, DocsPoster } from '../components/og/posters'
import { FOOTER_PAGES, SiteFooter } from '../components/site-footer'
import {
  AGENT_CEILINGS,
  AGENT_STEPS,
  DOCS_SECTIONS,
  ERROR_EXAMPLE,
  EXAMPLE_OPEN_BPS,
  errorRows,
  GAMES_EXAMPLE,
  MCP_CONNECT,
  MCP_TOOLS,
  READ_ROUTES,
  STRATEGY_EXAMPLE,
  TRADE_ROUTES,
  VERIFY_EXAMPLE,
} from '../lib/docs'

const ROOT = join(import.meta.dirname, '..', '..', '..')
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8')

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

describe('/docs holds to its sources', () => {
  it('names only routes the API registers, with their method', () => {
    const app = read('packages', 'api', 'src', 'app.ts')
    for (const r of [...READ_ROUTES, ...TRADE_ROUTES]) {
      expect(app, `${r.method} ${r.path}`).toContain(
        `method: '${r.method.toLowerCase()}',\n      path: '${r.path}',`,
      )
    }
  })

  it('lists every error code once, with the API status and the SDK hint, its id the type fragment', () => {
    const rows = errorRows(STATUS_BY_CODE)
    expect(rows.map((r) => r.code).sort()).toEqual([...HORAGON_ERROR_CODES].sort())
    for (const r of rows) {
      expect(r.status).toBe(STATUS_BY_CODE[r.code])
      expect(r.id).toBe(r.code.toLowerCase())
    }
    expect(rows.map((r) => r.status)).toEqual([...rows.map((r) => r.status)].sort((a, b) => a - b))
  })

  it('names the MCP server’s tools, all of them, in its order', () => {
    const server = read('packages', 'mcp', 'src', 'server.ts')
    const registered = [...server.matchAll(/registerTool\(\s*'([a-z_]+)'/g)].map((m) => m[1])
    expect(MCP_TOOLS.map((t) => t.name)).toEqual(registered)
    const readme = read('packages', 'mcp', 'README.md')
    for (const line of MCP_CONNECT.split('\n').slice(0, 3)) expect(readme).toContain(line)
  })

  it('shows the agent guide’s own strategy, commands and the kit’s ceilings', () => {
    const guide = read('docs', 'agents.md')
    expect(guide).toContain(STRATEGY_EXAMPLE)
    for (const s of AGENT_STEPS) expect(guide).toContain(s.command)
    expect(read('packages', 'agent-kit', 'src', 'config.ts')).toContain(
      `CEILINGS = { perSwap: ${AGENT_CEILINGS.perSwap}, perGame: 2_000, swapsPerGame: ${AGENT_CEILINGS.swapsPerGame} }`,
    )
    expect(AGENT_CEILINGS.perGame).toBe(2000)
  })

  it('keeps its examples whole: the game answer parses, and names the market the page checks', () => {
    const answer = JSON.parse(GAMES_EXAMPLE.answer)
    const [market] = answer.games[0].markets
    expect(market.pubkey).toBe(VERIFY_EXAMPLE.market)
    expect(market.initialPriceBps).toBe(EXAMPLE_OPEN_BPS)
    expect(ERROR_EXAMPLE.command).toContain(VERIFY_EXAMPLE.market)
    const problem = JSON.parse(ERROR_EXAMPLE.answer.slice(ERROR_EXAMPLE.answer.indexOf('{')))
    expect(problem.type).toBe('https://www.horagon.xyz/docs/errors#market_closed')
    expect(problem.status).toBe(STATUS_BY_CODE.MARKET_CLOSED)
  })
})

describe('the page', () => {
  const html = renderToStaticMarkup(<DocsPage />)
  const t = text(html)

  it('gives every section and every error code an id a link can name', () => {
    for (const s of DOCS_SECTIONS) {
      expect(html).toContain(`id="${s.id}"`)
      expect(html).toContain(`href="#${s.id}"`)
    }
    for (const code of HORAGON_ERROR_CODES) expect(html).toContain(`id="${code.toLowerCase()}"`)
  })

  it('draws the numbers from their sources', () => {
    expect(t).toContain('That market opened at 87.96%')
    expect(t).toContain('at most 100 mUSDC a swap, 2,000 and 60 swaps a game')
    expect(t).toContain(HORAGON_PROGRAM_ID.toBase58())
    expect(t).toContain(PM_AMM_PROGRAM_ID.toBase58())
    expect(html).toContain(`href="/verify/${VERIFY_EXAMPLE.market}"`)
  })

  it('wraps each code block in its box, and says no word it should not', () => {
    expect(html.match(/<pre class="[^"]*whitespace-pre-wrap/g)?.length).toBe(
      html.match(/<pre/g)?.length,
    )
    expect(t).not.toMatch(/!|\bbet\b|\bodds\b|\bwager/i)
  })
})

describe('the footer', () => {
  it('links the pages a visitor reaches from no game, /docs last', () => {
    const html = renderToStaticMarkup(<SiteFooter />)
    for (const p of FOOTER_PAGES) expect(html).toContain(`href="${p.href}"`)
    expect(FOOTER_PAGES.at(-1)?.href).toBe('/docs')
    expect(html.match(/<li/g)?.length).toBe(5)
  })
})

describe('the share card', () => {
  it('says the claim, names what to call, and ends on the play-money line', async () => {
    const html = renderToStaticMarkup(<DocsPoster host="horagon.xyz" />)
    const t = text(html)
    expect(t).toContain('Build on Horagon.')
    for (const [method, path] of DOCS_LINES) expect(t).toContain(`${method} ${path}`)
    expect(html).toContain(PLAY_MONEY_NOTICE)
    const res = (await docsImage()) as Response
    const bytes = new Uint8Array(await res.arrayBuffer())
    const view = new DataView(bytes.buffer, bytes.byteOffset)
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630])
    expect(docsTwitter.default).toBe(docsImage)
  })
})
