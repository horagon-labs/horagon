// One round: tonight's live NBA winner markets, each read on chain, each put to the strategy
// between the guards, each call sized, then logged (dry run) or built, signed and sent with the
// agent's own key (live). The trade is built here with the SDK's builder from the market
// account read on chain; the API is read for the games, the model's age and the positions.
import {
  type AtaSpec,
  ataAddress,
  buildTradeTransaction,
  DEVNET_MUSDC_MINT,
  decodeMarketAccount,
  type Game,
  type HoragonClient,
  liveMarket,
  MAX_TX_BYTES,
  type MarketAccount,
  PM_AMM_PROGRAM_ID,
  type Position,
  parseAmount,
  pmAmmInstructionName,
  toPoolState,
  tradeAtas,
} from '@horagon/sdk'
import {
  type Connection,
  type Keypair,
  PublicKey,
  SendTransactionError,
  VersionedTransaction,
} from '@solana/web3.js'
import { base58Encode } from './base58'
import { gameClock, regulationSecsLeft, utc } from './clock'
import { CLAIM_EVERY_SECS, MIN_SWAP_USDC, type RunConfig } from './config'
import { type Frame, frameSkip, type Mode, type SkipReason } from './guards'
import { type Ledger, marketTotals, type SendStatus } from './ledger'
import { directionOf, sidePrice, sizeBuy } from './size'
import { type Call, CallSchema, type Strategy, type StrategyInput } from './strategy'

const RAW = 1_000_000
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'

export type RunnerApi = {
  games: Pick<HoragonClient['games'], 'list' | 'get' | 'history'>
  claims: Pick<HoragonClient['claims'], 'build'>
} & Pick<HoragonClient, 'portfolio' | 'practice'>

export type RunnerConnection = Pick<
  Connection,
  'getMultipleAccountsInfo' | 'getLatestBlockhash' | 'sendRawTransaction' | 'confirmTransaction'
>

export interface RunnerDeps {
  api: RunnerApi
  connection: RunnerConnection
  strategy: Strategy
  /** The agent name its swaps carry (agent:<name>). */
  name: string
  /** The agent's own key: required live; a dry run without one reads no balance or position. */
  agent: Keypair | null
  mode: Mode
  config: RunConfig
  ledger: Ledger
  /** Unix seconds. */
  now: () => number
  log: (line: string) => void
}

export interface Decision {
  gameId: string
  market: string | null
  skip?:
    | SkipReason
    | 'not-nba-winner'
    | 'bad-account'
    | 'no-call'
    | 'strategy-error'
    | 'sizing'
    | 'error'
  detail?: string
  call?: Call & { amountUsdc: number; minOut: string; priceAfter: number }
  sig?: string
  status?: SendStatus | 'dry-run'
}

/** The tip-off of an API game, unix seconds. */
const tipoffOf = (g: Game) => Math.floor(Date.parse(g.scheduledTipoff) / 1000)

const fmtUsdc = (n: number) => (Math.round(n * 1e6) / 1e6).toString()

export class Runner {
  private lastClaimAt: number | null = null
  private dryCount = 0

  constructor(private readonly d: RunnerDeps) {
    if (d.mode.live && !d.agent) throw new Error('Live mode needs the agent key')
    if (d.mode.live && d.mode.practice) throw new Error('Practice is dry run only')
  }

  private line(gameLabel: string, text: string) {
    this.d.log(`${utc(this.d.now())} ${gameLabel} ${text}`)
  }

  /** The games this round looks at: tonight's live NBA games, or the Practice run (dry run). */
  private async games(): Promise<Game[]> {
    if (this.d.mode.practice) {
      const p = await this.d.api.practice()
      return p.current && p.current.status === 'live' ? [p.current] : []
    }
    return this.d.api.games.list({ status: 'live' })
  }

