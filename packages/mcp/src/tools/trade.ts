// A call from a local wallet: build the devnet swap transaction, simulate it, and (only when the
// user turned it on and confirmed) send it. Every transaction built here carries the
// `horagon:bot` memo, so a call an AI agent makes is counted as a bot, never as a fan.
import {
  assertNotMainnetGenesis,
  ataAddress,
  buildTradeTransaction,
  decodeMarketAccount,
  deriveNoMint,
  deriveYesMint,
  formatAmount,
  HoragonError,
  liveMarket,
  parseAmount,
  quoteSwap,
  swapDirectionFor,
  toPoolState,
  tradeAtas,
} from '@horagon/sdk'
import { type Keypair, PublicKey, type VersionedTransaction } from '@solana/web3.js'
import { tokenAmount } from '../chain'
import { isMainnetUrl } from '../config'
import type { Deps } from '../deps'
import { PLAY_MONEY, pct } from '../format'
import { matchup, toolResult, winnerMarket } from './common'

export const PREPARE_CALL_DESCRIPTION =
  'Prepare a call on a Horagon winner market (play money on Solana devnet) from a local wallet: quotes the swap from the pm-AMM account read on chain, builds the devnet swap transaction (with the horagon:bot memo, so the call counts as a bot, not a fan), runs simulateTransaction and returns the simulation result and the expected fill. It never signs and never sends. Give keypairPath (a Solana CLI keypair file; only its public key is used here) or wallet (a public key).'

export const SEND_CALL_DESCRIPTION =
  'Send a call on a Horagon winner market (play money on Solana devnet): builds and simulates the swap like prepare_call, then signs it with the keypair file at keypairPath and sends it. Only available because HORAGON_ALLOW_SEND=1 is set; needs confirm: true; refuses a mainnet RPC. The key is never logged or returned. The transaction carries the horagon:bot memo, so it counts as a bot call, never as a fan.'

export interface CallInput {
  gameId: string
  side: 'home' | 'away'
  amountUsdc: string
  keypairPath?: string | undefined
  wallet?: string | undefined
  slippageBps?: number | undefined
}

interface Built {
  game: { id: string; home: string; away: string }
  market: string
  owner: PublicKey
  tx: VersionedTransaction
  blockhash: { blockhash: string; lastValidBlockHeight: number }
  quote: ReturnType<typeof quoteSwap>
  outAta: PublicKey
  usdcAta: PublicKey
  pre: { usdc: bigint | null; out: bigint | null }
  createdAtas: number
}

type BuildResult = { built: Built } | { closed: string; game: Built['game']; market: string }

async function buildCall(deps: Deps, input: CallInput, owner: PublicKey): Promise<BuildResult> {
  const amountIn = parseAmount(input.amountUsdc, 'amountUsdc')
  const game = await deps.api.game(input.gameId)
  const m = winnerMarket(game)
  const g = { id: game.id, home: game.home, away: game.away }
  if (m.status !== 'open') {
    return { closed: `the market is ${m.status}: calls are closed`, game: g, market: m.pubkey }
  }
  const marketKey = new PublicKey(m.pubkey)
  const info = await deps.rpc.getAccountInfo(marketKey, 'confirmed')
  if (!info) throw new HoragonError('NOT_FOUND', `market ${m.pubkey} not found on chain`)
  const acct = decodeMarketAccount(info)
  const now = deps.now()
  const live = liveMarket(acct, now)
  if (live.closed || live.price === null) {
    return { closed: 'the market no longer trades on chain', game: g, market: m.pubkey }
  }
  const direction = swapDirectionFor(input.side, 'buy')
  const quote = quoteSwap({
    pool: toPoolState(acct),
    direction,
    amountIn,
    now,
    ...(input.slippageBps === undefined ? {} : { slippageBps: input.slippageBps }),
  })
  const swap = {
    user: owner,
    market: marketKey,
    collateralMint: acct.collateralMint,
    authority: acct.authority,
    direction,
    amountIn,
    minOut: quote.minOut,
  }
  const atas = tradeAtas(swap)
  const existing = await deps.rpc.getMultipleAccountsInfo(atas.map(ataAddress), 'confirmed')
  const createAtas = atas.filter((_, i) => !existing[i])
  const usdcAta = ataAddress({ owner, mint: acct.collateralMint })
  const outMint = input.side === 'home' ? deriveYesMint(marketKey) : deriveNoMint(marketKey)
  const outAta = ataAddress({ owner, mint: outMint })
  const blockhash = await deps.rpc.getLatestBlockhash('confirmed')
  const tx = buildTradeTransaction({
    feePayer: owner,
    recentBlockhash: blockhash.blockhash,
    swap,
    createAtas,
    botMemo: true,
  })
  return {
    built: {
      game: g,
      market: m.pubkey,
      owner,
      tx,
      blockhash,
      quote,
      outAta,
      usdcAta,
      pre: {
        usdc: tokenAmount(existing[0]?.data),
        out: tokenAmount(existing[input.side === 'home' ? 1 : 2]?.data),
      },
      createdAtas: createAtas.length,
    },
  }
}

