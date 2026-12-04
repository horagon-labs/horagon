// /limits (first screen v2 §5.2): what we keep, and what we cannot vouch for. Server only, with no
// client module of its own: the proof line's "limits" link lands here, and every error box links
// to #errors by code. Each fact names its source. The counts are the proof line's (peekRecord, never
// awaited); the bot's facts and the results to check come from the night `/` tells.
import { HORAGON_PROGRAM_ID, PM_AMM_PROGRAM_ID } from '@horagon/sdk'
import type { Metadata } from 'next'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { FeedText } from '../../components/feed-text'
import { LongId } from '../../components/long-id'
import { explorerAddress } from '../../lib/format'
import {
  botFacts,
  CHECK_ERRORS,
  CHECK_SENTENCES,
  etDateLabel,
  gapWords,
  LIMITS_TITLE,
  proposingSentences,
  SOURCES,
  type Source,
} from '../../lib/limits'
import { fullTitle, SITE_NAME } from '../../lib/meta'
import { latestStory, peekRecord } from '../../lib/server/api'
import { LAST_NIGHT_DAYS } from '../../lib/server/last-night'

const DESCRIPTION =
  'What you can check on chain yourself, where our guarantee stops, and what each check error means.'
const SHARED = { title: fullTitle('Limits'), description: DESCRIPTION }

// The share image is this folder's own (opengraph-image.tsx, twitter-image.tsx).
export const metadata: Metadata = {
  title: 'Limits',
  description: DESCRIPTION,
  openGraph: { ...SHARED, type: 'website', siteName: SITE_NAME },
  twitter: { ...SHARED, card: 'summary_large_image' },
}

const LINK = 'text-ink underline underline-offset-4'
const ROW_LINK = `${LINK} inline-flex min-h-11 items-center gap-2`