  async round(): Promise<Decision[]> {
    const games = await this.games()
    const league = this.d.mode.practice ? 'PRACTICE' : 'NBA'
    // One winner market per game; its status is a guard (market-not-open), not a filter.
    const picked = games.flatMap((g) => {
      const m = g.markets.find((x) => x.kind === 'winner')
      return g.league === league && m ? [{ game: g, summary: m }] : []
    })
    const out: Decision[] = []
    for (const g of games) {
      if (!picked.some((p) => p.game.id === g.id)) {
        out.push({ gameId: g.id, market: null, skip: 'not-nba-winner' })
      }
    }
    if (picked.length === 0) {
      this.d.log(`${utc(this.d.now())} no live ${league} winner market open; waiting`)
      return out
    }
    const infos = await this.d.connection.getMultipleAccountsInfo(
      picked.map((p) => new PublicKey(p.summary.pubkey)),
    )
    const wallet = this.d.agent?.publicKey.toBase58()
    const portfolio = wallet ? await this.d.api.portfolio(wallet) : null
    let balanceRaw =
      portfolio?.usdcBalance === null || portfolio === null
        ? null
        : parseAmount(portfolio.usdcBalance)
    for (const [i, p] of picked.entries()) {
      const info = infos[i]
      const label = `${p.game.away}@${p.game.home}`
      let account: MarketAccount
      try {
        if (!info) throw new Error('no account')
        if (!info.owner.equals(PM_AMM_PROGRAM_ID)) throw new Error('not owned by pm-AMM')
        account = decodeMarketAccount(info)
        if (!account.collateralMint.equals(DEVNET_MUSDC_MINT)) throw new Error('not mUSDC')
      } catch (err) {
        const detail = (err as Error).message
        this.line(label, `skip bad-account (${detail})`)
        out.push({ gameId: p.game.id, market: p.summary.pubkey, skip: 'bad-account', detail })
        continue
      }
      let d: Decision
      try {
        d = await this.decideOne(
          p.game,
          p.summary.pubkey,
          p.summary.status,
          account,
          portfolio?.positions ?? [],
          balanceRaw,
        )
      } catch (err) {
        const detail = (err as Error).message
        this.line(label, `skip error (${detail})`)
        d = { gameId: p.game.id, market: p.summary.pubkey, skip: 'error', detail }
      }
      out.push(d)
      if (d.call && balanceRaw !== null && d.status !== 'failed') {
        balanceRaw -= BigInt(Math.round(d.call.amountUsdc * RAW))
      }
    }
    if (this.d.mode.live) await this.maybeClaim()
    return out
  }

  private async modelAge(gameId: string, now: number): Promise<number | null> {
    // The newest model snapshot: the keeper writes one with every model change. The game's
    // updatedAt also moves on schedule passes, so it is not the model's age.
    const h = await this.d.api.games.history(gameId)
    let newest: number | null = null
    for (const s of h.snapshots) {
      if (s.modelProb !== null && (newest === null || s.ts > newest)) newest = s.ts
    }
    return newest === null ? null : Math.max(0, now - newest)
  }

  private frameOf(
    g: Game,
    marketStatus: string,
    account: MarketAccount,
    now: number,
    modelAgeSecs: number | null,
    ownLast: number | null,
    left: { usdc: number; swaps: number },
  ): Frame {
    const live = liveMarket(account, now)
    return {
      now,
      gameStatus: g.status,
      tipoff: tipoffOf(g),
      period: g.period,
      clockSecs: g.clockSecs,
      marketStatus,
      marketClosed: live.closed,
      endTs: account.endTs,
      homePrice: live.price,
      model: g.modelProb,
      modelAgeSecs,
      lastOwnSwapAt: ownLast,
      usdcLeft: left.usdc,
      swapsLeft: left.swaps,
    }
  }

