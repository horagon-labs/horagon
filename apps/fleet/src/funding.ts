// Funding (docs/fleet-and-proof.md 3.5). Fleet agents pay their own fees and token-account rent:
// the sponsor allows only the horagon:bot memo and refuses an agent memo, so the fleet never uses
// it. mUSDC comes through the app's own faucet flow (POST /api/v1/faucet, 1,000 mUSDC per wallet
// per hour, 5 claims per hour per IP), SOL from the devnet airdrop. A refusal is logged, never
// fatal: an agent with no balance just skips (the kit sizes under its balance). When the airdrop
// keeps refusing, the human operator funds by hand (docs/runbook.md, "Fleet"); the fleet never
// moves funds between wallets.
import { type HoragonClient, parseAmount } from '@horagon/sdk'
import { type Connection, LAMPORTS_PER_SOL, type PublicKey } from '@solana/web3.js'
import { utc } from './utc'

export const FUNDING = {
  /** An agent under this many mUSDC asks the faucet. */
  topUpUnderUsdc: 400,
  /** At most one faucet call per agent in this many seconds. */
  agentFaucetSecs: 65 * 60,
  /** At most this many faucet calls for the whole fleet per hour (the VPS is one IP). */
  fleetFaucetPerHour: 2,
  /** An agent under this many SOL asks the devnet airdrop for 1 SOL. */
  airdropUnderSol: 0.1,
  airdropSol: 1,
  /** The SOL check runs at start and then this often. */
  solEverySecs: 3_600,
  /** The mUSDC check runs at start and then this often. */
  usdcEverySecs: 600,
} as const

export type FundingConnection = Pick<Connection, 'getBalance' | 'requestAirdrop'>
export type FundingApi = Pick<HoragonClient, 'portfolio' | 'faucet'>

export interface FundingDeps {
  connection: FundingConnection
  api: FundingApi
  agents: ReadonlyArray<{ name: string; pubkey: PublicKey }>
  now: () => number
  log: (line: string) => void
}

export class Funding {
  private lastSolAt: number | null = null
  private lastUsdcAt: number | null = null
  /** Each agent's last faucet call (attempts count, a refusal included). */
  private readonly agentFaucetAt = new Map<string, number>()
  /** The fleet's faucet calls of the last hour. */
  private fleetFaucetAt: number[] = []

  constructor(private readonly d: FundingDeps) {}

  private line(text: string) {
    this.d.log(`${utc(this.d.now())} funding: ${text}`)
  }

  /** Runs whichever check is due: SOL at start and hourly, mUSDC at start and every 10 min. */
  async maybe(): Promise<void> {
    const now = this.d.now()
    if (this.lastSolAt === null || now - this.lastSolAt >= FUNDING.solEverySecs) {
      this.lastSolAt = now
      await this.sol()
    }
    if (this.lastUsdcAt === null || now - this.lastUsdcAt >= FUNDING.usdcEverySecs) {
      this.lastUsdcAt = now
      await this.usdc()
    }
  }

  /** Each agent under 0.1 SOL asks the devnet airdrop for 1 SOL; a refusal is logged. */
  async sol(): Promise<void> {
    for (const a of this.d.agents) {
      const id = `${a.name} ${a.pubkey.toBase58()}`
      let lamports: number
      try {
        lamports = await this.d.connection.getBalance(a.pubkey)
      } catch (err) {
        this.line(`${id} SOL balance not read (${(err as Error).message})`)
        continue
      }
      const sol = lamports / LAMPORTS_PER_SOL
      if (sol >= FUNDING.airdropUnderSol) continue
      try {
        const sig = await this.d.connection.requestAirdrop(
          a.pubkey,
          FUNDING.airdropSol * LAMPORTS_PER_SOL,
        )
        this.line(`${id} holds ${sol} SOL; asked the devnet airdrop for 1 SOL (${sig})`)
      } catch (err) {
        this.line(
          `${id} holds ${sol} SOL; the devnet airdrop refused (${(err as Error).message}). The operator funds it by hand: docs/runbook.md, "Fleet"`,
        )
      }
    }
  }

  /** Each agent under 400 mUSDC asks the faucet, within the per-agent and fleet-wide limits. */
  async usdc(): Promise<void> {
    for (const a of this.d.agents) {
      const id = `${a.name} ${a.pubkey.toBase58()}`
      let balance: string | null
      try {
        balance = (await this.d.api.portfolio(a.pubkey.toBase58())).usdcBalance
      } catch (err) {
        this.line(`${id} mUSDC balance not read (${(err as Error).message})`)
        continue
      }
      if (balance === null) continue
      if (parseAmount(balance) >= BigInt(FUNDING.topUpUnderUsdc) * 1_000_000n) continue
      const now = this.d.now()
      const last = this.agentFaucetAt.get(a.name)
      if (last !== undefined && now - last < FUNDING.agentFaucetSecs) continue
      this.fleetFaucetAt = this.fleetFaucetAt.filter((t) => now - t < 3_600)
      if (this.fleetFaucetAt.length >= FUNDING.fleetFaucetPerHour) {
        this.line(`${id} holds ${balance} mUSDC; the fleet's faucet calls this hour are used up`)
        continue
      }
      this.agentFaucetAt.set(a.name, now)
      this.fleetFaucetAt.push(now)
      try {
        const res = await this.d.api.faucet(a.pubkey.toBase58())
        this.line(
          `${id} held ${balance} mUSDC; faucet sent ${res.amountUsdc} mUSDC${res.signature ? ` (${res.signature})` : ''}`,
        )
      } catch (err) {
        this.line(`${id} held ${balance} mUSDC; the faucet refused (${(err as Error).message})`)
      }
    }
  }
}
