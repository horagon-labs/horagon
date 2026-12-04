// /limits (first screen v2 §5.2): what we keep, and what we cannot vouch for. Each fact carries
// its source. Every number is a parameter: GET /record's counts, GET /nights' calls and caps, the
// SDK's program ids and its dispute window; none is typed here. The check-error codes are the
// ones the /verify error boxes link to by code (§10.1), never by a URL taken from a message.
import {
  DEFAULT_DISPUTE_WINDOW_SECS,
  DEFAULT_HINTS,
  HORAGON_ERROR_CODES,
  type Night,
} from '@horagon/sdk'
import { NBSP } from './glue'
import type { CheckId } from './verify'

/** The page's H1 (§5.2). */
export const LIMITS_TITLE = 'What we keep, and what we cannot vouch for'

/** The public repository: the docs each fact cites. */
export const REPO = 'https://github.com/horagon-labs/horagon'
const BLOB = `${REPO}/blob/main`

/** A fact's source: words, and a link when there is one to open. */
export interface Source {
  label: string
  href?: string
}

export const SOURCES = {
  record: { label: 'GET /api/v1/record', href: '/api/v1/record' },
  nights: (date: string): Source => ({
    label: `GET /api/v1/nights/${date}`,
    href: `/api/v1/nights/${date}`,
  }),
  checks: { label: 'apps/web/lib/verify.ts', href: `${BLOB}/apps/web/lib/verify.ts` },
  programs: {
    label: 'packages/sdk (program ids)',
    href: `${BLOB}/packages/sdk/src/program/constants.ts`,
  },
  legal: { label: 'README, Legal perimeter', href: `${REPO}#legal-perimeter` },
  keys: {
    label: 'docs/security.md, Keys and what each can do',
    href: `${BLOB}/docs/security.md#keys-and-what-each-can-do`,
  },
  proposing: {
    label: 'docs/runbook.md, Auto-propose and its pages',
    href: `${BLOB}/docs/runbook.md#k-auto-propose-and-its-pages`,
  },
  practice: { label: 'docs/runbook.md, Practice', href: `${BLOB}/docs/runbook.md#practice-r8` },
  audit: {
    label: 'README, Security notes, and the case against Horagon',
    href: `${REPO}#security-notes-and-the-case-against-horagon`,
  },
  feed: {
    label: 'docs/security.md, Threats and measures',
    href: `${BLOB}/docs/security.md#threats-and-measures`,
  },
  agent: { label: 'How the reference agent works', href: '/agent' },
} as const satisfies Record<string, Source | ((date: string) => Source)>

/** The 7 checks of lib/verify.ts, in its order, one plain sentence each. */
export const CHECK_SENTENCES: Readonly<Record<CheckId, string>> = {
  owner: 'The market account is owned by the Horagon program, so no other program wrote it.',
  address:
    "The account's address is derived from the market id, so it cannot be swapped for another.",
  market: 'The account is the one of this market, so the result belongs to this game.',
  hash: 'The evidence your browser downloads hashes to the SHA-256 stored on chain.',
  canonical: 'The evidence is in canonical form, so one result has exactly one hash.',
  evidence: 'The evidence passes the rules and names the same result the chain holds.',
  proposer: 'The result was proposed by the attestor key or a guardian key named in the Config.',
}

/** The dispute window as set up, from the SDK: "15 min". */
export const CHALLENGE_WINDOW = `${Math.round(DEFAULT_DISPUTE_WINDOW_SECS / 60)} min`

/**
 * The keeper's auto-propose (apps/keeper/src/planner.ts DEFAULT_TIMINGS, runbook K): it proposes
 * once ESPN has held the Final this long, and proposes unchecked when the second source has stayed
 * silent this long past that. The web app cannot import the keeper; limits.test.tsx reads both
 * values from the planner's source, so a change there fails the test until this page follows.
 */
export const AUTO_PROPOSE = { finalStableSecs: 60, secondSourceWaitSecs: 600 } as const

/**
 * The day the keeper's auto-propose went live. The web app cannot read the keeper's mode
 * (KEEPER_AUTO_PROPOSE may be on, dry or off), so the claim carries its date and the runbook link.
 */
export const AUTO_PROPOSE_AS_OF = '2026-11-28'

/**
 * /limits' sentences on who proposes an NBA result, from AUTO_PROPOSE and the challenge window.
 * They follow planner.ts autoPropose and autoBlock: a match proposes, a mismatch holds for a
 * guardian, a silent second source proposes unchecked (at once when none is set up), and a
 * postponed result or a round after a challenge is a guardian's.
 */