  private async decideOne(
    g: Game,
    market: string,
    marketStatus: string,
    account: MarketAccount,
    positions: readonly Position[],
    balanceRaw: bigint | null,
  ): Promise<Decision> {
    const label = `${g.away}@${g.home} ${gameClock(g.period, g.clockSecs)}`
    const caps = this.d.config.caps
    const skip = (reason: Decision['skip'], detail?: string): Decision => {
      this.line(label, `skip ${reason}${detail ? ` (${detail})` : ''}`)
      return { gameId: g.id, market, skip: reason, ...(detail ? { detail } : {}) }
    }
    const totals = () => marketTotals(this.d.ledger.lines(), market)
    const leftOf = (t: ReturnType<typeof totals>) => ({
      usdc: caps.perGame - Number(t.spentRaw) / RAW,
      swaps: caps.swapsPerGame - t.swaps,
    })
    let now = this.d.now()
    let t = totals()
    // The guards that need no API read first; the model's age only for a market that may trade.
    const frame = (at: number, ageSecs: number | null) =>
      frameSkip(this.frameOf(g, marketStatus, account, at, ageSecs, t.lastSwapAt, leftOf(t)))
    const pre = frame(now, 0)
    if (pre) return skip(pre)
    const ageSecs = await this.modelAge(g.id, now)
    const before = frame(now, ageSecs)
    if (before) return skip(before)

    const live = liveMarket(account, now)
    const homePrice = live.price as number
    const mine = positions.filter((x) => x.market === market)
    const shares = (side: 'home' | 'away') =>
      mine.filter((x) => x.side === side).reduce((s, x) => s + Number(x.shares), 0)
    const left = leftOf(t)
    const input: StrategyInput = {
      now,
      game: {
        id: g.id,
        league: g.league,
        home: g.home,
        away: g.away,
        status: g.status,
        period: g.period,
        clockSecs: g.clockSecs,
        homeScore: g.homeScore,
        awayScore: g.awayScore,
        tipoff: tipoffOf(g),
      },
      market: {
        pubkey: market,
        endTs: account.endTs,
        homePrice,
        liquidityUsdc: live.liquidity / RAW,
      },
      model: { home: g.modelProb, ageSecs },
      timeLeft: {
        marketSecs: account.endTs - now,
        gameSecs: regulationSecsLeft(g.period, g.clockSecs),
      },
      position: {
        homeShares: shares('home'),
        awayShares: shares('away'),
        spentUsdc: Number(t.spentRaw) / RAW,
        swaps: t.swaps,
        lastSwapAt: t.lastSwapAt,
      },
      caps: { usdcLeft: left.usdc, swapsLeft: left.swaps, perSwapMax: caps.perSwap },
    }
    let raw: unknown
    try {
      raw = await this.d.strategy.decide(input)
    } catch (err) {
      return skip('strategy-error', (err as Error).message)
    }
    if (raw === null || raw === undefined) return skip('no-call')
    const parsed = CallSchema.safeParse(raw)
    if (!parsed.success) return skip('strategy-error', 'not a Call')
    const call = parsed.data

    // The guards again, after the strategy: time moved, and the ledger may have.
    now = this.d.now()
    t = totals()
    const after = frame(now, ageSecs === null ? null : ageSecs + (now - input.now))
    if (after) return skip(after)

    const l2 = leftOf(t)
    let maxUsdc = Math.min(call.usdc, caps.perSwap, l2.usdc)
    if (balanceRaw !== null) maxUsdc = Math.min(maxUsdc, Number(balanceRaw) / RAW)
    const sized = sizeBuy({
      pool: toPoolState(account),
      side: call.side,
      maxRaw: BigInt(Math.floor(Math.max(0, maxUsdc) * RAW)),
      minRaw: BigInt(MIN_SWAP_USDC * RAW),
      ...(call.maxPrice === undefined ? {} : { maxPrice: call.maxPrice }),
      now,
      slippageBps: this.d.config.slippageBps,
    })
    if (!sized.ok) return skip('sizing', sized.reason)
    const amountUsdc = Number(sized.amountIn) / RAW
    const priceAfter = sidePrice(call.side, sized.quote.priceAfter)
    const desc = `call ${call.side} ${fmtUsdc(amountUsdc)} mUSDC, ${call.side} price ${sidePrice(call.side, homePrice).toFixed(3)} -> ${priceAfter.toFixed(3)}${call.maxPrice === undefined ? '' : ` (max ${call.maxPrice})`}: ${call.reason}`
    const decided = {
      ...call,
      amountUsdc,
      minOut: sized.quote.minOut.toString(),
      priceAfter,
    }
    if (!this.d.mode.live) {
      // The dry run keeps its would-be call in its own memory ledger: caps and cooldown hold.
      this.d.ledger.append({
        type: 'send',
        ts: now,
        kind: 'swap',
        gameId: g.id,
        market,
        side: call.side,
        amountIn: sized.amountIn.toString(),
        sig: `dry-run-${++this.dryCount}`,
        status: 'sending',
      })
      this.line(label, `${desc} [dry run: not sent]`)
      return { gameId: g.id, market, call: decided, status: 'dry-run' }
    }
    const sent = await this.sendSwap(
      g.id,
      market,
      account,
      call.side,
      sized.amountIn,
      sized.quote.minOut,
    )
    this.line(label, `${desc} [${sent.status} ${sent.sig}]`)
    return { gameId: g.id, market, call: decided, sig: sent.sig, status: sent.status }
  }

  private async sendSwap(
    gameId: string,
    market: string,
    account: MarketAccount,
    side: 'home' | 'away',
    amountIn: bigint,
    minOut: bigint,
  ): Promise<{ sig: string; status: SendStatus }> {
    const agent = this.d.agent as Keypair
    const swap = {
      user: agent.publicKey,
      market: new PublicKey(market),
      collateralMint: account.collateralMint,
      authority: account.authority,
      direction: directionOf(side),
      amountIn,
      minOut,
    }
    const atas = tradeAtas(swap)
    const ataInfos = await this.d.connection.getMultipleAccountsInfo(atas.map(ataAddress))
    const createAtas: AtaSpec[] = atas.filter((_, i) => !ataInfos[i])
    const { blockhash, lastValidBlockHeight } =
      await this.d.connection.getLatestBlockhash('confirmed')
    const tx = buildTradeTransaction({
      feePayer: agent.publicKey,
      recentBlockhash: blockhash,
      swap,
      createAtas,
      botMemo: true,
      agentName: this.d.name,
    })
    tx.sign([agent])
    const bytes = tx.serialize()
    if (bytes.length > MAX_TX_BYTES) throw new Error(`transaction too large: ${bytes.length} bytes`)
    const sig = base58Encode(tx.signatures[0] as Uint8Array)
    return this.send(bytes, sig, blockhash, lastValidBlockHeight, {
      kind: 'swap',
      gameId,
      market,
      side,
      amountIn: amountIn.toString(),
    })
  }

