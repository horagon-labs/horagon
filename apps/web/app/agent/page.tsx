// The agents board (docs/fleet-and-proof.md 4.7), rendered per request: every agent that trades
// Horagon's markets, from GET /agents within the first frame's budget, then how the reference agent
// works (R2b). Its mode comes from its own heartbeat through API v1 (GET /health's `agent`), so the
// page states the mode only when the agent reported one. A late or failed board read shows the
// last board held, dated by its read line; with none ever read it says so and keeps the rest of
// the page. No client module.
import type { Metadata } from 'next'
import { connection } from 'next/server'
import { AgentView } from '../../components/agent-view'
import { AgentsBoard } from '../../components/agents-board'
import { CARD_SIZE } from '../../components/share-card'
import { fullTitle, SITE_NAME } from '../../lib/meta'
import { BOARD_DESCRIPTION, BOARD_TITLE } from '../../lib/proof'
import { initialAgent, initialAgents } from '../../lib/server/api'
import { alt as CARD_ALT } from '../opengraph-image'

const TITLE = BOARD_TITLE
const DESCRIPTION = BOARD_DESCRIPTION

// This page's openGraph and twitter replace the layout's, file images included, so they name the
// site's card (app/opengraph-image.tsx, app/twitter-image.tsx) themselves: no image route here.
const card = { width: CARD_SIZE.width, height: CARD_SIZE.height, alt: CARD_ALT }

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: fullTitle(TITLE),
    description: DESCRIPTION,
    type: 'website',
    siteName: SITE_NAME,
    images: [{ url: '/opengraph-image', ...card }],
  },
  twitter: {
    title: fullTitle(TITLE),
    description: DESCRIPTION,
    card: 'summary_large_image',
    images: [{ url: '/twitter-image', ...card }],
  },
}

export default async function AgentPage() {
  await connection()
  const [board, beat] = await Promise.all([initialAgents(), initialAgent()])
  return (
    <>
      <section aria-labelledby="agents-title" className="mx-auto max-w-5xl space-y-4 py-4">
        <header className="max-w-2xl space-y-2">
          <h1 id="agents-title" className="text-24 font-semibold text-ink">
            {TITLE}
          </h1>
          <p className="text-15 text-ink-muted">{DESCRIPTION}</p>
        </header>
        <AgentsBoard board={board} />
      </section>
      <AgentView beat={beat} />
    </>
  )
}