function Cite({ source }: { source: Source }) {
  return (
    <p className="ledger text-12 text-ink-muted" data-source>
      Source:{' '}
      {source.href ? (
        <a
          href={source.href}
          className={LINK}
          {...(source.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}
        >
          {source.label}
        </a>
      ) : (
        source.label
      )}
    </p>
  )
}

/** One fact: a plain sentence (or more), then where it comes from. */
function Fact({ source, children }: { source: Source; children: ReactNode }) {
  return (
    <li className="space-y-1 border-t border-rule-faint pt-3" data-fact>
      <div className="text-body text-ink">{children}</div>
      <Cite source={source} />
    </li>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className="scroll-mt-16 space-y-4">
      <h2 id={`${id}-title`} className="text-title font-medium text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export default async function LimitsPage() {
  await connection()
  const record = peekRecord()
  const { told, story, unknown } = await latestStory()
  const bot = story ? botFacts(story.night) : null
  const checks = Object.entries(CHECK_SENTENCES)
  const nightSource = bot ? SOURCES.nights(bot.date) : SOURCES.agent
  const on = bot ? ` on the ET night of ${etDateLabel(bot.date)}` : ''
  return (
    <article className="mx-auto max-w-3xl space-y-12 py-4" data-limits>
      <header className="space-y-3">
        <h1 className="text-display font-medium text-ink">{LIMITS_TITLE}</h1>
        <p className="text-lead text-ink-muted">
          Every result Horagon records goes on chain with the hash of its evidence. This page says
          what you can check for yourself, and where that check stops.
        </p>
      </header>

      <Section id="keep" title="What you can check yourself">
        <ul className="space-y-4">
          {record && (
            <Fact source={SOURCES.record}>
              <p>
                <span className="ledger">
                  {plural(record.final, 'result', 'results')} final on chain
                </span>
                , each with its evidence hash.
              </p>
            </Fact>
          )}
          {record && (
            <Fact source={SOURCES.record}>
              <p>
                <span className="ledger">
                  {plural(record.markets, 'market', 'markets')} created
                </span>
                . A market counts from its creation, so the newest are not final yet.
              </p>
            </Fact>
          )}
          <Fact source={SOURCES.checks}>
            <p>
              Each result page runs {checks.length} checks in your own browser, against a Solana RPC
              you can choose:
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-muted" data-checks>
              {checks.map(([id, sentence]) => (
                <li key={id} data-check-id={id}>
                  {sentence}
                </li>
              ))}
            </ol>
          </Fact>
          <Fact source={SOURCES.programs}>
            <p className="mb-3">
              Both programs, in full, so you can match them character by character:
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
          </Fact>
        </ul>
      </Section>

      <Section id="limits" title="What we cannot vouch for">
        <ul className="space-y-4">
          <Fact source={SOURCES.legal}>
            <p>
              Horagon runs on Solana devnet with play money. It has no real value, and there are no
              prizes.
            </p>
          </Fact>
          <Fact source={SOURCES.keys}>
            <p>
              One person holds the admin, upgrade and only guardian keys, and the admin key can
              change the challenge window and the guardians.
            </p>
          </Fact>
          <Fact source={SOURCES.proposing}>
            <p data-proposing>{proposingSentences().join(' ')}</p>
          </Fact>
          <Fact source={SOURCES.practice}>
            <p>Practice results are proposed by the keeper from the recording.</p>
          </Fact>
          <Fact source={SOURCES.audit}>
            <p>The program is unaudited, and its bytecode is not verified.</p>
          </Fact>
          <Fact source={SOURCES.feed}>
            <p>The score feed is unofficial. Each result's evidence names its sources.</p>
          </Fact>
          <Fact source={SOURCES.checks}>
            <p>
              A result page proves the chain holds this evidence from an allowed proposer. It does
              not prove the score is right.
            </p>
          </Fact>
          <Fact source={nightSource}>
            <p>
              A market closes on our first read of the final, which trails the horn, and a decided
              game can trade until the halt lands.
              {bot?.haltGap && (
                <>
                  {' '}
                  On the ET night of {etDateLabel(bot.date)}, the longest wait from that read to the
                  halt was <span className="ledger">{gapWords(bot.haltGap.secs)}</span>, on{' '}
                  <FeedText value={bot.haltGap.matchup} max={12} />.
                </>
              )}
            </p>
          </Fact>
          <Fact source={nightSource}>
            <p data-bot-swaps>
              Until fans trade, our disclosed bot (horagon:bot) moves the price
              {bot ? (
                <>
                  : <span className="ledger">{plural(bot.agentSwaps, 'swap', 'swaps')}</span> of{' '}
                  <span className="ledger">{bot.allSwaps}</span>
                  {on} were its own
                  {bot.fleetSwaps > 0 ? (
                    <>
                      ; Horagon&apos;s fleet agents made{' '}
                      <span className="ledger">{bot.fleetSwaps}</span>.
                    </>
                  ) : (
                    '.'
                  )}
                </>
              ) : (
                '.'
              )}{' '}
              It never counts as a fan.
            </p>
          </Fact>
          <Fact source={nightSource}>
            <p data-bot-caps>
              When it reaches its per-game cap, the price stands still
              {bot ? (
                <>
                  : it did in <span className="ledger">{bot.capped}</span> of{' '}
                  <span className="ledger">{plural(bot.games, 'game', 'games')}</span>
                  {on}.
                </>
              ) : (
                '.'
              )}
            </p>
          </Fact>
          <Fact source={SOURCES.agent}>
            <p>The bot and the pool are both team money.</p>
          </Fact>
        </ul>
      </Section>

      <Section id="errors" title="Check errors">
        <p className="text-body text-ink-muted">
          Every error box names its code and links here by it.
        </p>
        <dl className="space-y-3" data-errors>
          {CHECK_ERRORS.map((e) => (
            <div key={e.code} id={`error-${e.code}`} className="border-t border-rule-faint pt-3">
              <dt className="ledger text-13 text-ink">{e.code}</dt>
              <dd className="text-body text-ink">{e.title}</dd>
              <dd className="text-13 text-ink-muted">{e.hint}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="check" title="Results to check">
        {told && told.rows.length > 0 ? (
          <>
            <p className="text-body text-ink-muted">
              The ET night of {etDateLabel(told.date)}. Each link opens the result's checks.
            </p>
            <ul className="space-y-1" data-results>
              {told.rows.map((r) => (
                <li key={r.market}>
                  {/* A plain <a>: /verify loads as a new document, with its own CSP (R33). */}
                  <a href={`/verify/${r.market}`} className={ROW_LINK}>
                    <FeedText value={r.winner} max={6} /> beat <FeedText value={r.loser} max={6} />{' '}
                    <FeedText value={`${r.winScore}–${r.loseScore}`} max={9} />
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : unknown ? (
          // A read that failed or was late is never "none" (first screen §10).
          <p className="text-body text-ink-muted" data-results-unknown>
            The results did not load. Reload the page in a moment.
          </p>
        ) : (
          <p className="text-body text-ink-muted" data-results-empty>
            No result to list right now. The results of the last {LAST_NIGHT_DAYS} days are listed
            here once their games end.
          </p>
        )}
      </Section>
    </article>
  )
}