  /** Ledger line first, then the send, then its outcome. */
  private async send(
    bytes: Uint8Array,
    sig: string,
    blockhash: string,
    lastValidBlockHeight: number,
    what: {
      kind: 'swap' | 'claim'
      gameId: string
      market: string
      side: 'home' | 'away' | null
      amountIn: string
    },
  ): Promise<{ sig: string; status: SendStatus }> {
    this.d.ledger.append({ type: 'send', ts: this.d.now(), ...what, sig, status: 'sending' })
    let status: SendStatus
    try {
      await this.d.connection.sendRawTransaction(bytes, { maxRetries: 3 })
      try {
        const res = await this.d.connection.confirmTransaction(
          { signature: sig, blockhash, lastValidBlockHeight },
          'confirmed',
        )
        status = res.value.err ? 'failed' : 'confirmed'
      } catch {
        status = 'unknown'
      }
    } catch (err) {
      // Refused by the RPC's preflight: never sent. Anything else may have reached the network.
      status = err instanceof SendTransactionError ? 'failed' : 'unknown'
    }
    this.d.ledger.append({ type: 'status', ts: this.d.now(), sig, status })
    return { sig, status }
  }

  /** Every 10 minutes in live mode: the API builds the claims (sponsored: false), the agent signs. */
  async maybeClaim(): Promise<void> {
    const now = this.d.now()
    if (this.lastClaimAt !== null && now - this.lastClaimAt < CLAIM_EVERY_SECS) return
    this.lastClaimAt = now
    const agent = this.d.agent as Keypair
    let built: Awaited<ReturnType<RunnerApi['claims']['build']>>
    try {
      built = await this.d.api.claims.build({
        wallet: agent.publicKey.toBase58(),
        sponsored: false,
      })
    } catch (err) {
      this.d.log(`${utc(now)} claim build failed: ${(err as Error).message}`)
      return
    }
    for (const [i, wire] of built.txs.entries()) {
      const tx = VersionedTransaction.deserialize(Buffer.from(wire.tx, 'base64'))
      const problem = claimProblem(tx, agent.publicKey)
      if (problem) {
        this.d.log(`${utc(now)} claim refused: ${problem}`)
        continue
      }
      // A fresh blockhash of the agent's own RPC, so the confirmation knows when it expires.
      const { blockhash, lastValidBlockHeight } =
        await this.d.connection.getLatestBlockhash('confirmed')
      tx.message.recentBlockhash = blockhash
      tx.sign([agent])
      const sig = base58Encode(tx.signatures[0] as Uint8Array)
      const r = await this.send(tx.serialize(), sig, blockhash, lastValidBlockHeight, {
        kind: 'claim',
        gameId: '',
        market: built.markets[i] ?? '',
        side: null,
        amountIn: '0',
      })
      this.d.log(`${utc(this.d.now())} claim ${built.markets[i] ?? ''} [${r.status} ${r.sig}]`)
    }
  }
}

/**
 * Why the agent will not sign an API-built claim, or null: it must pay its own fee, be the only
 * signer, and hold only what the SDK's claim builder emits: ATA CreateIdempotent and pm-AMM
 * claim_winnings. Anything else (a swap, a liquidity move, a transfer, a priority fee) is
 * refused, so an API at another --api address cannot spend past the caps through a claim.
 */
export function claimProblem(tx: VersionedTransaction, agent: PublicKey): string | null {
  const keys = tx.message.staticAccountKeys
  if (tx.message.header.numRequiredSignatures !== 1) return 'it needs another signer'
  if (!keys[0]?.equals(agent)) return 'its fee payer is not the agent'
  if (tx.message.compiledInstructions.length === 0) return 'it holds no instruction'
  for (const ix of tx.message.compiledInstructions) {
    const program = keys[ix.programIdIndex]
    if (program?.equals(PM_AMM_PROGRAM_ID)) {
      const name = pmAmmInstructionName(ix.data)
      if (name !== 'claimWinnings') return `it calls pm-AMM ${name ?? 'with unknown data'}`
      continue
    }
    if (program?.toBase58() === ATA_PROGRAM) {
      // CreateIdempotent is the one-byte instruction [1].
      if (ix.data.length !== 1 || ix.data[0] !== 1)
        return 'it calls ATA other than CreateIdempotent'
      continue
    }
    return `it calls ${program?.toBase58() ?? 'an unknown program'}`
  }
  return null
}
