// The Clutch deposit's compute on devnet itself, by READ-ONLY simulation (docs/clutch-window.md
// 2.1 measured it on a local chain; devnet halts had run heavier there). It builds the SHIPPED
// deposit transaction exactly as `depositReserve` hands it to the TxSender: the sender's two
// compute-budget instructions (DEPOSIT_COMPUTE_UNITS, the default PRIORITY_MICROLAMPORTS) and
// `depositInstructions` from src/clutch/reserve.ts (ATA x3, the guard swap, `deposit_liquidity`)
// with CLUTCH_DEFAULTS' amount and guard, payer and signer the attestor's PUBLIC key from
// docs/metrics-wallets.json. Then `simulateTransaction` with sigVerify false and
// replaceRecentBlockhash true. Two more simulations split the cost: the guard swap alone and
// `deposit_liquidity` alone (each the first pm-AMM instruction of its transaction, so each pays
// the pool's time update), and the logs of the full one give each top-level instruction's share.
//
// Nothing is signed and nothing is sent: no private key is read, the only RPC calls are account
// reads and simulateTransaction. If the attestor cannot pay (mUSDC or SOL), the same build is
// simulated with the treasury-role team wallet as payer and owner, and the row says so.
//
// How to run (after pnpm turbo run build --filter=@horagon/keeper..., for the SDK's dist):
//   pnpm --filter @horagon/keeper exec tsx scripts/clutch-devnet-sim.ts <market pubkey | game id>
//   pnpm --filter @horagon/keeper exec tsx scripts/clutch-devnet-sim.ts watch [minutes] [out.jsonl]
// `watch` polls the public API (GET /games and GET /practice) and measures every open market
// once a minute while one is open, every 3 minutes otherwise, appending one JSON row per
// measurement to out.jsonl when given. CLUTCH_SIM_RPC replaces https://api.devnet.solana.com and
// HORAGON_API_BASE replaces https://www.horagon.xyz/api/v1.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEVNET_MUSDC_MINT,
  decodeMarketAccount,
  failedProgramError,
  HoragonProgram,
  liveMarket,
  type MarketAccount,
  PM_AMM_PROGRAM_ID,
} from '@horagon/sdk'
import {
  ComputeBudgetProgram,
  Connection,
  type Keypair,
  PublicKey,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import { DEFAULT_CLUTCH_SETTINGS } from '../src/clutch/config'
import {
  blocked,
  type ClutchDeps,
  DEPOSIT_COMPUTE_UNITS,
  depositInstructions,
  type PreRead,
  preRead,
  USDC,
} from '../src/clutch/reserve'
import { REPO_DIR } from '../src/config'

const RPC = process.env.CLUTCH_SIM_RPC ?? 'https://api.devnet.solana.com'
const API = (process.env.HORAGON_API_BASE ?? 'https://www.horagon.xyz/api/v1').replace(/\/$/, '')
/** The keeper's PRIORITY_MICROLAMPORTS default (src/config.ts); it does not change the CU. */
const PRIORITY_MICROLAMPORTS = 10_000
/** Any valid base58 hash: replaceRecentBlockhash swaps in a fresh one. */
const PLACEHOLDER_BLOCKHASH = '11111111111111111111111111111111'

const connection = new Connection(RPC, 'confirmed')
const program = new HoragonProgram({ collateralMint: DEVNET_MUSDC_MINT })
const settings = { ...DEFAULT_CLUTCH_SETTINGS }

function teamWallet(role: string): PublicKey {
  const file = join(REPO_DIR, 'docs', 'metrics-wallets.json')
  const json = JSON.parse(readFileSync(file, 'utf8')) as {
    teamWallets: { pubkey: string; role: string }[]
  }
  const w = json.teamWallets.find((x) => x.role === role)
  if (!w) throw new Error(`no ${role} wallet in docs/metrics-wallets.json`)
  return new PublicKey(w.pubkey)
}

/** Only `publicKey` of the attestor is ever read by the builders below. */
const publicOnly = (pk: PublicKey) => ({ publicKey: pk }) as unknown as Keypair

function depsFor(payer: PublicKey): ClutchDeps {
  return {
    program,
    attestor: publicOnly(payer),
    sender: { connection },
  } as unknown as ClutchDeps
}

interface IxCost {
  program: string
  units: number
}

interface SimResult {
  units: number | null
  err: string | null
  failed: string | null
  /** Each top-level instruction's consumption, from the logs. */
  perIx: IxCost[]
  logsTail: string[]
}

const short = (p: string) =>
  p === PM_AMM_PROGRAM_ID.toBase58()
    ? 'pm-amm'
    : p === ComputeBudgetProgram.programId.toBase58()
      ? 'compute'
      : p.startsWith('ATokenGP')
        ? 'ata'
        : p.startsWith('Tokenkeg')
          ? 'token'
          : p.slice(0, 8)

function topLevelCosts(logs: readonly string[]): IxCost[] {
  const out: IxCost[] = []
  let depth = 0
  for (const line of logs) {
    const inv = /^Program (\S+) invoke \[(\d+)\]$/.exec(line)
    if (inv) {
      depth = Number(inv[2])
      continue
    }
    const used = /^Program (\S+) consumed (\d+) of \d+ compute units$/.exec(line)
    if (used && depth === 1) out.push({ program: short(used[1] as string), units: Number(used[2]) })
    if (/^Program (\S+) (success|failed)/.test(line)) depth = Math.max(0, depth - 1)
  }
  return out
}

async function simulate(payer: PublicKey, ixs: TransactionInstruction[]): Promise<SimResult> {
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: PLACEHOLDER_BLOCKHASH,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: DEPOSIT_COMPUTE_UNITS }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }),
      ...ixs,
    ],
  }).compileToV0Message()
  const tx = new VersionedTransaction(message)
  const sim = await connection.simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: 'confirmed',
  })
  const logs = sim.value.logs ?? []
  const f = sim.value.err ? failedProgramError(logs) : undefined
  return {
    units: sim.value.unitsConsumed ?? null,
    err: sim.value.err ? JSON.stringify(sim.value.err) : null,
    failed: f ? `${f.program} ${f.code}${f.name ? ` ${f.name}` : ''}` : null,
    perIx: topLevelCosts(logs),
    logsTail: logs.slice(-6),
  }
}

