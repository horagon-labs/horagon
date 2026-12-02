// One zod schema per concept, shared by the SDK client, API v1 (input and output) and, from
// Tier 2, the CLI and MCP. Amounts on the wire are decimal strings ("12.5"), times are unix
// seconds unless the field name says ISO.
import { z } from 'zod'
import { HORAGON_ERROR_CODES } from './errors'
import { SWAP_DIRECTIONS, type SwapDirection } from './math/curve'

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** How many bytes `value` decodes to in base58, or null for a character outside the alphabet. */
function base58Bytes(value: string): number | null {
  let zeros = 0
  while (value[zeros] === '1') zeros++
  let n = 0n
  for (const c of value) {
    const digit = BASE58.indexOf(c)
    if (digit < 0) return null
    n = n * 58n + BigInt(digit)
  }
  let bytes = 0
  for (; n > 0n; n >>= 8n) bytes++
  return zeros + bytes
}

/**
 * What `new PublicKey(value).toBase58() === value` accepts, without web3.js, so a page that checks
 * API answers with these schemas does not load it (R5c): base58 that decodes to exactly 32 bytes.
 * A base58 text has one spelling per byte string (each leading "1" is one zero byte), so the
 * round trip adds nothing to the length check. Off-curve keys (PDAs) pass, as before. zod runs
 * this refine even on a string its regex refused, so a long one is refused here before the
 * BigInt work, which grows with the square of the length.
 */
function isPubkey(value: string): boolean {
  return value.length <= 44 && base58Bytes(value) === 32
}

export const PubkeySchema = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'a base58 public key')
  .refine(isPubkey, 'not a valid public key')
export const SignatureSchema = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, 'a signature')
export const AmountSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'a decimal amount with at most 6 decimals')
/** `nba-401910007`: league, a dash, then the feed's game id (ESPN event id in Tier 1). */
export const GameIdSchema = z.string().regex(/^[a-z]{2,8}-[A-Za-z0-9]{1,16}$/, 'a game id')
export const UnixSecondsSchema = z.number().int().nonnegative()
export const ProbabilitySchema = z.number().min(0).max(1)

export const GameStatusSchema = z.enum(['scheduled', 'live', 'final', 'postponed', 'canceled'])
export const MarketKindSchema = z.enum(['winner', 'second-half'])
export const MarketStatusSchema = z.enum([
  'open',
  'halted',
  'proposed',
  'challenged',
  'finalized',
  'recycled',
])
export const SideSchema = z.enum(['home', 'away'])
export const TradeActionSchema = z.enum(['buy', 'sell'])
export const OutcomeSchema = z.enum(['yes', 'no'])
export const SwapDirectionSchema = z.enum(SWAP_DIRECTIONS as [string, ...string[]])

export const MarketSummarySchema = z.object({
  pubkey: PubkeySchema,
  kind: MarketKindSchema,
  status: MarketStatusSchema,
  endTs: UnixSecondsSchema,
  initialPriceBps: z.number().int().min(0).max(10_000),
  seedUsdc: AmountSchema,
  /** Last indexed YES price (the home team's implied win probability), if any. */
  price: ProbabilitySchema.nullable(),
  priceTs: UnixSecondsSchema.nullable(),
  outcome: OutcomeSchema.nullable(),
})

export const GameSchema = z.object({
  id: GameIdSchema,
  league: z.string(),
  home: z.string(),
  away: z.string(),
  scheduledTipoff: z.iso.datetime(),
  status: GameStatusSchema,
  homeScore: z.number().int(),
  awayScore: z.number().int(),
  period: z.number().int(),
  /** Seconds left in the current period; null before tip-off and after the end. */
  clockSecs: z.number().int().nullable(),
  featured: z.boolean(),
  /**
   * The keeper's in-game model probability that the home team wins (spec section 7): the YES
   * side of a winner market. Shown to fans, and the price the reference agent trades toward.
   */
  modelProb: ProbabilitySchema.nullable(),
  markets: z.array(MarketSummarySchema),
  updatedAt: z.iso.datetime(),
})

export const ResolutionSchema = z.object({
  market: PubkeySchema,
  kind: MarketKindSchema,
  status: MarketStatusSchema,
  outcome: OutcomeSchema.nullable(),
  evidenceHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  evidenceUrl: z.string().nullable(),
  createSig: SignatureSchema.nullable(),
  haltSig: SignatureSchema.nullable(),
  proposeSig: SignatureSchema.nullable(),
  finalizeSig: SignatureSchema.nullable(),
  recycleSig: SignatureSchema.nullable(),
  /** Someone besides Horagon deposited liquidity; `halt` withdraws only Horagon's share. */
  externalLp: z.boolean(),
  /** The Horagon GameMarket account (`/verify` reads it on chain). */
  gameMarket: PubkeySchema,
  /** When the result was proposed on chain, as the keeper synced it. */
  proposedAt: UnixSecondsSchema.nullable(),
  /**
   * When the challenge window ends: `proposedAt` + `Config.disputeWindowSecs` read on chain, while
   * the market is proposed. Null otherwise, and when the window could not be read (never guessed).
   */
  challengeEndsAt: UnixSecondsSchema.nullable(),
})

const CountSchema = z.number().int().nonnegative()
/** Swaps on a game's markets, the wallets that sent them and their USDC volume. */
export const TradeTallySchema = z.object({
  swaps: CountSchema,
  wallets: CountSchema,
  /** The absolute USDC leg of every buy and sell; a YES<->NO swap adds 0. */
  volumeUsdc: AmountSchema,
})

/** Why the reference agent stopped for good on a market (`AgentCapKind` in agent.ts). */
export const AgentCapKindSchema = z.enum(['swaps', 'budget'])