async function simulate(deps: Deps, b: Built) {
  const sim = await deps.rpc.simulateTransaction(b.tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: 'confirmed',
    accounts: { encoding: 'base64', addresses: [b.usdcAta.toBase58(), b.outAta.toBase58()] },
  })
  const v = sim.value
  const post = (i: number) => {
    const a = v.accounts?.[i]
    return a?.data[0] ? tokenAmount(Buffer.from(a.data[0], 'base64')) : null
  }
  const postUsdc = post(0)
  const postOut = post(1)
  const ok = v.err === null
  return {
    ok,
    error: v.err,
    unitsConsumed: v.unitsConsumed ?? null,
    logs: (v.logs ?? []).slice(-12),
    fill:
      ok && postOut !== null && postUsdc !== null
        ? {
            shares: formatAmount(postOut - (b.pre.out ?? 0n)),
            spentUsdc: formatAmount((b.pre.usdc ?? 0n) - postUsdc),
          }
        : null,
  }
}

function quoteFacts(b: Built, side: 'home' | 'away') {
  const sideChance = (p: number) => (side === 'home' ? p : 1 - p)
  return {
    side,
    team: side === 'home' ? b.game.home : b.game.away,
    amountUsdc: formatAmount(b.quote.amountIn),
    expectedShares: formatAmount(b.quote.amountOut),
    minShares: formatAmount(b.quote.minOut),
    feeUsdc: formatAmount(b.quote.fee),
    avgPrice: b.quote.avgPrice,
    chanceBefore: sideChance(b.quote.priceBefore),
    chanceAfter: sideChance(b.quote.priceAfter),
    priceImpactBps: b.quote.priceImpactBps,
  }
}

async function ownerOf(
  deps: Deps,
  input: CallInput,
): Promise<{ owner: PublicKey; from: string; keypair?: Keypair }> {
  const path = input.keypairPath ?? deps.config.keypairPath
  if (path) {
    const keypair = await deps.readKeypair(path)
    return { owner: keypair.publicKey, from: 'keypair file', keypair }
  }
  if (input.wallet) return { owner: new PublicKey(input.wallet), from: 'public key' }
  throw new HoragonError(
    'INVALID_INPUT',
    'Give keypairPath (or set HORAGON_KEYPAIR_PATH) or wallet',
  )
}