/** A failure that says the payer could not pay, not that the compute ran out. */
const forFunds = (r: SimResult) =>
  r.err !== null &&
  !r.logsTail.some((l) => /exceeded CUs meter|computational budget exceeded/i.test(l)) &&
  (r.logsTail.some((l) => /insufficient (funds|lamports)/i.test(l)) ||
    /InsufficientFundsFor|AccountNotFound/.test(r.err) ||
    r.failed === 'other 1')

export interface Row {
  at: string
  market: string
  gameId: string | null
  slot: number
  chainTime: number
  yesPrice: number | null
  secsSinceAccrual: number
  secsToEnd: number
  blocked: string | null
  payer: 'attestor' | 'treasury'
  payerUsdc: number
  full: SimResult
  guardOnly: SimResult
  depositOnly: SimResult
}

async function measureWith(
  marketKey: PublicKey,
  gameId: string | null,
  role: 'attestor' | 'treasury',
): Promise<Row> {
  const info = await connection.getAccountInfo(marketKey, 'confirmed')
  if (!info) throw new Error(`no account at ${marketKey.toBase58()}`)
  const pool0: MarketAccount = decodeMarketAccount(info)
  if (!program.addresses(pool0.marketId).market.equals(marketKey))
    throw new Error('the market is not a Horagon pm-AMM pool')
  const payer = teamWallet(role)
  const d = depsFor(payer)
  const r: PreRead = await preRead(d, pool0.marketId)
  if (!r.pool) throw new Error('the pool did not answer')
  const pool = r.pool
  const amount = BigInt(settings.amountUsdc) * USDC
  const guard = BigInt(settings.guardSwapUsdc) * USDC
  const { instructions } = depositInstructions(d, pool, amount, guard, r.chainTime)
  // [ATA x3, guard swap, deposit_liquidity]
  const atas = instructions.slice(0, 3)
  const [swapIx, depositIx] = instructions.slice(3) as [
    TransactionInstruction,
    TransactionInstruction,
  ]
  const [full, guardOnly, depositOnly] = await Promise.all([
    simulate(payer, instructions),
    simulate(payer, [...atas, swapIx]),
    simulate(payer, [...atas, depositIx]),
  ])
  return {
    at: new Date().toISOString(),
    market: marketKey.toBase58(),
    gameId,
    slot: r.slot,
    chainTime: r.chainTime,
    yesPrice: liveMarket(pool, r.chainTime).price,
    secsSinceAccrual: r.chainTime - pool.lastAccrualTs,
    secsToEnd: pool.endTs - r.chainTime,
    blocked: blocked(r, settings, pool.endTs, true),
    payer: role,
    payerUsdc: Number(r.usdc) / Number(USDC),
    full,
    guardOnly,
    depositOnly,
  }
}

