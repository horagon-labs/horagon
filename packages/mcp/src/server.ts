// The Horagon MCP server: six read-only tools for any AI agent, and `send_call` only when the
// user set HORAGON_ALLOW_SEND=1. Every tool answers with a short summary and the same facts as
// structured JSON.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { Deps } from './deps'
import { EtDateInput, GameIdInput, toolError } from './tools/common'
import { GET_MARKET_DESCRIPTION, getMarket } from './tools/get-market'
import { LIST_GAMES_DESCRIPTION, listGames } from './tools/list-games'
import { GET_NIGHT_DESCRIPTION, getNight } from './tools/night'
import {
  PREPARE_CALL_DESCRIPTION,
  prepareCall,
  SEND_CALL_DESCRIPTION,
  sendCall,
} from './tools/trade'
import { VERIFY_DESCRIPTION, verifyResolution } from './tools/verify'
import { WHY_MOVED_DESCRIPTION, whyDidPriceMove } from './tools/why-moved'

export const SERVER_NAME = 'horagon'
export const SERVER_VERSION = '0.0.0'

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const

const TimeInput = z
  .union([z.string(), z.number().int().nonnegative()])
  .describe('An ISO 8601 UTC time (e.g. "2026-11-28T23:00:00Z") or unix seconds.')

const CallShape = {
  gameId: GameIdInput,
  side: z.enum(['home', 'away']).describe('The team the call is on: home or away.'),
  amountUsdc: z
    .string()
    .regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/)
    .describe('mUSDC to spend (play money on Solana devnet), a decimal string, e.g. "5".'),
  keypairPath: z
    .string()
    .optional()
    .describe('Path to a local Solana CLI keypair file (default: HORAGON_KEYPAIR_PATH).'),
  slippageBps: z.number().int().min(0).max(10_000).optional().describe('Default 200 (2%).'),
}

/** Runs a tool and turns any failure into an MCP error result. */
const guard =
  <I>(f: (input: I) => Promise<CallToolResult>) =>
  async (input: I): Promise<CallToolResult> => {
    try {
      return await f(input)
    } catch (err) {
      return toolError(err)
    }
  }

export function createServer(deps: Deps): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        'Horagon runs one NBA winner market per game on pm-AMM, play money on Solana devnet. Prices are the chance the home team wins, never payouts. The Reference agent (horagon:bot) is a disclosed Horagon bot that trades toward the model: whenever you show a price move, say who made it (why_did_price_move reads each wallet on chain), never call it the crowd, and never imply fans traded when the tools show none. Use verify_resolution to check a result yourself instead of trusting the API.',
    },
  )

  server.registerTool(
    'list_games',
    {
      title: 'List games',
      description: LIST_GAMES_DESCRIPTION,
      inputSchema: { date: EtDateInput.optional() },
      annotations: READ_ONLY,
    },
    guard((i: { date?: string | undefined }) => listGames(deps, i)),
  )
  server.registerTool(
    'get_market',
    {
      title: 'Get a market',
      description: GET_MARKET_DESCRIPTION,
      inputSchema: { gameId: GameIdInput },
      annotations: READ_ONLY,
    },
    guard((i: { gameId: string }) => getMarket(deps, i)),
  )
  server.registerTool(
    'why_did_price_move',
    {
      title: 'Why did the price move',
      description: WHY_MOVED_DESCRIPTION,
      inputSchema: { gameId: GameIdInput, from: TimeInput.optional(), to: TimeInput.optional() },
      annotations: READ_ONLY,
    },
    async (
      i: { gameId: string; from?: string | number | undefined; to?: string | number | undefined },
      extra,
    ) => {
      const token = extra._meta?.progressToken
      // Reading every swap on a public RPC takes about a second each: progress keeps the call alive.
      const onProgress =
        token === undefined
          ? undefined
          : (done: number, total: number) => {
              void extra
                .sendNotification({
                  method: 'notifications/progress',
                  params: {
                    progressToken: token,
                    progress: done,
                    total,
                    message: `read ${done} of ${total} transactions on chain`,
                  },
                })
                .catch(() => undefined)
            }
      return guard(() => whyDidPriceMove(deps, i, onProgress))(undefined)
    },
  )
  server.registerTool(
    'verify_resolution',
    {
      title: 'Verify a resolution',
      description: VERIFY_DESCRIPTION,
      inputSchema: { gameId: GameIdInput },
      annotations: READ_ONLY,
    },
    guard((i: { gameId: string }) => verifyResolution(deps, i)),
  )
  server.registerTool(
    'get_night',
    {
      title: 'Get a night',
      description: GET_NIGHT_DESCRIPTION,
      inputSchema: { date: EtDateInput },
      annotations: READ_ONLY,
    },
    guard((i: { date: string }) => getNight(deps, i)),
  )
  server.registerTool(
    'prepare_call',
    {
      title: 'Prepare a call',
      description: PREPARE_CALL_DESCRIPTION,
      inputSchema: {
        ...CallShape,
        wallet: z
          .string()
          .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
          .optional()
          .describe('A wallet public key to simulate as, instead of keypairPath.'),
      },
      annotations: READ_ONLY,
    },
    guard((i: Parameters<typeof prepareCall>[1]) => prepareCall(deps, i)),
  )
  if (deps.config.allowSend) {
    server.registerTool(
      'send_call',
      {
        title: 'Send a call',
        description: SEND_CALL_DESCRIPTION,
        inputSchema: {
          ...CallShape,
          confirm: z
            .boolean()
            .describe('Must be true: the user has read the prepare_call result and wants it sent.'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      },
      guard((i: Parameters<typeof sendCall>[1]) => sendCall(deps, i)),
    )
  }
  return server
}
