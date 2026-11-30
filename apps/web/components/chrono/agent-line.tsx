// Who moves the price (R2b, spec 5.3). WhoMoved is the two lines in the sentence right after the
// game page's price, before the Pusher: who sets the price, then the swap counts from the game's
// `activity`. AgentLine is the rest, after the Pusher: the dial's legend, the disclosure, the
// /agent link and the agent's wallet. AgentNote is the one line under the board on /. No hooks,
// and not a client module of its own: on / the server renders it, so it ships no script.
import type { GameActivity } from '@horagon/sdk'
import Link from 'next/link'
import { Fragment } from 'react'
import { AGENT_DISCLOSURE, whoMoved } from '../../lib/agent'
import { DIAL_LEGEND } from '../../lib/chrono/copy'
import { explorerAddress, shortKey } from '../../lib/format'
import { MoveGlyph } from './move-glyph'

// Ink in muted words is under 3:1 against them, so the link is underlined too (review §3.3).
const LINK = 'text-ink underline underline-offset-4'

function HowLink() {
  return (
    <Link href="/agent" className={LINK}>
      How the agent works
    </Link>
  )
}

const GLYPH_OF = { 'our bot': 'agent', fans: 'fan', others: 'other' } as const

/** The tally with each count's tick drawn before it (M4): the dial's legend, in the words. */
function Tally({ text, marks }: { text: string; marks: boolean }) {
  if (!marks) return text
  return text.split(/(our bot|fans|others)(?= \d)/).map((part, i) => {
    const by = GLYPH_OF[part as keyof typeof GLYPH_OF]
    return (
      // The split of one fixed string: the parts never reorder.
      // biome-ignore lint/suspicious/noArrayIndexKey: see above
      <Fragment key={i}>
        {by && <MoveGlyph by={by} />}
        {part}
      </Fragment>
    )
  })
}

/**
 * `trading`: the market still trades (canTrade of the dial), so the tally may invite a fan. The
 * invitation comes first and the zero is never the headline (spec 5.3). `marks`: the dial draws
 * the move ticks, so the tally names their shapes.
 */
export function WhoMoved({
  activity,
  trading,
  marks = false,
}: {
  activity: GameActivity
  trading: boolean
  marks?: boolean
}) {
  const line = whoMoved(activity, trading)
  return (
    <div className="mx-auto max-w-md space-y-0.5 text-center text-ink-muted" data-who-moved>
      <p className="text-13 text-balance">{line.lead}</p>
      <p className="font-mono text-12 tabular-nums">
        <Tally text={line.tally} marks={marks} />
      </p>
    </div>
  )
}

/**
 * The rest of who trades, after the Pusher (spec 3.7 step 6). The dial's legend leads it
 * (culture review string 23): the needle and the model it explains.
 */
export function AgentLine({ activity }: { activity: GameActivity }) {
  const wallet = activity.agent.wallet
  return (
    <div
      className="mx-auto max-w-md space-y-1 text-center text-12 font-mono text-ink-muted"
      data-agent-line
    >
      <p className="font-sans" data-dial-legend>
        {DIAL_LEGEND}
      </p>
      <p>
        {AGENT_DISCLOSURE} <HowLink /> ·{' '}
        <a href={explorerAddress(wallet)} target="_blank" rel="noreferrer" className={LINK}>
          Wallet {shortKey(wallet)}
        </a>
      </p>
    </div>
  )
}

export function AgentNote() {
  return (
    <p className="mt-6 text-13 text-ink-muted" data-agent-note>
      Until fans trade, a disclosed Horagon agent sets prices from our win model, within per-game
      caps, so a price can stand still. It never counts as a fan. <HowLink />
    </p>
  )
}