/**
 * When the reference agent reached its per-game cap on the winner market: the block time of its
 * last swap there, once its totals meet the caps of its era (`AGENT_CAP_ERAS`) for the period
 * the game reached. Null while it is within them, and for a flat stretch inside its band.
 */
const AgentCapFields = {
  cappedAt: UnixSecondsSchema.nullable(),
  capKind: AgentCapKindSchema.nullable(),
}

/**
 * The outside agents among `others` (packages/agent-kit): the bot wallets that named themselves
 * with an `agent:<name>` memo. A subset of `others`, never added to the total a second time.
 * Names are self-chosen labels, not verified; each is shown with its wallet.
 */
export const OutsideAgentsSchema = TradeTallySchema.extend({
  agents: z.array(
    z.object({
      /** The wallet's newest agent name. */
      name: z.string(),
      wallet: PubkeySchema,
      swaps: CountSchema,
      volumeUsdc: AmountSchema,
      lastTs: UnixSecondsSchema,
    }),
  ),
})

/**
 * Who traded a game (R2b): the reference agent is its wallet exactly; `others` holds the other
 * team wallets and the bots (the `horagon:bot` memo on any market, or 20 swaps on this game
 * within 300 s); everyone else is a fan. A live display: `scripts/count-fans.mjs` is the count.
 * `agent + fans + others` is every swap; `outsideAgents` is a part of `others`.
 */
export const GameActivitySchema = z.object({
  agent: TradeTallySchema.extend({ wallet: PubkeySchema, ...AgentCapFields }),
  fans: TradeTallySchema,
  others: TradeTallySchema,
  /** Present when an outside agent traded the game; absent otherwise, and on older API builds. */
  outsideAgents: OutsideAgentsSchema.optional(),
  /**
   * Horagon's fleet agents (the team wallets docs/fleet-wallets.json names, docs/fleet-and-proof.md) on this
   * game: a part of `others`, never added to the total a second time. Present when one traded the
   * game; absent otherwise, and on older API builds.
   */
  fleet: TradeTallySchema.optional(),
  lastFanTradeTs: UnixSecondsSchema.nullable(),
  lastAgentTradeTs: UnixSecondsSchema.nullable(),
  /**
   * Every swap on the winner market, oldest first: its block time and who sent it, classed as the
   * tallies are (`agent` the reference agent, `fan`, `other` for team wallets and bots). The game
   * page draws one tick per move on its Tape. Absent when the API had no winner market to read.
   * `fleet` is true on an `other` move sent by one of Horagon's fleet agents (docs/fleet-wallets.json),
   * so the Tape names it as ours; absent otherwise. A key, not a new `by`, so older readers of
   * this enum keep parsing. At most GAME_MOVES_MAX, the newest: older ones are counted in
   * `movesOmitted`. No `.max()` here, so a reader still parses an older API's longer list.
   */
  moves: z
    .array(
      z.object({
        ts: UnixSecondsSchema,
        by: z.enum(['agent', 'fan', 'other']),
        fleet: z.literal(true).optional(),
      }),
    )
    .optional(),
  /**
   * How many older winner-market swaps `moves` leaves out (the list keeps the newest
   * GAME_MOVES_MAX). Present only when some were left out; the tallies still count every swap.
   */
  movesOmitted: z.number().int().positive().optional(),
})

/**
 * The most moves `GameActivity.moves` lists, the newest: about 24 times the reference agent's
 * swaps on a game (40 and 42 on the ET 11-30 and 12-01 story games, their share cards), and 29
 * to 44 bytes of JSON a move, so a game a bot floods keeps its answer under about 44 kB of moves.
 */
export const GAME_MOVES_MAX = 1_000

/**
 * Who sent one swap, in this order: the reference agent (its wallet exactly), another team
 * wallet, an outside agent (a wallet that named itself with an `agent:<name>` memo), another bot
 * (the `horagon:bot` memo, or 20 swaps on the game within 300 s), then a fan.
 */
export const CounterpartyKindSchema = z.enum([
  'fan',
  'reference-agent',
  'outside-agent',
  'team',
  'bot',
])

/**
 * `GET /api/v1/games/{id}/swaps`: the game's newest swaps, each with who sent it. A live
 * display, like `activity`: `scripts/count-fans.mjs` is the official count.
 */
export const GameSwapsResponseSchema = z.object({
  gameId: GameIdSchema,
  swaps: z.array(
    z.object({
      sig: SignatureSchema,
      ixIndex: z.number().int().nonnegative(),
      ts: UnixSecondsSchema,
      market: PubkeySchema,
      kind: MarketKindSchema,
      direction: SwapDirectionSchema,
      /** The absolute USDC leg; 0 for a YES<->NO swap. */
      usdc: AmountSchema,
      by: z.object({
        kind: CounterpartyKindSchema,
        wallet: PubkeySchema,
        /** The wallet's newest agent name, for an outside agent; null otherwise. */
        name: z.string().nullable(),
      }),
    }),
  ),
})

export const GameSwapsQuerySchema = z.strictObject({
  /** Newest first, default 50, at most 200. */
  limit: z.coerce.number().int().min(1).max(200).optional(),
})

/** How the Clutch Window's team liquidity left the pool (docs/clutch-window.md sections 5, 6). */
export const ClutchWithdrawPathSchema = z.enum([
  'halt',
  'cli',
  'ops',
  'horn',
  'watcher',
  'split',
  'late',
])

/**
 * The Clutch Window on a game's winner market (docs/clutch-window.md 8.1): team liquidity added
 * once when the game got close late, withdrawn when the market halted. Never counted as a fan.
 */
