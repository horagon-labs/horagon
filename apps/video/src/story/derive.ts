// Builds the story from the saved snapshots, with the product's own pure functions: the hero's
// moments by packages/api nightMoments (the same pinned rules /nights serves from S8 on), the
// upset rule from packages/sdk, the words of the clock and the percent from apps/web lib/format,
// and the result check replayed through apps/web lib/verify (the /verify page's checks). Node
// only. Production's /nights does not carry the S8 fields yet, so they are computed here from
// /games/{id}/history exactly as nightGame computes them; the agent's cap needs per-swap times the
// public API does not serve, so no cap moment is drawn (cappedAt null).
import {
  downsample,
  type MomentInput,
  type MomentScore,
  nightMoments,
} from '../../../../packages/api/src/nights'
import { gameClock, percent } from '../../../web/lib/format'
import { verifyMarket } from '../../../web/lib/verify'
import { steadyClock } from './clock'
import type { SavedChain, SavedGame, SavedNight, Snapshot } from './load'
import { isUpset, pickHero } from './rules'
import type { PathPoint, Story, StoryGame, StoryMoment, StoryNight, StoryResult } from './types'

/** Points the hero's path keeps (the low and the first lead always among them). */
export const PATH_POINTS = 160

type NightPointT = [number, number]

function momentOf(
  m: { ts: number; prob: number } & MomentScore,
  tipoff: string,
  status?: 'final',
): StoryMoment {
  const clock =
    status === 'final'
      ? gameClock({ status: 'final', period: m.period, clockSecs: null, scheduledTipoff: tipoff })
      : m.period === 0
        ? 'Pre-game'
        : gameClock({
            status: 'live',
            period: m.period,
            clockSecs: m.clockSecs,
            scheduledTipoff: tipoff,
          })
  return {
    ts: m.ts,
    prob: m.prob,
    period: m.period,
    clockSecs: m.clockSecs,
    winnerScore: m.winnerScore,
    loserScore: m.loserScore,
    clock,
    pct: percent(m.prob),
  }
}

/** The inputs of nightMoments for one final game, built as packages/api nightGame builds them. */
export function momentInput(saved: SavedGame): {
  input: MomentInput
  homeWon: boolean
  priceLine: NightPointT[]
} | null {
  const g = saved.game.body
  const m = g.markets.find((x) => x.kind === 'winner')
  if (!m || g.status !== 'final' || g.homeScore === g.awayScore) return null
  const homeWon = g.homeScore > g.awayScore
  const side = (p: number) => (homeWon ? p : 1 - p)
  const played = steadyClock(
    saved.history.body.snapshots.filter((s) => s.period >= 1 && s.modelProb !== null),
  )
  const finalAt = played.find((s) => s.clockSecs === null && s.period >= 4)
  const cut = finalAt ? finalAt.ts : Number.POSITIVE_INFINITY
  const kept = played.filter((s) => s.ts <= cut)
  const live = kept.filter((s) => s.clockSecs !== null)
  const scoreAt = (s: (typeof kept)[number]): MomentScore => ({
    period: s.period,
    clockSecs: s.clockSecs,
    winnerScore: homeWon ? s.homeScore : s.awayScore,
    loserScore: homeWon ? s.awayScore : s.homeScore,
  })
  const priceLine: NightPointT[] = saved.history.body.prices
    .filter((p) => p.market === m.pubkey && p.ts <= cut)
    .map((p) => [p.ts, side(p.price)])
  const opened = (homeWon ? m.initialPriceBps : 10_000 - m.initialPriceBps) / 10_000
  const input: MomentInput = {
    price: priceLine,
    live: live.map((s) => ({ ts: s.ts, ...scoreAt(s) })),
    opened,
    final: finalAt
      ? {
          ts: finalAt.ts,
          period: g.period,
          clockSecs: null,
          winnerScore: homeWon ? g.homeScore : g.awayScore,
          loserScore: homeWon ? g.awayScore : g.homeScore,
        }
      : null,
    closed: m.price === null ? null : side(m.price),
    cappedAt: null,
    otherTrades: [],
  }
  return { input, homeWon, priceLine }
}