export async function prepareCall(deps: Deps, input: CallInput) {
  const { owner, from } = await ownerOf(deps, input)
  const r = await buildCall(deps, input, owner)
  if ('closed' in r) {
    return toolResult(
      `${r.game.id} ${matchup(r.game)}: nothing built, ${r.closed}. ${PLAY_MONEY}`,
      {
        gameId: r.game.id,
        market: r.market,
        built: false,
        reason: r.closed,
        sent: false,
        notice: PLAY_MONEY,
      },
    )
  }
  const b = r.built
  const sim = await simulate(deps, b)
  const q = quoteFacts(b, input.side)
  const summary = [
    `${b.game.id} ${matchup(b.game)}: a call on ${q.team} for ${q.amountUsdc} mUSDC from ${owner.toBase58()} (${from}). Nothing was signed or sent.`,
    `Expected fill: ${q.expectedShares} ${q.team} shares (at least ${q.minShares} with slippage), average ${q.avgPrice.toFixed(4)} mUSDC per share, fee ${q.feeUsdc} mUSDC; ${q.team} chance ${pct(q.chanceBefore)} -> ${pct(q.chanceAfter)}.`,
    sim.ok
      ? `Simulation passed (${sim.unitsConsumed ?? '?'} compute units)${sim.fill ? `: the wallet would receive ${sim.fill.shares} shares for ${sim.fill.spentUsdc} mUSDC` : ''}.`
      : `Simulation failed: ${JSON.stringify(sim.error)}. Last logs: ${sim.logs.slice(-3).join(' | ')}`,
    'The transaction carries the horagon:bot memo, so this wallet counts as a bot, not a fan.',
    PLAY_MONEY,
  ].join('\n')
  return toolResult(summary, {
    gameId: b.game.id,
    market: b.market,
    wallet: owner.toBase58(),
    built: true,
    sent: false,
    quote: q,
    simulation: sim,
    atasCreated: b.createdAtas,
    botMemo: true,
    unsignedTx: Buffer.from(b.tx.serialize()).toString('base64'),
    notice: PLAY_MONEY,
  })
}

export async function sendCall(deps: Deps, input: CallInput & { confirm?: boolean | undefined }) {
  if (!deps.config.allowSend) {
    throw new HoragonError(
      'INVALID_INPUT',
      'send_call is off: the user must set HORAGON_ALLOW_SEND=1',
    )
  }
  if (input.confirm !== true) {
    throw new HoragonError('INVALID_INPUT', 'send_call needs confirm: true from the user')
  }
  if (isMainnetUrl(deps.config.rpcUrl)) {
    throw new HoragonError('MAINNET_DISABLED', 'The RPC URL names mainnet; Horagon is devnet only')
  }
  await assertNotMainnetGenesis(deps.rpc)
  const path = input.keypairPath ?? deps.config.keypairPath
  if (!path) throw new HoragonError('INVALID_INPUT', 'send_call needs keypairPath')
  const keypair = await deps.readKeypair(path)
  const r = await buildCall(deps, input, keypair.publicKey)
  if ('closed' in r) throw new HoragonError('MARKET_CLOSED', `Not sent: ${r.closed}`)
  const b = r.built
  const sim = await simulate(deps, b)
  if (!sim.ok) {
    throw new HoragonError(
      'INVALID_INPUT',
      `Not sent: the simulation failed (${JSON.stringify(sim.error)})`,
    )
  }
  b.tx.sign([keypair])
  const signature = await deps.rpc.sendRawTransaction(b.tx.serialize(), { maxRetries: 3 })
  const confirmed = await deps.rpc.confirmTransaction({ signature, ...b.blockhash }, 'confirmed')
  const q = quoteFacts(b, input.side)
  const ok = confirmed.value.err === null
  return toolResult(
    [
      `${b.game.id} ${matchup(b.game)}: sent a call on ${q.team} for ${q.amountUsdc} mUSDC from ${keypair.publicKey.toBase58()}: ${ok ? 'confirmed' : `failed on chain (${JSON.stringify(confirmed.value.err)})`}.`,
      `Signature ${signature} (https://explorer.solana.com/tx/${signature}?cluster=devnet).`,
      'The transaction carries the horagon:bot memo, so this wallet counts as a bot, not a fan.',
      PLAY_MONEY,
    ].join('\n'),
    {
      gameId: b.game.id,
      market: b.market,
      wallet: keypair.publicKey.toBase58(),
      sent: true,
      confirmed: ok,
      signature,
      error: confirmed.value.err,
      quote: q,
      botMemo: true,
      notice: PLAY_MONEY,
    },
  )
}