export const ClutchEventSchema = z.object({
  state: z.enum(['active', 'withdrawn', 'collected', 'skipped', 'failed']),
  skipReason: z.enum(['balance', 'sol', 'dry-run']).nullable(),
  /** The trigger: when the detector fired. */
  detectedAt: UnixSecondsSchema,
  period: z.number().int().min(4),
  clockSecs: z.number().int().nonnegative(),
  homeScore: z.number().int(),
  awayScore: z.number().int(),
  amountUsdc: AmountSchema,
  /** Deposit + guard swap, from the transaction meta. */
  spentUsdc: AmountSchema.nullable(),
  lpWallet: PubkeySchema,
  depositSig: SignatureSchema.nullable(),
  depositedAt: UnixSecondsSchema.nullable(),
  /** Measured, never guessed: null when the after-read failed. */
  depth: z
    .object({
      /** The fixed swap the measure quotes, e.g. "10". */
      probeUsdc: AmountSchema,
      impactBeforeBps: z.number().int().nonnegative(),
      impactAfterBps: z.number().int().nonnegative(),
      /** False: other trades landed between the reads; the after figure is then simulated at the same price. */
      clean: z.boolean(),
      measuredAt: UnixSecondsSchema,
    })
    .nullable(),
  withdrawSig: SignatureSchema.nullable(),
  withdrawnAt: UnixSecondsSchema.nullable(),
  withdrawPath: ClutchWithdrawPathSchema.nullable(),
  /** Seconds from the market's halt to the withdraw; null when no halt is known or it came first. */
  withdrawLagSecs: z.number().int().nonnegative().nullable(),
  withdrawRefused: z.boolean(),
  collectSig: SignatureSchema.nullable(),
  collectedUsdc: AmountSchema.nullable(),
})

export const GameDetailSchema = GameSchema.extend({
  /** The "Market rules" text, one rule per item (spec section 6.2). */
  rules: z.array(z.string()),
  resolutions: z.array(ResolutionSchema),
  activity: GameActivitySchema,
  /** The Clutch Window on the winner market; null when none fired; absent on older builds. */
  clutch: ClutchEventSchema.nullable().optional(),
})

export const TeamCodeSchema = z.string().regex(/^[A-Z]{2,5}$/, 'a team code such as MEM')

/** The push services Horagon will POST to. The keeper never sends to any other host (SSRF). */
const PUSH_HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
])
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com'] as const

/**
 * True for an `https:` URL on a known push service: no user info, no port but 443, and a host
 * that is one of the allowed names or ends in an allowed suffix.
 */
export function isPushServiceUrl(raw: string): boolean {
  if (raw.length > 1024) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  if (url.port !== '' && url.port !== '443') return false
  const host = url.hostname.toLowerCase()
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((s) => host.endsWith(s))
}

export const PushKeysSchema = z.strictObject({
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{86,88}={0,2}$/, 'a P-256 public key, base64url'),
  auth: z.string().regex(/^[A-Za-z0-9_-]{21,24}={0,2}$/, 'a push auth secret, base64url'),
})
export const PushEndpointSchema = z
  .url()
  .max(1024)
  .refine(isPushServiceUrl, 'not a known push service')
/** Followed team codes, 1 to 30, deduplicated in order. */
export const PushTeamsSchema = z
  .array(TeamCodeSchema)
  .min(1)
  .max(30)
  .transform((t) => [...new Set(t)])

export const PushSubscribeRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  keys: PushKeysSchema,
  teams: PushTeamsSchema,
})
export const PushTeamsRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  auth: PushKeysSchema.shape.auth,
  teams: PushTeamsSchema,
})
export const PushUnsubscribeRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  auth: PushKeysSchema.shape.auth,
})
export const PushRotateRequestSchema = z.strictObject({
  old: PushUnsubscribeRequestSchema,
  endpoint: PushEndpointSchema,
  keys: PushKeysSchema,
})
export const PushKeyResponseSchema = z.object({
  /** The VAPID public key, base64url (an uncompressed P-256 point, 65 bytes). */
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{86,88}$/, 'a VAPID public key, base64url'),
})
export const PushStateResponseSchema = z.object({ teams: z.array(TeamCodeSchema) })
export const PushRemovedResponseSchema = z.object({ removed: z.boolean() })

export const GamesQuerySchema = z.strictObject({
  /**
   * YYYY-MM-DD, the US Eastern (ET) day of tip-off, as the NBA dates its games.
   * Default: from 00:00 ET of the night (the ET date of now - 6 h, `etNight`, so the night
   * rolls over at 06:00 ET) to the end of the next ET day.
   */
  date: z.iso.date().optional(),
  status: z
    .string()
    .transform((s) => s.split(','))
    .pipe(z.array(GameStatusSchema))
    .optional(),
})

export const HistorySchema = z.object({
  gameId: GameIdSchema,
  snapshots: z.array(
    z.object({
      ts: UnixSecondsSchema,
      homeScore: z.number().int(),
      awayScore: z.number().int(),
      period: z.number().int(),
      clockSecs: z.number().int().nullable(),
      modelProb: ProbabilitySchema.nullable(),
    }),
  ),
  prices: z.array(
    z.object({ market: PubkeySchema, ts: UnixSecondsSchema, price: ProbabilitySchema }),
  ),
})

export const MarketStateSchema = z.object({
  pubkey: PubkeySchema,
  gameId: GameIdSchema,
  kind: MarketKindSchema,
  status: MarketStatusSchema,
  authority: PubkeySchema,
  collateralMint: PubkeySchema,
  yesMint: PubkeySchema,
  noMint: PubkeySchema,
  startTs: UnixSecondsSchema,
  endTs: UnixSecondsSchema,
  /** The time the state below was rescaled to. */
  now: UnixSecondsSchema,
  /** YES price at `now`. */
  price: ProbabilitySchema,
  /** L_eff = L_0 * sqrt(endTs - now), in mUSDC: how deep the pool is right now. */
  liquidityUsdc: AmountSchema,
  resolved: z.boolean(),
  winningSide: OutcomeSchema.nullable(),
  externalLp: z.boolean(),
})

