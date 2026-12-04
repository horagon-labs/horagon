// What /docs says (app/docs/page.tsx): API v1's routes, its error codes, the MCP server's tools and
// the agent kit's commands. Each list is checked against its source by test/docs.test.ts: every
// route here is one the API registers (packages/api/src/app.ts), every error code is the SDK's own
// list with the API's status and the SDK's hint, and every tool and command exists in its package.
// The examples are real answers of the production API, with their date, trimmed for length.
import { DEFAULT_HINTS, HORAGON_ERROR_CODES, type HoragonErrorCode } from '@horagon/sdk'

/** The API's base, on this site. */
export const API_BASE = 'https://www.horagon.xyz/api/v1'

export interface Route {
  method: 'GET' | 'POST'
  path: string
  /** Query or body fields, in the machine voice; empty when the route takes none. */
  takes?: string
  what: string
}

export const READ_ROUTES: readonly Route[] = [
  {
    method: 'GET',
    path: '/games',
    takes: '?date=YYYY-MM-DD&status=live,final',
    what: "An ET night's games, each with its markets' price and status. The date is the NBA's own, in ET.",
  },
  {
    method: 'GET',
    path: '/games/{id}',
    what: 'One game: score, clock, our model, its markets and who traded them.',
  },
  {
    method: 'GET',
    path: '/games/{id}/history',
    what: "Score snapshots with the model's chance, and every price point.",
  },
  {
    method: 'GET',
    path: '/games/{id}/swaps',
    takes: '?limit=50',
    what: 'The newest swaps (at most 200), each with who sent it: our bot, a team wallet, an outside agent or a fan.',
  },
  {
    method: 'GET',
    path: '/markets/{pubkey}',
    what: "A market at this second: price, the pool's depth, status and mints.",
  },
  {
    method: 'GET',
    path: '/quote',
    takes: '?market=…&side=home|away&action=buy|sell&amount=10',
    what: 'What a trade would fill at, before you build it.',
  },
  {
    method: 'GET',
    path: '/nights/{date}',
    what: "One ET night's final games, told from the winner's side.",
  },
  {
    method: 'GET',
    path: '/evidence/{gameId}/{kind}',
    what: 'The evidence a result was proposed with. Its SHA-256 is the hash on chain.',
  },
  {
    method: 'GET',
    path: '/record',
    what: 'NBA markets created on chain, and results final on chain.',
  },
  {
    method: 'GET',
    path: '/proof',
    what: 'Every on-chain transaction counted by who sent it, and the newest ones.',
  },
  {
    method: 'GET',
    path: '/agents',
    what: 'The agents board: each disclosed agent’s swaps, games and calibration.',
  },
  {
    method: 'GET',
    path: '/practice',
    what: 'The Practice replay on now, and when the next starts.',
  },
  {
    method: 'GET',
    path: '/health',
    what: "Database, RPC and the keeper's heartbeat, with the version. 503 when degraded.",
  },
  { method: 'GET', path: '/flags', what: 'Feature flags. Every one is off by default.' },
]

export const TRADE_ROUTES: readonly Route[] = [
  {
    method: 'POST',
    path: '/faucet',
    takes: '{ wallet }',
    what: 'Devnet mUSDC for a wallet, one claim an hour.',
  },
  {
    method: 'POST',
    path: '/tx/trade',
    takes: '{ market, side, action, amount, wallet, slippageBps? }',
    what: 'An unsigned transaction and its quote. Our sponsor pays the fee unless you pass sponsored: false.',
  },
  {
    method: 'POST',
    path: '/tx/claim',
    takes: '{ wallet }',
    what: 'Unsigned claims for every resolved market the wallet holds.',
  },
  {
    method: 'POST',
    path: '/tx/submit',
    takes: '{ tx }',
    what: 'Sends a transaction your wallet signed, and answers its signature.',
  },
  { method: 'GET', path: '/tx/{signature}', what: 'Where a sent transaction stands.' },
  {
    method: 'GET',
    path: '/positions/{wallet}',
    what: "A wallet's mUSDC and its positions.",
  },
]

/** What each code means, in one line (docs/errors.md). The hint is the SDK's own. */
export const ERROR_MEANS: Readonly<Record<HoragonErrorCode, string>> = {
  INVALID_INPUT: 'A parameter or body field is missing or wrong. The detail names it.',
  SPONSOR_REJECTED: "The sponsor's rules refused the transaction.",
  MAINNET_DISABLED: 'Something points at mainnet. Horagon runs on devnet only.',
  NOT_FOUND: 'No game, market, evidence or route there.',
  MARKET_CLOSED: 'The market no longer trades.',
  MARKET_HALTED: 'Trading on the market is halted.',
  SLIPPAGE_EXCEEDED: 'The price moved past your slippage limit.',
  MISSING_TOKEN_ACCOUNT: 'A token account the transaction needs does not exist.',
  INSUFFICIENT_FUNDS: 'Too little mUSDC, shares or SOL.',
  RATE_LIMITED: 'Too many requests. Retry-After says when to retry.',
  PROGRAM_ERROR: 'The program or pm-AMM refused. programCode holds its code.',
  NETWORK: 'The RPC, the database or the faucet failed.',
}

export interface ErrorRow {
  code: HoragonErrorCode
  /** The fragment of the problem's `type`: /docs/errors#market_closed. */
  id: string
  status: number
  means: string
  hint: string
}

/** The codes in the order of their HTTP status, then the SDK's order. */
export function errorRows(status: Readonly<Record<HoragonErrorCode, number>>): ErrorRow[] {
  return HORAGON_ERROR_CODES.map((code) => ({
    code,
    id: code.toLowerCase(),
    status: status[code],
    means: ERROR_MEANS[code],
    hint: DEFAULT_HINTS[code],
  })).sort((a, b) => a.status - b.status)
}