/** Replays the web's /verify checks over the recorded reads: no network. */
export async function replayVerify(chain: SavedChain) {
  const fromB64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'))
  return verifyMarket(
    {
      account: async (address) => {
        const a = chain.accounts[address]
        return a ? { owner: a.owner, data: fromB64(a.data) } : null
      },
      fetchBytes: async (url) => {
        const b = chain.bytes[url]
        if (!b) throw new Error(`not recorded: ${url}`)
        return fromB64(b.data)
      },
    },
    chain.input,
  )
}

async function resultOf(saved: SavedGame): Promise<StoryResult | null> {
  const res = saved.game.body.resolutions.find((r) => r.kind === 'winner')
  if (!res || !saved.chain || !saved.evidence) return null
  const v = await replayVerify(saved.chain)
  const hash = v.checks.find((c) => c.id === 'hash')
  const value = (name: string) => hash?.values.find((x) => x.name === name)?.value ?? ''
  const sigs = saved.chain.signatures
  return {
    market: res.market,
    gameMarket: res.gameMarket,
    status: v.status ?? 'unread',
    onChainHash: value('On chain'),
    computedHash: value('Computed'),
    match: v.verdict.kind === 'match',
    verdict: v.verdict.text,
    checks: v.checks.map((c) => ({ id: c.id, label: c.label, state: c.state })),
    proposeSig: res.proposeSig,
    finalizeSig: res.finalizeSig,
    sigStatus: [res.proposeSig, res.finalizeSig].map((s) => {
      const k = s === null ? -1 : sigs.sigs.indexOf(s)
      return k < 0 ? null : (sigs.value?.[k]?.confirmationStatus ?? null)
    }),
    sigOnMarket: [res.proposeSig, res.finalizeSig].map((s) => {
      const t = saved.chain?.transactions?.value.find((x) => x.sig === s)
      if (!t?.accountKeys) return null
      return t.err === null && t.accountKeys.includes(res.gameMarket)
    }),
    evidenceUrl: saved.evidence.url,
    rpc: { url: saved.chain.rpc, fetchedAt: saved.chain.checkedAt },
  }
}

const src = (s: { url: string; fetchedAt: string }) => ({ url: s.url, fetchedAt: s.fetchedAt })

export async function storyGame(date: string, saved: SavedGame): Promise<StoryGame> {
  const g = saved.game.body
  const m = g.markets.find((x) => x.kind === 'winner')
  const built = momentInput(saved)
  const tip = g.scheduledTipoff
  let moments: StoryGame['moments'] = { open: null, low: null, firstLead: null, final: null }
  let low: StoryMoment | null = null
  let winnerOpenedBps: number | null = null
  if (built) {
    const raw = nightMoments(built.input)
    moments = {
      open: raw.open && momentOf(raw.open, tip),
      low: raw.low && momentOf(raw.low, tip),
      firstLead: raw.firstLead && momentOf(raw.firstLead, tip),
      final: raw.final && momentOf(raw.final, tip, 'final'),
    }
    // A price that never fell half a point under the open has the open as its low.
    low = moments.low ?? moments.open
    winnerOpenedBps = Math.round(built.input.opened * 10_000)
  }
  const homeWon = built?.homeWon ?? null
  return {
    id: g.id,
    date,
    away: g.away,
    home: g.home,
    awayScore: g.awayScore,
    homeScore: g.homeScore,
    status: g.status,
    // A tip-off time reads in ET, whatever the machine's time zone.
    clock: g.status === 'scheduled' ? `${gameClock(g, 'America/New_York')} ET` : gameClock(g),
    homePrice: m?.price ?? null,
    endTs: m?.endTs ?? null,
    winner: homeWon === null ? null : homeWon ? g.home : g.away,
    loser: homeWon === null ? null : homeWon ? g.away : g.home,
    winnerOpenedBps,
    upset: m && homeWon !== null ? isUpset(m.initialPriceBps, homeWon) : null,
    low,
    moments,
    closed: built?.input.closed ?? null,
    calls: {
      agent: g.activity.agent.swaps,
      fans: g.activity.fans.swaps,
      others: g.activity.others.swaps,
      agentWallet: g.activity.agent.wallet ?? null,
    },
    result: await resultOf(saved),
    sources: {
      game: src(saved.game),
      history: src(saved.history),
      evidence: saved.evidence ? src(saved.evidence) : null,
    },
  }
}