export const QuoteRequestSchema = z.strictObject({
  market: PubkeySchema,
  side: SideSchema,
  action: TradeActionSchema,
  /** mUSDC to spend when buying, shares to sell when selling. */
  amount: AmountSchema,
  slippageBps: z.coerce.number().int().min(0).max(10_000).optional(),
})

export const QuoteSchema = z.object({
  direction: SwapDirectionSchema,
  amountIn: AmountSchema,
  amountOut: AmountSchema,
  minOut: AmountSchema,
  feeUsdc: AmountSchema,
  avgPrice: z.number(),
  priceBefore: ProbabilitySchema,
  priceAfter: ProbabilitySchema,
  priceImpactBps: z.number().int(),
  /** The unix time the quote was computed for. */
  now: UnixSecondsSchema,
})

export const TradeBuildRequestSchema = QuoteRequestSchema.extend({
  wallet: PubkeySchema,
  /** Default true: the sponsor pays the fee and ATA rent (spec section 9). */
  sponsored: z.boolean().optional(),
  /** "bot": the transaction carries the horagon:bot memo, so the wallet counts as a bot (spec 4.2). */
  client: z.literal('bot').optional(),
})

export const BuiltTxWireSchema = z.object({
  /** base64 of an unsigned v0 transaction. */
  tx: z.base64(),
  feePayer: PubkeySchema,
  quote: QuoteSchema.optional(),
  /** Unix ms after which the blockhash may have expired; rebuild after that. */
  expiresAt: z.number().int(),
})

export const ClaimBuildRequestSchema = z.strictObject({
  wallet: PubkeySchema,
  sponsored: z.boolean().optional(),
})

export const ClaimBuildResponseSchema = z.object({
  txs: z.array(BuiltTxWireSchema),
  markets: z.array(PubkeySchema),
})

export const SubmitRequestSchema = z.strictObject({ tx: z.base64().max(2_048) })
export const SubmitResponseSchema = z.object({ signature: SignatureSchema })

export const TxStatusSchema = z.object({
  signature: SignatureSchema,
  status: z.enum(['pending', 'confirmed', 'finalized', 'failed', 'unknown']),
  slot: z.number().int().nullable(),
  /**
   * Unix seconds of the slot's block, from the chain's getBlockTime; null while pending or
   * unknown, and whenever the chain has no time for that slot yet (or the read failed).
   */
  blockTime: z.number().int().nullable(),
  error: z
    .object({
      code: z.enum(HORAGON_ERROR_CODES),
      message: z.string(),
      hint: z.string().optional(),
      programCode: z.number().int().optional(),
    })
    .nullable(),
})

/**
 * GET /tx/{signature} as a client reads it. The API always sends `blockTime` (TxStatusSchema, the
 * OpenAPI document), but the web and the SDK ship apart from the API: an API from before the
 * field omits it, and that reads as null ("Recorded at slot …"), never as a shape error that would
 * stop the poll and turn every call unsure.
 */
export const TxStatusReadSchema = TxStatusSchema.extend({
  blockTime: z.number().int().nullable().default(null),
})

export const PositionSchema = z.object({
  market: PubkeySchema,
  gameId: GameIdSchema,
  kind: MarketKindSchema,
  side: SideSchema,
  shares: AmountSchema,
  costUsdc: AmountSchema,
  /** shares * current price (open market) or the payout (resolved). */
  valueUsdc: AmountSchema,
  /** Signed decimal string. */
  pnlUsdc: z.string().regex(/^-?(0|[1-9]\d*)(\.\d{1,6})?$/),
  price: ProbabilitySchema.nullable(),
  marketStatus: MarketStatusSchema,
  outcome: OutcomeSchema.nullable(),
  claimable: z.boolean(),
})

export const PositionsResponseSchema = z.object({
  wallet: PubkeySchema,
  /** mUSDC in the wallet's token account ("0" if it has none); null while RPC is down. */
  usdcBalance: AmountSchema.nullable(),
  positions: z.array(PositionSchema),
  /**
   * The NBA nights the wallet made calls on (`MeResponseSchema.nights`), sent only while My
   * Game-day is on (FLAG_ME): the header shows its chip only then.
   */
  nights: z.number().int().nonnegative().optional(),
})

/**
 * A position's state on My Game-day (R7): `final` once resolved, then `challenged`, `proposed`,
 * `closed` (the game is final, the market halted, or past `end_ts`), otherwise `open`.
 */
export const MeStatusSchema = z.enum(['open', 'closed', 'proposed', 'challenged', 'final'])

/**
 * One call: a buy of a side, scored against the model. `model` is the side's model win chance at
 * the buys, weighted by the shares each one gained; `points` = round(100 * (won ? 1 : 0) - 100 *
 * model), null until the result is final (and for a postponed or canceled game, never scored).
 */
export const MeCallSchema = z.object({
  model: ProbabilitySchema.nullable(),
  result: z.enum(['won', 'lost']).nullable(),
  points: z.number().int().nullable(),
})

export const MePositionSchema = PositionSchema.extend({
  /** The team the side stands for. */
  team: z.string(),
  /** cost / shares; null without shares. */
  avgPrice: ProbabilitySchema.nullable(),
  status: MeStatusSchema,
  /** proposed_at + the on-chain dispute window, while proposed; null when either is unknown. */
  challengeEndsAt: UnixSecondsSchema.nullable(),
  call: MeCallSchema.nullable(),
})