export interface Tool {
  name: string
  what: string
}

/** The MCP server's tools (packages/mcp/src/server.ts), in its order. */
export const MCP_TOOLS: readonly Tool[] = [
  { name: 'list_games', what: "An ET date's games, with each market's price." },
  { name: 'get_market', what: 'One game: the market, the score and the model.' },
  { name: 'why_did_price_move', what: 'Each swap that moved the price, and who sent it.' },
  {
    name: 'verify_resolution',
    what: 'Checks a result from the chain alone and says which check passed.',
  },
  { name: 'get_night', what: "One ET night's final games." },
  { name: 'prepare_call', what: 'Builds and simulates a trade. It never signs or sends.' },
  {
    name: 'send_call',
    what: 'Sends a prepared call. Only with HORAGON_ALLOW_SEND=1, and confirm: true.',
  },
]

export interface Step {
  command: string
  what: string
}

/** The agent kit, start to finish (docs/agents.md). */
export const AGENT_STEPS: readonly Step[] = [
  {
    command: 'pnpm horagon-agent keygen --name my-agent',
    what: 'A fresh devnet key of your own. It prints the public key only.',
  },
  {
    command: 'pnpm horagon-agent fund --name my-agent',
    what: 'Devnet SOL for its own fees, then mUSDC from the faucet.',
  },
  {
    command: 'pnpm horagon-agent replay --strategy packages/agent-kit/examples/my-agent.ts',
    what: 'Offline, over recorded games: each call it would make, and why.',
  },
  {
    command: 'pnpm horagon-agent run --strategy packages/agent-kit/examples/my-agent.ts',
    what: 'A dry run on tonight’s live markets. It never sends.',
  },
  {
    command: 'pnpm horagon-agent run --strategy packages/agent-kit/examples/my-agent.ts --live',
    what: 'On an NBA night it trades, signed by your key alone, inside the caps.',
  },
]

/** A strategy, whole (docs/agents.md, step 3). */
export const STRATEGY_EXAMPLE = `import { defineStrategy } from '@horagon/agent-kit'

export default defineStrategy({
  name: 'my-agent',
  decide({ model, market }) {
    if (model.home === null) return null
    const gap = model.home - market.homePrice
    if (Math.abs(gap) <= 0.05) return null
    const side = gap > 0 ? 'home' : 'away'
    const chance = side === 'home' ? model.home : 1 - model.home
    return { side, usdc: 25, maxPrice: chance - 0.02, reason: \`gap \${gap.toFixed(3)}\` }
  },
})`

/** A final game, as GET /games answered it for the ET night of Dec 3, 2026 (trimmed). */
export const GAMES_EXAMPLE = {
  command: `curl "${API_BASE}/games?date=2026-12-03"`,
  answer: `{
  "games": [
    {
      "id": "nba-401910086",
      "home": "MIA",
      "away": "WAS",
      "status": "final",
      "homeScore": 125,
      "awayScore": 121,
      "markets": [
        {
          "pubkey": "FstYaXi4ypVrj5ZsuLbPc7fznVkVixxPjV9TfV1Pcj3o",
          "kind": "winner",
          "status": "recycled",
          "initialPriceBps": 8796,
          "outcome": "yes"
        }
      ]
    }
  ]
}`,
}

/** That market's result, to check in a browser. */
export const VERIFY_EXAMPLE = {
  market: 'FstYaXi4ypVrj5ZsuLbPc7fznVkVixxPjV9TfV1Pcj3o',
  label: 'MIA 125, WAS 121',
}

/** A quote on that market after its result, as the API answered it on Dec 4, 2026. */
export const ERROR_EXAMPLE = {
  command: `curl "${API_BASE}/quote?market=${VERIFY_EXAMPLE.market}&side=home&action=buy&amount=10"`,
  answer: `HTTP/2 409
content-type: application/problem+json

{
  "type": "https://www.horagon.xyz/docs/errors#market_closed",
  "title": "MARKET_CLOSED",
  "status": 409,
  "detail": "This market no longer accepts trades",
  "code": "MARKET_CLOSED",
  "hint": "This market no longer accepts trades. Pick an open game on the board, or from GET /api/v1/games.",
  "requestId": "fe172762-d74a-46ca-9a6a-b75bb5eec2a3"
}`,
}

/** Connect the MCP server to Claude Code (packages/mcp/README.md). */
export const MCP_CONNECT = `git clone https://github.com/horagon-labs/horagon.git && cd horagon
corepack enable && pnpm install
pnpm --filter @horagon/sdk build && pnpm --filter @horagon/mcp build
claude mcp add horagon -- node "$PWD/packages/mcp/dist/cli.js"`

/** The page's sections, in order: their ids are the fragments a link can name. */
export const DOCS_SECTIONS = [
  { id: 'start', title: 'Start with one call' },
  { id: 'routes', title: 'Routes' },
  { id: 'errors', title: 'Errors' },
  { id: 'mcp', title: 'An AI assistant, with tools' },
  { id: 'agents', title: 'Your own agent' },
  { id: 'verify', title: 'Check a result yourself' },
] as const

export type DocsSectionId = (typeof DOCS_SECTIONS)[number]['id']

/** The agent kit's ceilings (packages/agent-kit/src/config.ts, CEILINGS). */
export const AGENT_CEILINGS = { perSwap: 100, perGame: 2_000, swapsPerGame: 60 } as const

/** The example market's opening price, in basis points, as GAMES_EXAMPLE shows it. */
export const EXAMPLE_OPEN_BPS = 8796