async function storyNight(n: SavedNight): Promise<StoryNight> {
  const games = await Promise.all(n.games.map((g) => storyGame(n.date, g)))
  const sum = (k: 'agent' | 'fans' | 'others') => games.reduce((a, g) => a + g.calls[k], 0)
  return {
    date: n.date,
    source: src(n.night),
    games,
    finals: games.filter((g) => g.winner !== null).length,
    upsets: games.filter((g) => g.upset === true).length,
    unfinished: games.filter((g) => g.status !== 'final').length,
    checked: games.filter((g) => g.result?.match).length,
    hero: pickHero(games.map(candidate))?.id ?? null,
    calls: { agent: sum('agent'), fans: sum('fans'), others: sum('others') },
  }
}

/** What the hero rule reads of a story game: finished = final with its result checked. */
export const candidate = (g: StoryGame) => ({
  date: g.date,
  id: g.id,
  finished: g.winner !== null && g.result?.match === true,
  low: g.low,
  game: g,
})

/** The hero's path: its real price points with the score and clock each stood at. */
export function heroPath(saved: SavedGame, game: StoryGame): PathPoint[] {
  const built = momentInput(saved)
  if (!built) return []
  const { input, priceLine } = built
  const keepTs = [game.moments.low?.ts, game.moments.firstLead?.ts]
  const keep = keepTs.map((t) => priceLine.findIndex(([pt]) => pt === t))
  const index = new Map(priceLine.map((p, i) => [p, i]))
  const kept = downsample(priceLine, keep, PATH_POINTS)
  const scoreAt = (ts: number): MomentScore => {
    const s = input.live.filter((x) => x.ts <= ts).at(-1)
    return s
      ? {
          period: s.period,
          clockSecs: s.clockSecs,
          winnerScore: s.winnerScore,
          loserScore: s.loserScore,
        }
      : { period: 0, clockSecs: null, winnerScore: 0, loserScore: 0 }
  }
  // Our model at each point: the last snapshot's, from the winner's side.
  const homeWon = game.winner === game.home
  const modelAt = (ts: number): number | null => {
    const s = steadyClock(
      saved.history.body.snapshots.filter((x) => x.period >= 1 && x.modelProb !== null),
    )
      .filter((x) => x.ts <= ts)
      .at(-1)
    return s?.modelProb == null ? null : homeWon ? s.modelProb : 1 - s.modelProb
  }
  const path: PathPoint[] = kept.map((p) => {
    const [ts, prob] = priceLine[index.get(p as NightPointT) ?? 0] as NightPointT
    return {
      ...momentOf({ ts, prob, ...scoreAt(ts) }, saved.game.body.scheduledTipoff),
      model: modelAt(ts),
    }
  })
  const final = game.moments.final
  if (final && (path.at(-1)?.ts ?? 0) < final.ts) path.push({ ...final, model: modelAt(final.ts) })
  return path
}

export async function deriveStory(snap: Snapshot): Promise<Story> {
  const nights = await Promise.all(snap.nights.map(storyNight))
  const all = nights.flatMap((n) => n.games)
  const hero = pickHero(all.map(candidate))
  if (!hero) throw new Error('no finished game in the snapshots')
  const saved = snap.nights
    .find((n) => n.date === hero.date)
    ?.games.find((g) => g.game.body.id === hero.id)
  if (!saved) throw new Error(`hero ${hero.id} not in the snapshots`)
  const wallets = new Set(all.map((g) => g.calls.agentWallet).filter((w) => w !== null))
  if (wallets.size !== 1) throw new Error(`expected one agent wallet, read ${wallets.size}`)
  return {
    nights,
    hero: { date: hero.date, id: hero.id },
    paths: Object.fromEntries(
      nights.flatMap((n, k) => {
        const id = n.hero
        const g = n.games.find((x) => x.id === id)
        const s = snap.nights[k]?.games.find((x) => x.game.body.id === id)
        return g && s ? [[g.id, heroPath(s, g)]] : []
      }),
    ),
    record: {
      markets: snap.record.body.markets,
      final: snap.record.body.final,
      source: src(snap.record),
    },
    agentWallet: [...wallets][0] as string,
  }
}