/** What the positions held pay if that side wins, and the net after their cost; null once settled. */
export const MeIfWinsSchema = z
  .object({
    payoutUsdc: AmountSchema,
    netUsdc: z.string().regex(/^-?(0|[1-9]\d*)(\.\d{1,6})?$/),
  })
  .nullable()

export const MeGameSchema = z.object({
  game: GameSchema,
  /** A Practice game (league PRACTICE): scored apart, never counted in `nights`. */
  practice: z.boolean(),
  positions: z.array(MePositionSchema),
  ifHomeWins: MeIfWinsSchema,
  ifAwayWins: MeIfWinsSchema,
})

/** `GET /api/v1/me/{wallet}`: My Game-day, tonight's games of one wallet (R7, FLAG_ME). */
export const MeResponseSchema = z.object({
  wallet: PubkeySchema,
  /** The night (`etNight(now)`): the ET date of now - 6 h. */
  night: z.iso.date(),
  now: UnixSecondsSchema,
  /** Distinct ET tip-off dates of the NBA markets the wallet swapped on, from FIRST_COUNTED_NIGHT. */
  nights: z.number().int().nonnegative(),
  /** Tonight's NBA games the wallet holds, then its Practice games. */
  games: z.array(MeGameSchema),
  vsModel: z.object({
    /** round(100 * sum(result - model)) over tonight's settled NBA calls; null with none. */
    points: z.number().int().nullable(),
    settled: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    /** The same sum over the Practice calls, apart; null with none settled. */
    practicePoints: z.number().int().nullable(),
  }),
  /**
   * Claimable positions on no card above: earlier nights, and the markets the cards leave out
   * (a second-half market of tonight's game). The field keeps its name; the page says "more".
   */
  earlierClaimable: z.number().int().nonnegative(),
  /** The next scheduled NBA game of each followed or held team, at most 5, by tip-off. */
  nextGames: z.array(GameSchema),
})

export const FaucetRequestSchema = z.strictObject({ wallet: PubkeySchema })
export const FaucetResponseSchema = z.object({
  signature: SignatureSchema.nullable(),
  amountUsdc: AmountSchema,
})

/** Why an ops number of /health is null (it could not be read); absent when it was. */
const opsReason = z.string().optional()

export const HealthSchema = z.object({
  ok: z.boolean(),
  db: z.object({ ok: z.boolean(), ms: z.number() }),
  rpc: z.object({ ok: z.boolean(), ms: z.number(), slot: z.number().int().nullable() }),
  keeper: z.object({ ok: z.boolean(), heartbeatAgeSecs: z.number().nullable() }),
  version: z.string(),
  /**
   * Ops numbers that never change `ok`: the sponsor's lamports, the treasury's mUSDC and the
   * resolution backlog (markets past end_ts with no proposal) as read at `asOf` (unix seconds,
   * kept up to 45 s), and the index lag (seconds since the keeper's index loop last ended a
   * round). Older servers leave it out.
   */
  ops: z
    .object({
      asOf: z.number().int(),
      sponsor: z.object({ lamports: z.number().int().nullable(), reason: opsReason }),
      treasury: z.object({ musdc: z.number().nullable(), reason: opsReason }),
      backlog: z.object({
        count: z.number().int().nullable(),
        oldestAgeSecs: z.number().nullable(),
        reason: opsReason,
      }),
      index: z.object({ lagSecs: z.number().nullable(), reason: opsReason }),
    })
    .optional(),
  /**
   * The reference agent's mode as its last heartbeat states it (`dryRun`: it decides and sends
   * nothing), with that beat's age and whether it was the clean stop's. Null with no heartbeat;
   * it never changes `ok`. Older servers leave it out.
   */
  agent: z
    .object({ dryRun: z.boolean(), stopped: z.boolean(), heartbeatAgeSecs: z.number() })
    .nullable()
    .optional(),
})

/** RFC 9457 problem details, with Horagon's error code (spec section 19.3). */
export const ProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  code: z.enum(HORAGON_ERROR_CODES),
  hint: z.string().optional(),
  programCode: z.number().int().optional(),
  /** Sponsor rejection reason (SPONSOR_REJECTED only). */
  reason: z.string().optional(),
  requestId: z.string().optional(),
})

/** Tier 2 feature flags (spec 3.3); every one is off until `horagon-ops flag on` turns it on. */
export const FlagsSchema = z.strictObject({
  FLAG_ME: z.boolean(),
  FLAG_METRICS: z.boolean(),
  FLAG_METRICS_COHORT: z.boolean(),
  FLAG_SHARE: z.boolean(),
  FLAG_RANK: z.boolean(),
  FLAG_CREWS: z.boolean(),
  FLAG_TELEGRAM: z.boolean(),
  FLAG_CLUTCH: z.boolean(),
  FLAG_PRACTICE: z.boolean(),
  FLAG_VERIFY: z.boolean(),
})

/** `GET /api/v1/flags`. */
export const FlagsResponseSchema = z.object({ flags: FlagsSchema })

/**
 * `GET /api/v1/practice` (R8, FLAG_PRACTICE): the Practice run in flight (a recorded game
 * replayed at 6x as league PRACTICE, never counted), the next run's tip-off, and whether the
 * reference agent trades the replay too.
 */
export const PracticeResponseSchema = z.object({
  current: GameSchema.nullable(),
  /** The next run's tip-off; null when the Practice process is off or not running. */
  nextAt: UnixSecondsSchema.nullable(),
  /** `agent` only while the agent runs live with AGENT_PRACTICE=1; else no one else trades. */
  counterparty: z.enum(['agent', 'none']),
})

/**
 * `GET /api/v1/record` (first-screen proof rail): the NBA winner markets created on chain, and
 * those whose result is final on chain. Practice markets never count.
 */
