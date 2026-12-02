// How the reference agent works (R2b), under the agents board on /agent ("How horagon:bot
// works", docs/fleet-and-proof.md 4.7): what it is, when it trades, and why it never counts as a
// fan. A server component with no client module: every number comes from AGENT_PARAMS
// (lib/agent.ts), the wallet from the SDK, and the mode from the agent's own heartbeat (GET
// /health's `agent`, read by app/agent/page.tsx), never from a fixed sentence.
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { type AgentBeat, agentModeLine, BOT_RATE, AGENT_PARAMS as P } from '../lib/agent'
import { explorerAddress } from '../lib/format'

const REPO = 'https://github.com/horagon-labs/horagon/blob/main'
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
// Ink among muted words is under 3:1 against them, so links are underlined too (review §3.3).
const LINK = 'inline-flex min-h-11 items-center text-ink underline underline-offset-4'
const LIST = 'list-disc space-y-1 pl-5'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-15 font-semibold text-ink">{title}</h3>
      {children}
    </section>
  )
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="break-all font-mono text-13 text-ink">{children}</code>
)

const pct = (x: number) => `${Math.round(x * 100)}%`
/** The share of its limits still held back when Q4 starts: a quarter of regulation left. */
const HELD_AT_Q4 = (1 - P.paceHead) * 0.25 ** P.paceGamma

/** `beat`: the agent's heartbeat as /health gives it; null or undefined says nothing on mode. */
export function AgentView({ beat }: { beat: AgentBeat | null | undefined }) {
  const mode = agentModeLine(beat)
  return (
    <article
      aria-labelledby="bot-title"
      className="mx-auto max-w-2xl space-y-6 py-4 text-15 text-ink-muted"
    >
      <header className="space-y-2">
        <h2 id="bot-title" className="text-24 font-semibold text-ink">
          How horagon:bot works
        </h2>
        <p>
          One disclosed Horagon wallet trades toward the win-probability model, so a market that
          fans leave quiet still has a price beside the score. It works within per-game caps: once
          it reaches one, the price can stand still while the game goes on. It never counts as a
          fan.
        </p>
      </header>

      <Section title="What it is">
        <ul className={LIST}>
          <li>One team wallet, run as its own process beside the keeper.</li>
          {mode && <li data-agent-mode>{mode}</li>}
          <li>It pays its own fees and never uses the sponsor.</li>
        </ul>
      </Section>

      <Section title="When it trades">
        <ul className={LIST}>
          <li>It checks every {P.intervalSecs} s.</li>
          <li>
            Only live NBA winner markets that are still open: after tip-off, and never in the last{' '}
            {P.endBufferSecs / 60} min before the market's latest close (<Code>end_ts</Code>, 3 h
            after tip-off). The market itself closes at our first read of the final, a few seconds
            to minutes after the last play.
          </li>
          <li>Never at a 0:00 clock in the {P.hornFromPeriod}th quarter or overtime.</li>
          <li>The model must have been updated in the last {P.modelMaxAgeSecs} s.</li>
          <li>
            No swap by another wallet on that market in the last {P.fanLagSecs} s that it has seen:
            it reads the keeper's stored trades and the market's newest transactions on chain. A
            swap it has not seen yet does not hold it back.
          </li>
          <li>The gap between the price and the model must be over {P.band}.</li>
          <li>
            It buys YES or NO, never sells, to bring the price {P.stopShort} short of the model, or
            as far as the {P.maxPerSwapUsdc} mUSDC cap allows.
          </li>
          <li>
            If the gap grows on the same side after one of its swaps and no trade by another wallet
            is stored since, it sends nothing on that market for {P.anomalyHoldSecs / 60} min. If
            the gap is still wider then, it stops trading that market and pages the team.
          </li>
        </ul>
      </Section>

      <Section title="How it paces itself">
        <ul className={LIST}>
          <li>
            It may use {pct(P.paceHead)} of its limits at tip-off. The rest frees as the game clock
            runs, faster near the end, so {pct(HELD_AT_Q4)} is still there when the 4th quarter
            starts.
          </li>
          <li>
            Before the 4th quarter it aims at an average of the model's last {P.smoothReads}{' '}
            readings, so one basket moves it less. From the 4th quarter on, it aims at the model
            itself.
          </li>
          <li>
            It does not buy the other side within {P.reverseHoldSecs / 60} min of its last buy.
          </li>
          <li>Each overtime adds {pct(P.otExtra)} to both limits.</li>
        </ul>
      </Section>

      <Section title="Limits">
        <p>
          {P.maxPerSwapUsdc} mUSDC a swap; {P.maxPerGameUsdc.toLocaleString('en-US')} mUSDC and{' '}
          {P.maxSwapsPerGame} swaps a market, freed over the game as above.
        </p>
      </Section>

      <Section title="Wallet">
        <p>
          <Code>{REFERENCE_AGENT_WALLET}</Code>
        </p>
        <a
          href={explorerAddress(REFERENCE_AGENT_WALLET)}
          target="_blank"
          rel="noreferrer"
          className={LINK}
        >
          The wallet on Solana Explorer
        </a>
      </Section>

      <Section title="Memo">
        <p>
          Every swap it sends carries a top-level SPL Memo v2 instruction (
          <Code>{MEMO_PROGRAM}</Code>) with no accounts and the data <Code>horagon:bot</Code>.
          Claims carry no memo.
        </p>
      </Section>

      <Section title="Why it never counts as a fan">
        <ul className={LIST}>
          <li>Team is checked first.</li>
          <li>
            The wallet is a <Code>team-burner</Code> entry in <Code>docs/metrics-wallets.json</Code>
            , added in a public commit before its first swap.
          </li>
          <li>The memo would make it a bot even if that listing were missed.</li>
          <li>
            The official count is <Code>node scripts/count-fans.mjs</Code>.
          </li>
        </ul>
      </Section>

      <Section title="How this site counts">
        <p>
          On a game page, a swap is the agent's when its wallet is exactly the one above, whatever
          its memo. Any other listed team wallet, and any wallet with a <Code>horagon:bot</Code>{' '}
          swap on any market or {BOT_RATE.swaps} swaps on this game within {BOT_RATE.seconds} s,
          counts as an other team or bot wallet; every other wallet is a fan.
        </p>
        <p>
          This is a live display: its rate rule looks only at this game, and{' '}
          <Code>node scripts/count-fans.mjs</Code> is the official count.
        </p>
      </Section>

      <Section title="Sources">
        <ul className={LIST}>
          <li>
            <a href={`${REPO}/docs/metrics.md`} className={LINK}>
              How fans are counted (docs/metrics.md)
            </a>
          </li>
          <li>
            <a href={`${REPO}/docs/metrics-wallets.json`} className={LINK}>
              The team wallet list (docs/metrics-wallets.json)
            </a>
          </li>
          <li>
            <a href={`${REPO}/apps/keeper/src/agent`} className={LINK}>
              The agent's code (apps/keeper/src/agent)
            </a>
          </li>
          <li>
            <a href={`${REPO}/README.md#reference-agent`} className={LINK}>
              README: Reference agent
            </a>
          </li>
          <li>
            <Link href="/study" className={LINK}>
              How the model is checked
            </Link>
          </li>
        </ul>
      </Section>
    </article>
  )
}