export async function measure(marketKey: PublicKey, gameId: string | null): Promise<Row> {
  const a = await measureWith(marketKey, gameId, 'attestor')
  if (!forFunds(a.full) && !forFunds(a.depositOnly)) return a
  return measureWith(marketKey, gameId, 'treasury')
}

interface ApiMarket {
  pubkey: string
  status: string
  endTs: number
}
interface ApiGame {
  id: string
  markets: ApiMarket[]
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`)
  return (await res.json()) as T
}

/** Open markets on the public API: NBA from GET /games, the Practice run from GET /practice. */
async function openMarkets(): Promise<{ market: PublicKey; gameId: string }[]> {
  const now = Date.now() / 1000
  const games: ApiGame[] = []
  try {
    games.push(...(await getJson<{ games: ApiGame[] }>('/games')).games)
  } catch (err) {
    console.error(`games: ${(err as Error).message}`)
  }
  try {
    const p = await getJson<{ current: ApiGame | null }>('/practice')
    if (p.current) games.push(p.current)
  } catch (err) {
    console.error(`practice: ${(err as Error).message}`)
  }
  const out: { market: PublicKey; gameId: string }[] = []
  for (const g of games)
    for (const m of g.markets)
      if (m.status === 'open' && m.endTs > now)
        out.push({ market: new PublicKey(m.pubkey), gameId: g.id })
  return out
}

async function resolve(arg: string): Promise<{ market: PublicKey; gameId: string | null }> {
  try {
    return { market: new PublicKey(arg), gameId: null }
  } catch {}
  const g = await getJson<ApiGame>(`/games/${encodeURIComponent(arg)}`)
  const m = g.markets[0]
  if (!m) throw new Error(`${arg} has no market`)
  return { market: new PublicKey(m.pubkey), gameId: g.id }
}

const k = (n: number | null) => (n === null ? '-' : `${Math.round(n / 1000)}k`)

function print(r: Row) {
  const split = r.full.perIx
    .filter((x) => x.program === 'pm-amm')
    .map((x) => k(x.units))
    .join(' + ')
  console.log(
    `${r.at} ${r.gameId ?? r.market} YES ${r.yesPrice?.toFixed(4) ?? '-'} payer ${r.payer}` +
      ` (${r.payerUsdc} mUSDC) | deposit tx ${r.full.units} CU${r.full.err ? ` ERR ${r.full.err} ${r.full.failed ?? ''}` : ''}` +
      ` [pm-amm ${split}] | guard alone ${k(r.guardOnly.units)}${r.guardOnly.err ? ' ERR' : ''}` +
      ` | deposit alone ${k(r.depositOnly.units)}${r.depositOnly.err ? ' ERR' : ''}` +
      ` | accrual +${r.secsSinceAccrual}s, end in ${r.secsToEnd}s${r.blocked ? `, blocked: ${r.blocked}` : ''}`,
  )
  if (r.full.err) for (const l of r.full.logsTail) console.log(`    ${l}`)
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms))

async function watch(minutes: number, out: string | undefined) {
  const stop = Date.now() + minutes * 60_000
  while (Date.now() < stop) {
    const open = await openMarkets()
    if (open.length === 0) console.log(`${new Date().toISOString()} no open market`)
    for (const o of open) {
      try {
        const r = await measure(o.market, o.gameId)
        print(r)
        if (out) appendFileSync(out, `${JSON.stringify(r)}\n`)
      } catch (err) {
        console.error(`${o.gameId}: ${(err as Error).message}`)
      }
    }
    await sleep(open.length > 0 ? 60_000 : 180_000)
  }
}

async function main() {
  const [cmd, a1, a2] = process.argv.slice(2)
  if (!cmd) throw new Error('usage: clutch-devnet-sim.ts <market | game id> | watch [min] [out]')
  if (cmd === 'watch') return watch(Number(a1 ?? 100), a2)
  const { market, gameId } = await resolve(cmd)
  const r = await measure(market, gameId)
  print(r)
  if (a1) appendFileSync(a1, `${JSON.stringify(r)}\n`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