export const RecordSchema = z
  .object({
    markets: z.number().int().min(0),
    final: z.number().int().min(0),
  })
  .refine((r) => r.final <= r.markets, { message: 'more final results than markets' })

/** At most this many points in each line of a night's game (`NightGameSchema.model`, `.price`). */
export const NIGHT_POINTS = 60

/** One point of a night's line: [unix seconds, the winner's chance 0..1]. */
export const NightPointSchema = z.tuple([UnixSecondsSchema, ProbabilitySchema])

/**
 * The lowest the winner's chance went while the game was on, and the game at that moment: the
 * price's low once the market moved (`from: 'price'`), else the model's (`from: 'model'`).
 */
export const NightLowSchema = z.object({
  ts: UnixSecondsSchema,
  /** The winner's chance, 0..1. */
  prob: ProbabilitySchema,
  period: z.number().int().min(1),
  clockSecs: z.number().int().nonnegative().nullable(),
  winnerScore: z.number().int().nonnegative(),
  loserScore: z.number().int().nonnegative(),
  from: z.enum(['price', 'model']),
})

/**
 * One frame of a night's game (first screen v2 §7), from the winner's side: the winner's price
 * at that moment, and the game then. `period` 0 is before tip-off (the market's open).
 * `stoodStill`: the reference agent had used its cap and no other wallet had traded since, so
 * the price had not moved since `NightGame.agent.cappedAt`.
 */
export const NightMomentSchema = z.object({
  ts: UnixSecondsSchema,
  /** The winner's price, 0..1. */
  prob: ProbabilitySchema,
  period: z.number().int().min(0),
  clockSecs: z.number().int().nonnegative().nullable(),
  winnerScore: z.number().int().nonnegative(),
  loserScore: z.number().int().nonnegative(),
  stoodStill: z.boolean(),
})

/**
 * A night game's frames, by pinned rules over its full history (packages/api/src/nights.ts
 * `nightMoments`); a rule that does not apply gives null, never a picked frame.
 */
export const NightMomentsSchema = z.object({
  /** The market's first indexed price, at the opening price. */
  open: NightMomentSchema.nullable(),
  /** The winner's lowest price while the game was on, when at least half a point under the open. */
  low: NightMomentSchema.nullable(),
  /** The winner's first lead after the low, when it was not ahead at the low. */
  firstLead: NightMomentSchema.nullable(),
  /** `agent.cappedAt`, only when capped. */
  cap: NightMomentSchema.nullable(),
  /** The first Final read, at the closing price. */
  final: NightMomentSchema.nullable(),
})

/**
 * One final NBA game of a night with its winner market (first-screen story, W1), told from the
 * winner's side: every chance and price below is the winner's, not the home team's.
 */
export const NightGameSchema = z.object({
  id: GameIdSchema,
  home: z.string(),
  away: z.string(),
  homeScore: z.number().int(),
  awayScore: z.number().int(),
  winner: z.string(),
  loser: z.string(),
  scheduledTipoff: z.iso.datetime(),
  /** The last period played: 5 and up is overtime. */
  period: z.number().int(),
  /** The winner market. */
  market: PubkeySchema,
  /** The winner market's `end_ts`, its time limit: the closed face's frozen ring and words. */
  endTs: UnixSecondsSchema,
  /** The winner's opening price, in basis points (the model's pre-game % written on chain). */
  openedBps: z.number().int().min(0).max(10_000),
  /** The winner's side of the last indexed price, which stops at the halt; null when none. */
  closed: ProbabilitySchema.nullable(),
  /** Someone traded and the closing price is at least half a point from the opening one. */
  moved: z.boolean(),
  /** The winner opened at 33% or less. */
  upset: z.boolean(),
  overtime: z.boolean(),
  low: NightLowSchema.nullable(),
  /** When each period began: the first snapshot of Q1, Q2, ... (overtime periods after Q4). */
  periodStarts: z.array(UnixSecondsSchema),
  /** The model's line from tip-off to the first Final snapshot, its low and high kept. */
  model: z.array(NightPointSchema).max(NIGHT_POINTS),
  /** The price's line from the open to the final buzzer, its low and high kept. */
  price: z.array(NightPointSchema).max(NIGHT_POINTS),
  /** Swaps on the winner market by class (R2b `gameActivity`): fans, the reference agent, others. */
  calls: z.object({
    fans: CountSchema,
    fanWallets: CountSchema,
    agent: CountSchema,
    others: CountSchema,
    /** Of `others`, the swaps of Horagon's fleet agents; absent on older API builds. */
    fleet: CountSchema.optional(),
  }),
  /**
   * The reference agent on the winner market (R2b `gameActivity`): its swaps, volume, last block
   * time, and when and why it reached its per-game cap (`AgentCapFields`).
   */
  agent: z.object({
    swaps: CountSchema,
    volumeUsdc: AmountSchema,
    lastTs: UnixSecondsSchema.nullable(),
    ...AgentCapFields,
  }),
  moments: NightMomentsSchema,
  /** The keeper's first Final read of the game (where it halts the market); null: none. */
  firstFinalReadTs: UnixSecondsSchema.nullable(),
  /** The halt transaction's block time, read on chain once per market; null: unknown. */
  haltTs: UnixSecondsSchema.nullable(),
  /**
   * When trading stopped, and from what: the halt's block time (`halt`), else the first Final
   * read (`final-read`), so a missing block time degrades to a labelled feed time. Null: neither.
   */
  closedAt: z.object({ ts: UnixSecondsSchema, from: z.enum(['halt', 'final-read']) }).nullable(),
  resolution: z.object({
    market: PubkeySchema,
    status: MarketStatusSchema,
    /** As `ResolutionSchema.proposedAt`: when the result was proposed on chain. */
    proposedAt: UnixSecondsSchema.nullable(),
    /** As `ResolutionSchema.challengeEndsAt`: only while proposed and the window was read. */
    challengeEndsAt: UnixSecondsSchema.nullable(),
    /** As `ResolutionSchema.evidenceHash`: the SHA-256 written on chain, 64 hex. */
    evidenceHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
  }),
})