export function proposingSentences(): string[] {
  const wait = `${AUTO_PROPOSE.secondSourceWaitSecs / 60} min`
  return [
    // The end time comes first: it is what a reader sees on /verify (planner.ts endOffsetSecs).
    `As of ${AUTO_PROPOSE_AS_OF}, the keeper proposes each final NBA result itself once the market's end time, 3${NBSP}h after the scheduled tip-off, has passed and ESPN has shown the final for ${AUTO_PROPOSE.finalStableSecs}${NBSP}s.`,
    'It first checks the score against a second source, balldontlie: if they agree, it proposes; if not, it proposes nothing and pages a guardian, who checks the box score and proposes by hand.',
    `If the second source is silent ${wait} later, the keeper proposes without it and pages a guardian to check; with no second source set up, it does so at once.`,
    "A postponed game's result is proposed by a guardian.",
    `Then a ${CHALLENGE_WINDOW} challenge window runs; after a challenge, a guardian proposes again.`,
  ]
}

/** One entry of "Check errors": its code, what happened, and what to do. */
export interface CheckError {
  code: string
  title: string
  hint: string
}

/** The /verify codes (§5.2), then the trade codes of HORAGON_ERROR_CODES with their hints. */
export const CHECK_ERRORS: readonly CheckError[] = [
  {
    code: 'RPC_UNREACHABLE',
    title: 'The Solana RPC did not answer',
    hint: "Paste another Solana devnet RPC endpoint into the check's RPC field, then check again.",
  },
  {
    code: 'EVIDENCE_UNREACHABLE',
    title: 'The evidence did not load',
    hint: 'Neither the address on chain nor our copy answered. Try again later; nothing was hashed.',
  },
  {
    code: 'HASH_MISMATCH',
    title: 'The evidence does not hash to the hash on chain',
    hint: 'The file served is not the one the result was proposed with. Do not trust this result.',
  },
  {
    code: 'NOT_CANONICAL',
    title: 'The evidence is not in canonical form',
    hint: 'A result has one canonical file; this one was changed after it was written.',
  },
  {
    code: 'CONFIG_UNREADABLE',
    title: 'The Config account could not be read',
    hint: 'The proposer was not compared. Check again, or with another RPC endpoint.',
  },
  {
    code: 'NO_MARKET',
    title: 'No Horagon market has this address',
    hint: 'Open a result from the list below, or from a game page.',
  },
  ...HORAGON_ERROR_CODES.map((code) => ({
    code,
    title: code
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/^./, (c) => c.toUpperCase()),
    hint: DEFAULT_HINTS[code],
  })),
]

const DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })

/** "Nov 27" for the ET date "2026-11-27" (the date itself, not a moment in a time zone). */
export const etDateLabel = (date: string): string => DATE.format(new Date(`${date}T12:00:00Z`))

/** What one night says about our disclosed bot, from GET /nights: its swaps and its caps. */
export interface BotFacts {
  date: string
  /** Swaps on the night's winner markets by the reference agent, and by everyone. */
  agentSwaps: number
  allSwaps: number
  /** Of `allSwaps`, the ones by Horagon's fleet agents (docs/fleet-and-proof.md); 0 when none. */
  fleetSwaps: number
  /** Games where the agent reached its per-game cap (`agent.cappedAt`), of all the night's games. */
  capped: number
  games: number
  /** The longest gap from our first read of the final to the halt that night, in seconds. */
  haltGap: { secs: number; matchup: string } | null
}

export function botFacts(night: Night): BotFacts | null {
  if (night.games.length === 0) return null
  let agentSwaps = 0
  let allSwaps = 0
  let fleetSwaps = 0
  let capped = 0
  let haltGap: BotFacts['haltGap'] = null
  for (const g of night.games) {
    agentSwaps += g.calls.agent
    allSwaps += g.calls.agent + g.calls.fans + g.calls.others
    fleetSwaps += Math.min(g.calls.fleet ?? 0, g.calls.others)
    if (g.agent.cappedAt !== null) capped++
    if (g.haltTs !== null && g.firstFinalReadTs !== null) {
      const secs = g.haltTs - g.firstFinalReadTs
      if (secs >= 0 && (haltGap === null || secs > haltGap.secs)) {
        haltGap = { secs, matchup: `${g.away} @ ${g.home}` }
      }
    }
  }
  return {
    date: night.date,
    agentSwaps,
    allSwaps,
    fleetSwaps,
    capped,
    games: night.games.length,
    haltGap,
  }
}

/** "45 s", "3 min", "3 min 20 s". */
export function gapWords(secs: number): string {
  if (secs < 60) return `${secs} s`
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return s === 0 ? `${m} min` : `${m} min ${s} s`
}
