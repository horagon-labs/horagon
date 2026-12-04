// Each page's share image in the poster frame (components/og/poster.tsx): the words, and the one
// picture, from the page's own data. A count is read from GET /proof (the strip's own numbers) and
// a score from the market's own record; with no read, the card keeps its words and draws the gauge
// with no needle, never a guessed number.
import type { Proof } from '@horagon/sdk'
import { PRACTICE_SPEED } from '../../lib/chrono/practice'
import { ROLES } from '../../lib/chrono/roles'
import { etDayLabel } from '../../lib/chrono/time'
import type { VerifyTarget } from '../../lib/verify-target'
import { HERO_LINE } from '../chrono/hero'
import { MONO, MUTED, Poster, PosterCount, PosterGauge, PosterScore, RAISED } from './poster'

/** The brand needle of app/icon.svg points at 45 degrees: two thirds of the scale. */
export const BRAND_PRICE = 2 / 3

const int = (n: number) => n.toLocaleString('en-US')
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

export const HOME_HEADLINE = ['Your team.', 'Live.', 'On chain.'] as const

/** The home card: the brand gauge and what Horagon is. No data. */
export function HomePoster({ host }: { host: string | null }) {
  return (
    <Poster
      tag="NBA · SOLANA DEVNET"
      headline={HOME_HEADLINE}
      sub={HERO_LINE}
      picture={<PosterGauge price={BRAND_PRICE} />}
      host={host}
    />
  )
}

/** The card a game or a night falls back to when its read failed: the gauge with no needle. */
export function UnreadPoster({ host }: { host: string | null }) {
  return (
    <Poster
      tag="NBA · SOLANA DEVNET"
      headline={HOME_HEADLINE}
      sub={HERO_LINE}
      picture={<PosterGauge price={null} />}
      host={host}
    />
  )
}

/** /agent: the disclosed agents' swaps, from GET /proof. */
export function AgentPoster({ proof, host }: { proof: Proof | null; host: string | null }) {
  const swaps = proof
    ? proof.swaps.referenceAgent + proof.swaps.fleet + proof.swaps.outsideAgents
    : 0
  const wallets = proof?.agents.trading ?? 0
  return (
    <Poster
      tag="AGENTS"
      headline={['Agents trade', 'in the open.']}
      sub="Who trades here, what each agent does, and every swap it sent, on chain."
      picture={
        proof ? (
          <PosterCount
            value={int(swaps)}
            label={plural(swaps, 'swap by disclosed agents', 'swaps by disclosed agents')}
            note={`${int(wallets)} agent ${plural(wallets, 'wallet', 'wallets')} traded in 7 days`}
          />
        ) : (
          <PosterGauge price={null} />
        )
      }
      host={host}
    />
  )
}

/** /study: the opening prices written on chain, one per NBA market created, from GET /proof. */
export function StudyPoster({ proof, host }: { proof: Proof | null; host: string | null }) {
  const n = proof?.markets.created ?? 0
  return (
    <Poster
      tag="THE MODEL"
      headline={['Our model,', 'on chain', 'before tip-off.']}
      sub="Each game's opening price is written when its market opens, and cannot change after."
      picture={
        proof ? (
          <PosterCount
            value={int(n)}
            label={plural(n, 'opening price on chain', 'opening prices on chain')}
            note="Anyone can score them from chain alone"
          />
        ) : (
          <PosterGauge price={null} />
        )
      }
      host={host}
    />
  )
}

/** /limits: the needle stopped at a brass pin. No data. */
export function LimitsPoster({ host }: { host: string | null }) {
  return (
    <Poster
      tag="LIMITS"
      headline={['Where the', 'guarantee', 'stops.']}
      sub="What you can check on chain yourself, and what you still trust us for."
      picture={<PosterGauge price={0.75} stop />}
      host={host}
    />
  )
}

/** What /docs offers, in the machine voice: two routes, a trade, and the MCP server's check. */
export const DOCS_LINES = [
  ['GET', '/games'],
  ['GET', '/nights/{date}'],
  ['POST', '/tx/trade'],
  ['MCP', 'verify_resolution'],
] as const

/** /docs: a card of what a builder can call, on a raised sheet. No data. */
export function DocsPoster({ host }: { host: string | null }) {
  return (
    <Poster
      tag="DOCS"
      headline={['Build on', 'Horagon.']}
      sub="One open API, an MCP server and an agent kit. Every result checks from chain alone."
      picture={
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 26,
            position: 'absolute',
            left: 8,
            top: 118,
            width: 488,
            padding: '40px 40px',
            background: RAISED,
            border: `2px solid ${ROLES['rule-faint']}`,
            borderRadius: 28,
            fontFamily: MONO,
          }}
        >
          {DOCS_LINES.map(([method, path]) => (
            <div key={path} style={{ display: 'flex', alignItems: 'baseline', fontSize: 30 }}>
              <div style={{ display: 'flex', width: 104, fontSize: 22, color: MUTED }}>
                {method}
              </div>
              <div style={{ display: 'flex' }}>{path}</div>
            </div>
          ))}
        </div>
      }
      host={host}
    />
  )
}

/** /practice: the brand gauge with the replay's speed on its face. No data. */
export function PracticePoster({ host }: { host: string | null }) {
  return (
    <Poster
      tag="PRACTICE"
      headline={['Practice on', 'a real game.']}
      sub={`A recorded NBA game from this season, replayed ${PRACTICE_SPEED}× faster on Solana devnet.`}
      picture={<PosterGauge price={BRAND_PRICE} center={`${PRACTICE_SPEED}×`} />}
      host={host}
    />
  )
}

/** Where a market's result stands, in words for the card. */
function standing(t: VerifyTarget): string {
  const s = t.resolution.status
  if (s === 'finalized' || s === 'recycled') return 'Final on chain'
  if (s === 'proposed') return 'Proposed, in its challenge window'
  return 'No result on chain yet'
}

/**
 * /verify/[market]: the final score from the market's own record, once the game is final; before
 * that, the gauge with no needle. Undefined (the read was late) draws the words alone.
 */
export function VerifyPoster({
  target,
  host,
}: {
  target: VerifyTarget | null | undefined
  host: string | null
}) {
  const g = target?.game
  const final = target && g && g.status === 'final'
  const tip = g ? Math.floor(Date.parse(g.scheduledTipoff) / 1000) : null
  return (
    <Poster
      tag="VERIFY"
      headline={['Check it', 'yourself.']}
      sub="The account, the evidence and its sha256, checked in your browser."
      picture={
        final ? (
          <PosterScore
            rows={[
              { team: g.home, score: g.homeScore, won: g.homeScore > g.awayScore },
              { team: g.away, score: g.awayScore, won: g.awayScore > g.homeScore },
            ].sort((a, b) => b.score - a.score)}
            note={`${standing(target)}${tip ? ` · ${etDayLabel(tip)}` : ''}`}
          />
        ) : (
          <PosterGauge price={null} />
        )
      }
      host={host}
    />
  )
}