/**
 * `GET /api/v1/nights/{date}` (first-screen story): the final NBA games of one ET date with a
 * winner market, by tip-off. Practice never counts.
 */
export const NightSchema = z.object({
  date: z.iso.date(),
  /** The games whose winner opened at 33% or less. */
  upsets: CountSchema,
  games: z.array(NightGameSchema),
})

/** Who sent a transaction on the proof tape (docs/fleet-and-proof.md section 4.2). */
export const ProofActorKindSchema = z.enum([
  'fan',
  'reference-agent',
  'fleet-agent',
  'outside-agent',
  'bot',
  'team',
  'keeper',
])

/** One transaction on the home page's chain tape, newest first. */
export const ProofEventSchema = z.object({
  sig: SignatureSchema,
  ts: UnixSecondsSchema,
  gameId: GameIdSchema,
  home: z.string(),
  away: z.string(),
  kind: z.enum(['swap', 'propose', 'finalize']),
  actor: z.object({
    kind: ProofActorKindSchema,
    /** horagon:bot, a fleet agent's name, or an outside agent's self-chosen name; else null. */
    name: z.string().nullable(),
    /** The signer of a swap; null for the keeper's result transactions. */
    wallet: PubkeySchema.nullable(),
  }),
  /** Swaps: the team whose shares were bought or sold (home = YES). */
  side: z.enum(['home', 'away']).nullable(),
  action: z.enum(['bought', 'sold', 'swapped']).nullable(),
  /** Swaps: the absolute USDC leg. */
  usdc: AmountSchema.nullable(),
  /** Proposals and finals: who won. */
  outcome: z.enum(['home', 'away']).nullable(),
})

/**
 * `GET /api/v1/proof` (the home page's proof strip and chain tape): what Horagon has put on chain
 * on NBA markets, read from the indexer's copy of the chain. Swaps are split by who sent them,
 * each wallet classed once: the reference agent, a fleet agent, another team wallet, an outside
 * agent, another bot, then a fan. A live display: `node scripts/count-fans.mjs` is the official
 * count. Practice never counts.
 */
export const ProofSchema = z
  .object({
    asOf: UnixSecondsSchema,
    /** NBA winner markets created on chain, and those whose result is final on chain (/record). */
    markets: z.object({ created: CountSchema, final: CountSchema }),
    /** ET game dates with a market created on chain; `last` is the newest with a final result. */
    nights: z.object({
      count: CountSchema,
      first: z.iso.date().nullable(),
      last: z.iso.date().nullable(),
    }),
    txs: z.object({
      /** creates + halts + proposals + finals + recycles + swaps. */
      total: CountSchema,
      creates: CountSchema,
      halts: CountSchema,
      proposals: CountSchema,
      finals: CountSchema,
      recycles: CountSchema,
      swaps: CountSchema,
    }),
    /** Swap transactions by who sent them; sums to `txs.swaps`. */
    swaps: z.object({
      referenceAgent: CountSchema,
      fleet: CountSchema,
      outsideAgents: CountSchema,
      otherTeam: CountSchema,
      bots: CountSchema,
      fans: CountSchema,
    }),
    /** mUSDC volume: all swaps, the disclosed agents' (reference, fleet, outside), and fans'. */
    volumeUsdc: z.object({ total: AmountSchema, agents: AmountSchema, fans: AmountSchema }),
    /** Wallets with a swap that class as a fan here. */
    fans: z.object({ wallets: CountSchema }),
    /**
     * Agent wallets with a swap in the last 7 days (`trading`: reference, fleet and outside), and
     * of those, the fleet's and the outside agents'.
     */
    agents: z.object({ trading: CountSchema, fleet: CountSchema, outside: CountSchema }),
    tape: z.array(ProofEventSchema).max(40),
  })
  .refine(
    (p) =>
      p.swaps.referenceAgent +
        p.swaps.fleet +
        p.swaps.outsideAgents +
        p.swaps.otherTeam +
        p.swaps.bots +
        p.swaps.fans ===
      p.txs.swaps,
    { message: 'swaps by sender do not sum to the swap count' },
  )
  .refine((p) => p.markets.final <= p.markets.created, {
    message: 'more final results than markets',
  })

/** The calibration measure of the /agent board (docs/fleet-and-proof.md section 4.5). */
export const CALIBRATION_METHOD = 'brier-before-after-v1'

/** One agent on the /agent board. */
export const AgentBoardRowSchema = z.object({
  /** Null only for a fleet agent with no swap yet: its swaps name its wallet. */
  wallet: PubkeySchema.nullable(),
  /** horagon:bot, a fleet agent's name, or the outside agent's self-chosen memo name. */
  name: z.string(),
  kind: z.enum(['reference-agent', 'fleet-agent', 'outside-agent']),
  /** The fleet's title and one-liner, or the reference agent's; null for outside agents. */
  title: z.string().nullable(),
  strategy: z.string().nullable(),
  swaps: CountSchema,
  games: CountSchema,
  volumeUsdc: AmountSchema,
  /** First and newest swap; null for a fleet agent with no swap yet. */
  firstTs: UnixSecondsSchema.nullable(),
  lastTs: UnixSecondsSchema.nullable(),
  /**
   * Brier score of the sampled price just before and just after each scored swap, against the
   * final result, averaged; null while nothing is scored. A measurement, never a rank.
   */
  calibration: z.object({
    scored: CountSchema,
    brierBefore: z.number().min(0).max(1).nullable(),
    brierAfter: z.number().min(0).max(1).nullable(),
  }),
})

