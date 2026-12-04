// /docs: build on Horagon. One page, server only and static: the API v1 routes with a real call and
// its real answer, the error codes (an API error's `type` is /docs/errors#<code>, which lands on
// this page's row of that code), the MCP server's tools, the agent kit start to finish, and how to
// check a result from the chain alone. Every list comes from lib/docs.ts, which a test holds to the
// code it describes; the counts and the program ids are imported, never typed.
import { STATUS_BY_CODE } from '@horagon/api'
import { HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { LongId } from '../../components/long-id'
import {
  AGENT_CEILINGS,
  AGENT_STEPS,
  API_BASE,
  DOCS_SECTIONS,
  type DocsSectionId,
  ERROR_EXAMPLE,
  EXAMPLE_OPEN_BPS,
  errorRows,
  GAMES_EXAMPLE,
  MCP_CONNECT,
  MCP_TOOLS,
  READ_ROUTES,
  type Route,
  STRATEGY_EXAMPLE,
  TRADE_ROUTES,
  VERIFY_EXAMPLE,
} from '../../lib/docs'
import { explorerAddress } from '../../lib/format'
import { CHECK_SENTENCES, REPO } from '../../lib/limits'
import { fullTitle, SITE_NAME } from '../../lib/meta'

const DESCRIPTION =
  "Horagon's public API, its error codes, an MCP server for AI assistants and a kit for your own trading agent. Every result checks from the chain alone."
const SHARED = { title: fullTitle('Docs'), description: DESCRIPTION }

// The share image is this folder's own (opengraph-image.tsx, twitter-image.tsx).
export const metadata: Metadata = {
  title: 'Docs',
  description: DESCRIPTION,
  openGraph: { ...SHARED, type: 'website', siteName: SITE_NAME },
  twitter: { ...SHARED, card: 'summary_large_image' },
}

const LINK = 'text-ink underline underline-offset-4'
const BLOB = `${REPO}/blob/main`

function Section({ id, children }: { id: DocsSectionId; children: ReactNode }) {
  const i = DOCS_SECTIONS.findIndex((s) => s.id === id)
  return (
    <section
      aria-labelledby={`${id}-title`}
      id={id}
      className="scroll-mt-16 space-y-5 border-t border-rule pt-8"
    >
      <div className="space-y-1">
        <p aria-hidden="true" className="ledger text-12 text-ash-400">
          {String(i + 1).padStart(2, '0')}
        </p>
        <h2 id={`${id}-title`} className="text-title font-medium text-ink">
          {DOCS_SECTIONS[i]?.title}
        </h2>
      </div>
      {children}
    </section>
  )
}

/**
 * A block of code or of an answer: mono, kept as typed. A long line wraps inside its box rather
 * than scroll it sideways, so a phone reads all of it with no focus or swipe (WCAG 1.4.10).
 */
function Code({ label, children }: { label: string; children: string }) {
  return (
    <figure className="space-y-2">
      <figcaption className="text-12 text-ink-muted">{label}</figcaption>
      <pre className="ledger whitespace-pre-wrap rounded-card border border-rule-faint bg-surface-sunk p-4 text-13 leading-6 text-ink [overflow-wrap:anywhere]">
        <code>{children}</code>
      </pre>
    </figure>
  )
}

function Routes({
  title,
  routes,
  note,
}: {
  title: string
  routes: readonly Route[]
  note: string
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="text-15 font-semibold text-ink">{title}</h3>
        <p className="text-13 text-ink-muted">{note}</p>
      </div>
      <ul className="divide-y divide-rule-faint border-y border-rule-faint" data-routes>
        {routes.map((r) => (
          <li
            key={`${r.method} ${r.path}`}
            className="grid gap-1 py-3 sm:grid-cols-[3.5rem_1fr]"
            data-route={`${r.method} ${r.path}`}
          >
            <span className="ledger text-12 leading-6 text-ash-400">{r.method}</span>
            <span className="min-w-0 space-y-1">
              <span className="ledger block break-words text-15 text-ink">
                {r.path}
                {r.takes && <span className="text-ink-muted"> {r.takes}</span>}
              </span>
              <span className="block text-13 text-ink-muted">{r.what}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const TRADE_FLOW = [
  ['GET /quote', 'See what it would fill at.'],
  ['POST /tx/trade', 'Get the transaction, unsigned.'],
  ['Your wallet', 'Signs it. No key ever reaches us.'],
  ['POST /tx/submit', 'Send it, then follow GET /tx/{signature}.'],
] as const

export default function DocsPage() {
  const errors = errorRows(STATUS_BY_CODE)
  const checks = Object.keys(CHECK_SENTENCES).length
  return (
    <article className="mx-auto max-w-3xl space-y-10 py-4" data-docs>
      <header className="space-y-4">
        <p className="ledger text-12 uppercase tracking-[0.3em] text-ink-muted">Docs</p>
        <h1 className="text-display font-medium text-ink">Build on Horagon.</h1>
        <p className="text-lead text-ink-muted">
          Every number on this site comes from one public API, and every result can be checked from
          the chain alone. Read the games, build a trade your own wallet signs, give an AI assistant
          the tools, or put your own agent on the court.
        </p>
        <p className="ledger text-12 text-ink-muted">
          Solana devnet · play money (mUSDC) · no key, no sign-up
        </p>
      </header>

      <nav aria-label="On this page" className="rounded-card border border-rule-faint p-4">
        <ol className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {DOCS_SECTIONS.map((s, i) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="flex min-h-11 items-center gap-3 text-15 text-ink hover:underline hover:underline-offset-4"
              >
                <span className="ledger text-12 text-ash-400">
                  {String(i + 1).padStart(2, '0')}
                </span>
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <Section id="start">
        <p className="text-body text-ink">
          The API lives at <span className="ledger break-all">{API_BASE}</span>. It answers JSON to
          anyone, from any origin: no key, no sign-up, no cookie.
        </p>
        <Code label="Ask for a night's games">{GAMES_EXAMPLE.command}</Code>
        <Code label="Its answer for the ET night of Dec 3, 2026, trimmed">
          {GAMES_EXAMPLE.answer}
        </Code>
        <p className="text-body text-ink-muted">
          The price is the chance the home team wins: YES is the home team. That market opened at{' '}
          <span className="ledger">{(EXAMPLE_OPEN_BPS / 100).toFixed(2)}%</span> (
          <span className="ledger">initialPriceBps</span>, written on chain before tip-off) and
          resolved <span className="ledger">yes</span>.
        </p>
      </Section>

      <Section id="routes">
        <Routes
          title="Read"
          routes={READ_ROUTES}
          note={`GET only. Every path starts with ${API_BASE.replace('https://', '')}.`}
        />
        <Routes
          title="Trade"
          routes={TRADE_ROUTES}
          note="The API builds the transaction; only your wallet signs it."
        />
        <div className="space-y-3">
          <h3 className="text-15 font-semibold text-ink">A trade, start to finish</h3>
          <ol className="grid gap-3 sm:grid-cols-4" data-trade-flow>
            {TRADE_FLOW.map(([step, what], i) => (
              <li
                key={step}
                className="space-y-1 rounded-card border border-rule-faint bg-surface-raised p-3"
              >
                <span className="ledger block text-12 text-ash-400">{i + 1}</span>
                <span className="ledger block text-13 text-ink">{step}</span>
                <span className="block text-13 text-ink-muted">{what}</span>
              </li>
            ))}
          </ol>
        </div>
      </Section>

      <Section id="errors">
        <p className="text-body text-ink">
          Every error is an RFC 9457 problem (
          <span className="ledger">application/problem+json</span>) with a{' '}
          <span className="ledger">code</span>, a <span className="ledger">detail</span> and a{' '}
          <span className="ledger">hint</span> that says what to do next. Its{' '}
          <span className="ledger">type</span> links to the code&apos;s row below.
        </p>
        <Code label="A quote on that market after its result">{ERROR_EXAMPLE.command}</Code>
        <Code label="Its answer, Dec 4, 2026">{ERROR_EXAMPLE.answer}</Code>
        <dl className="divide-y divide-rule-faint border-y border-rule-faint" data-error-codes>
          {errors.map((e) => (
            <div
              key={e.code}
              id={e.id}
              className="-mx-3 scroll-mt-16 space-y-1 rounded-card px-3 py-3 target:bg-surface-raised"
            >
              <dt className="ledger flex gap-3 text-15 text-ink">
                <span className="text-ash-400">{e.status}</span>
                {e.code}
              </dt>
              <dd className="text-13 text-ink">{e.means}</dd>
              <dd className="text-13 text-ink-muted">{e.hint}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="mcp">
        <p className="text-body text-ink">
          The Horagon MCP server gives an assistant such as Claude the same reads as this site, and
          a check of any result from the chain. It prepares a trade for you to read; it sends one
          only when you allow it, and only after you say so.
        </p>
        <ul className="divide-y divide-rule-faint border-y border-rule-faint" data-mcp-tools>
          {MCP_TOOLS.map((t) => (
            <li key={t.name} className="grid gap-1 py-3 sm:grid-cols-[12rem_1fr]">
              <span className="ledger text-13 text-ink">{t.name}</span>
              <span className="text-13 text-ink-muted">{t.what}</span>
            </li>
          ))}
        </ul>
        <Code label="Add it to Claude Code, from a clone">{MCP_CONNECT}</Code>
        <p className="text-13 text-ink-muted">
          It reads <span className="ledger">{API_BASE}</span> and the public devnet RPC by default,
          and refuses an RPC that names mainnet. Claude Desktop, the variables and a skill that
          teaches the assistant to verify before it answers:{' '}
          <a href={`${BLOB}/packages/mcp/README.md`} className={LINK}>
            packages/mcp
          </a>{' '}
          and{' '}
          <a href={`${BLOB}/skills/horagon/SKILL.md`} className={LINK}>
            skills/horagon
          </a>
          .
        </p>
      </Section>

      <Section id="agents">
        <p className="text-body text-ink">
          Write a strategy in about 15 lines of TypeScript, replay it on recorded games, watch it
          decide in a dry run, then let it trade an NBA night&apos;s live markets from a key of your
          own.
        </p>
        <Code label="packages/agent-kit/examples/my-agent.ts">{STRATEGY_EXAMPLE}</Code>
        <ol className="space-y-4" data-agent-steps>
          {AGENT_STEPS.map((s, i) => (
            <li key={s.command} className="flex gap-3">
              <span className="ledger pt-0.5 text-12 text-ash-400">{i + 1}</span>
              <span className="min-w-0 space-y-1">
                <span className="ledger block break-words text-13 text-ink">{s.command}</span>
                <span className="block text-13 text-ink-muted">{s.what}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="text-body text-ink-muted" data-agent-caps>
          Buys only, at most <span className="ledger">{AGENT_CEILINGS.perSwap}</span> mUSDC a swap,{' '}
          <span className="ledger">{AGENT_CEILINGS.perGame.toLocaleString('en-US')}</span> and{' '}
          <span className="ledger">{AGENT_CEILINGS.swapsPerGame}</span> swaps a game, the same
          ceilings as our own bot. Every swap carries a <span className="ledger">horagon:bot</span>{' '}
          memo, so an agent is never counted as a fan, and{' '}
          <span className="ledger">agent:&lt;name&gt;</span>, so{' '}
          <Link href="/agent" className={LINK}>
            /agent
          </Link>{' '}
          shows it by name.{' '}
          <a href={`${BLOB}/docs/agents.md`} className={LINK}>
            The whole guide
          </a>
          .
        </p>
      </Section>

      <Section id="verify">
        <p className="text-body text-ink">
          Each result page runs <span className="ledger">{checks}</span> checks in your own browser,
          against a Solana RPC you can choose: the account on chain, the evidence and its SHA-256,
          the score against the outcome, and the transactions that wrote it.
        </p>
        <p className="text-body">
          {/* A plain <a>: /verify loads as a new document, with its own CSP (R33). */}
          <a href={`/verify/${VERIFY_EXAMPLE.market}`} className={LINK}>
            Check {VERIFY_EXAMPLE.label}
          </a>
        </p>
        <div className="space-y-4">
          <LongId
            label="Horagon program (results)"
            value={HORAGON_PROGRAM_ID.toBase58()}
            href={explorerAddress(HORAGON_PROGRAM_ID.toBase58(), 'devnet')}
          />
          <LongId
            label="pm-AMM (the pools)"
            value={PM_AMM_PROGRAM_ID.toBase58()}
            href={explorerAddress(PM_AMM_PROGRAM_ID.toBase58(), 'devnet')}
          />
        </div>
        <p className="text-body text-ink-muted">
          A check proves the chain holds this evidence from an allowed proposer. Where that stops,
          and what you still trust us for:{' '}
          <Link href="/limits" className={LINK}>
            Limits
          </Link>
          .
        </p>
      </Section>

      <p className="border-t border-rule pt-6 text-13 text-ink-muted">
        All of it is open source:{' '}
        <a href={REPO} className={LINK}>
          github.com/horagon-labs/horagon
        </a>
        .
      </p>
    </article>
  )
}
