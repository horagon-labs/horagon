// A saved ET night as the public API served it (tests/fixtures/nights/<date>.json: GET
// /games?date=, /games/{id}, /games/{id}/history, and for ET 11-27 the halts' block times read
// from the devnet RPC), seeded into the test DB the way the keeper and the indexer wrote it.
import { readFileSync } from 'node:fs'
import {
  type Db,
  insertTrades,
  schema,
  updateGameLive,
  upsertMarket,
  upsertScheduledGames,
} from '@horagon/db'
import { type Game, type GameActivity, parseAmount, type Resolution } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'

export interface RawNight {
  games: Game[]
  details: Record<string, { resolutions: Resolution[]; activity?: GameActivity }>
  history: Record<
    string,
    {
      snapshots: Array<[number, number, number, number, number | null, number | null]>
      prices: Record<string, Array<[number, number]>>
    }
  >
  /** Halt signature to its block time, from the devnet RPC (ET 11-27 only). */
  haltBlockTimes?: Record<string, number>
}

export function readCapture(date: string): RawNight {
  return JSON.parse(
    readFileSync(new URL(`../../../tests/fixtures/nights/${date}.json`, import.meta.url), 'utf8'),
  ) as RawNight
}

const date = (secs: number) => new Date(secs * 1000)

/** Inserts in chunks: PGlite takes one statement of a few thousand rows at a time. */
async function chunked<T>(rows: T[], insert: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 1_000) await insert(rows.slice(i, i + 1_000))
}

/** A fixed fan wallet, so a seeded night is the same from run to run. */
export const CAPTURE_FAN = Keypair.fromSeed(new Uint8Array(32).fill(9)).publicKey.toBase58()

/**
 * The swaps of one game, from its `activity` totals: the API serves each class's count and
 * volume and the newest block time, not each swap. The agent's last swap lands at its last block
 * time; its others are spread evenly from the market's first price to it, the volume split so
 * the total is exact. That keeps what the cap rule reads (activity.ts agentCap: the count, the
 * buys' sum and the last block time) and what `stoodStill` reads (the other wallets' block
 * times). The fans' swaps land at their last block time. Other team or bot wallets are not
 * seeded (none traded a game the agent traded on these nights).
 */
function tradesOf(
  market: string,
  activity: GameActivity | undefined,
  firstPrice: number,
  sigBase: string,
) {
  if (!activity) return []
  const rows: Parameters<typeof insertTrades>[1] = []
  const add = (wallet: string, n: number, volume: string, times: (k: number) => number) => {
    const total = parseAmount(volume)
    const each = n > 0 ? total / BigInt(n) : 0n
    for (let k = 0; k < n; k++) {
      const amount = k === n - 1 ? total - each * BigInt(n - 1) : each
      rows.push({
        sig: `${sigBase}-${wallet.slice(0, 4)}-${k}`,
        ixIndex: 0,
        market,
        wallet,
        direction: 'usdcToYes',
        usdcAmount: amount,
        usdcDelta: -amount,
        yesDelta: amount,
        noDelta: 0n,
        fee: 0n,
        slot: BigInt(rows.length + 1),
        blockTime: date(times(k)),
        botMemo: wallet === activity.agent.wallet,
      })
    }
  }
  const last = activity.lastAgentTradeTs
  const n = activity.agent.swaps
  if (last !== null && n > 0) {
    add(activity.agent.wallet, n, activity.agent.volumeUsdc, (k) =>
      k === n - 1 ? last : firstPrice + Math.floor(((last - firstPrice) * (k + 1)) / n),
    )
  }
  const fanLast = activity.lastFanTradeTs
  if (fanLast !== null && activity.fans.swaps > 0) {
    add(CAPTURE_FAN, activity.fans.swaps, activity.fans.volumeUsdc, () => fanLast)
  }
  return rows
}

/** The capture's games, markets, snapshots, price points and swaps, as the keeper wrote them. */
export async function seedCapture(db: Db, raw: RawNight, gameDate: string) {
  for (const g of raw.games) {
    const m = g.markets.find((x) => x.kind === 'winner')
    const r = raw.details[g.id]?.resolutions.find((x) => x.kind === 'winner')
    if (!m || !r) throw new Error(`fixture ${g.id} has no winner market`)
    await upsertScheduledGames(db, [
      {
        id: g.id,
        league: g.league,
        externalId: g.id.replace(/^\D+-/, ''),
        gameDate,
        home: g.home,
        away: g.away,
        scheduledTipoff: new Date(g.scheduledTipoff),
        status: 'scheduled',
        p0: m.initialPriceBps / 10_000,
      },
    ])
    await updateGameLive(db, g.id, {
      status: g.status,
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      period: g.period,
      clockSecs: g.clockSecs,
      periods: [],
      modelProb: g.modelProb,
      feedUpdatedAt: new Date(g.updatedAt),
    })
    await upsertMarket(db, {
      pubkey: m.pubkey,
      gameId: g.id,
      kind: 0,
      marketId: `fixture-${g.id}`,
      gameMarketPda: r.gameMarket,
      yesMint: `yes-${m.pubkey}`,
      noMint: `no-${m.pubkey}`,
      initialPriceBps: m.initialPriceBps,
      endTs: date(m.endTs),
      seedAmount: BigInt(m.seedUsdc) * 1_000_000n,
      status: m.status,
      outcome: m.outcome,
      evidenceHash: r.evidenceHash,
      createSig: r.createSig,
      haltSig: r.haltSig,
      proposeSig: r.proposeSig,
      finalizeSig: r.finalizeSig,
      recycleSig: r.recycleSig,
      proposedAt: r.proposedAt === null ? null : date(r.proposedAt),
    })
    const h = raw.history[g.id]
    if (!h) throw new Error(`fixture ${g.id} has no history`)
    await chunked(h.snapshots, (part) =>
      db.insert(schema.gameSnapshots).values(
        part.map(([ts, homeScore, awayScore, period, clockSecs, modelProb]) => ({
          gameId: g.id,
          ts: date(ts),
          homeScore,
          awayScore,
          period,
          clockSecs,
          modelProb,
        })),
      ),
    )
    for (const [market, points] of Object.entries(h.prices)) {
      await chunked(points, (part) =>
        db
          .insert(schema.pricePoints)
          .values(part.map(([ts, price]) => ({ market, ts: date(ts), price }))),
      )
    }
    const first = h.prices[m.pubkey]?.[0]?.[0] ?? Date.parse(g.scheduledTipoff) / 1000
    const trades = tradesOf(m.pubkey, raw.details[g.id]?.activity, first, g.id)
    if (trades.length > 0) await insertTrades(db, trades)
  }
}