/**
 * `GET /api/v1/agents` (the /agent board): every agent that trades Horagon's NBA markets, in a
 * fixed order (the reference agent, the fleet in roster order, then outside agents by first
 * swap). Never sorted by a score: no prize, no ranking, no profit board.
 */
export const AgentsBoardSchema = z.object({
  asOf: UnixSecondsSchema,
  method: z.literal(CALIBRATION_METHOD),
  agents: z.array(AgentBoardRowSchema),
  /**
   * Every wallet docs/fleet-wallets.json names that docs/metrics-wallets.json lists as a team
   * wallet, in fleet-file order, as this API build knows them: the fleet's disclosure before its first swap, and the list the fleet
   * checks before it sends (a fleet wallet this list lacks would be shown as an outside agent).
   * Absent on older API builds.
   */
  fleetWallets: z.array(PubkeySchema).optional(),
})

export type GameStatus = z.infer<typeof GameStatusSchema>
export type MarketKind = z.infer<typeof MarketKindSchema>
export type MarketStatus = z.infer<typeof MarketStatusSchema>
export type Side = z.infer<typeof SideSchema>
export type TradeAction = z.infer<typeof TradeActionSchema>
export type Outcome = z.infer<typeof OutcomeSchema>
export type MarketSummary = z.infer<typeof MarketSummarySchema>
export type Game = z.infer<typeof GameSchema>
export type GameDetail = z.infer<typeof GameDetailSchema>
export type ClutchEvent = z.infer<typeof ClutchEventSchema>
export type ClutchWithdrawPath = z.infer<typeof ClutchWithdrawPathSchema>
export type PushSubscribeRequest = z.infer<typeof PushSubscribeRequestSchema>
export type PushTeamsRequest = z.infer<typeof PushTeamsRequestSchema>
export type PushUnsubscribeRequest = z.infer<typeof PushUnsubscribeRequestSchema>
export type PushRotateRequest = z.infer<typeof PushRotateRequestSchema>
export type PushKeyResponse = z.infer<typeof PushKeyResponseSchema>
export type PushStateResponse = z.infer<typeof PushStateResponseSchema>
export type PushRemovedResponse = z.infer<typeof PushRemovedResponseSchema>
export type GameActivity = z.infer<typeof GameActivitySchema>
/** One swap on a game's winner market and who sent it (`GameActivity.moves`). */
export type GameMove = NonNullable<GameActivity['moves']>[number]
export type TradeTally = z.infer<typeof TradeTallySchema>
export type OutsideAgents = z.infer<typeof OutsideAgentsSchema>
export type CounterpartyKind = z.infer<typeof CounterpartyKindSchema>
export type GameSwaps = z.infer<typeof GameSwapsResponseSchema>
export type GameSwap = GameSwaps['swaps'][number]
export type Resolution = z.infer<typeof ResolutionSchema>
export type GameHistory = z.infer<typeof HistorySchema>
export type MarketState = z.infer<typeof MarketStateSchema>
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>
export type Quote = z.infer<typeof QuoteSchema>
export type TradeBuildRequest = z.infer<typeof TradeBuildRequestSchema>
export type BuiltTxWire = z.infer<typeof BuiltTxWireSchema>
export type ClaimBuildResponse = z.infer<typeof ClaimBuildResponseSchema>
export type TxStatus = z.infer<typeof TxStatusSchema>
export type Position = z.infer<typeof PositionSchema>
export type PositionsResponse = z.infer<typeof PositionsResponseSchema>
export type MeStatus = z.infer<typeof MeStatusSchema>
export type MeCall = z.infer<typeof MeCallSchema>
export type MePosition = z.infer<typeof MePositionSchema>
export type MeIfWins = z.infer<typeof MeIfWinsSchema>
export type MeGame = z.infer<typeof MeGameSchema>
export type MeResponse = z.infer<typeof MeResponseSchema>
export type FaucetResponse = z.infer<typeof FaucetResponseSchema>
export type Health = z.infer<typeof HealthSchema>
export type Problem = z.infer<typeof ProblemSchema>
export type FlagsResponse = z.infer<typeof FlagsResponseSchema>
export type PracticeResponse = z.infer<typeof PracticeResponseSchema>
export type RecordResponse = z.infer<typeof RecordSchema>
export type NightPoint = z.infer<typeof NightPointSchema>
export type NightLow = z.infer<typeof NightLowSchema>
export type NightMoment = z.infer<typeof NightMomentSchema>
export type NightMoments = z.infer<typeof NightMomentsSchema>
export type NightGame = z.infer<typeof NightGameSchema>
export type Night = z.infer<typeof NightSchema>
export type ProofActorKind = z.infer<typeof ProofActorKindSchema>
export type ProofEvent = z.infer<typeof ProofEventSchema>
export type Proof = z.infer<typeof ProofSchema>
export type AgentBoardRow = z.infer<typeof AgentBoardRowSchema>
export type AgentsBoard = z.infer<typeof AgentsBoardSchema>

/** On-chain `GameMarket.kind` <-> API name. */
export const MARKET_KIND_CODE: Readonly<Record<MarketKind, 0 | 1>> = { winner: 0, 'second-half': 1 }
export const marketKindName = (code: number): MarketKind => (code === 1 ? 'second-half' : 'winner')

/** Home = YES (the home team wins), away = NO. */
export function swapDirectionFor(side: Side, action: TradeAction): SwapDirection {
  if (action === 'buy') return side === 'home' ? 'usdcToYes' : 'usdcToNo'
  return side === 'home' ? 'yesToUsdc' : 'noToUsdc'
}
