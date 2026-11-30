// The story a render reads: every value comes from the snapshots in apps/video/data, through
// `derive` (scripts/derive.ts). Nothing here is typed by hand.

/** Where a value was read: the API or RPC URL and when. */
export interface Source {
  url: string
  fetchedAt: string
}

/** One moment of a game, from the winner's side (packages/api nightMoments). */
export interface StoryMoment {
  ts: number
  /** The winner's market chance, 0..1. */
  prob: number
  period: number
  clockSecs: number | null
  winnerScore: number
  loserScore: number
  /** "Q4 2:37", "Final" (apps/web lib/format gameClock). */
  clock: string
  /** "6%" (apps/web lib/format percent). */
  pct: string
}

/** A point of the hero's path: the price with the score and clock it stood at. */
export interface PathPoint extends StoryMoment {
  /** Our model's chance for the winner at that point, 0..1. */
  model: number | null
}

export interface StoryResult {
  market: string
  gameMarket: string
  /** The market's status on chain, as the replayed check read it. */
  status: string
  /** The sha256 of the evidence, as stored on chain (read from the GameMarket account). */
  onChainHash: string
  /** The sha256 of the published evidence bytes, computed by the replayed check. */
  computedHash: string
  /** Every replayed check passed: the web's /verify "Match". */
  match: boolean
  verdict: string
  checks: Array<{ id: string; label: string; state: string }>
  proposeSig: string | null
  finalizeSig: string | null
  /** The RPC's confirmation status of each signature, in the same order. */
  sigStatus: Array<string | null>
  /**
   * Each signature's transaction, read with getTransaction: true when it succeeded and its
   * account keys include this GameMarket, false when it did not, null when it was not read.
   */
  sigOnMarket: Array<boolean | null>
  evidenceUrl: string
  rpc: Source
}

export interface StoryGame {
  id: string
  date: string
  away: string
  home: string
  awayScore: number
  homeScore: number
  /** The feed's status at the snapshot. */
  status: 'final' | 'live' | 'scheduled' | string
  /** "Final", "Q3 5:12" (gameClock at the snapshot). */
  clock: string
  /** The winner market's home-side price at the snapshot, 0..1, or null for no market. */
  homePrice: number | null
  /** The winner market's end_ts (unix seconds), or null for no market. */
  endTs: number | null
  /** Null until the game is final. */
  winner: string | null
  loser: string | null
  /** The winner's opening price in basis points (null until final). */
  winnerOpenedBps: number | null
  /** The winner opened at 33% or less (packages/sdk isUpset); null until final. */
  upset: boolean | null
  /** The winner's low: the low moment, or the open when the price never fell under it. */
  low: StoryMoment | null
  moments: {
    open: StoryMoment | null
    low: StoryMoment | null
    firstLead: StoryMoment | null
    final: StoryMoment | null
  }
  /** The winner's side of the last indexed price (it stops at the halt). */
  closed: number | null
  /** Swaps on the winner market, by who sent them (/games/{id} activity). */
  calls: { agent: number; fans: number; others: number; agentWallet: string | null }
  result: StoryResult | null
  sources: { game: Source; history: Source; evidence: Source | null }
}

export interface StoryNight {
  date: string
  source: Source
  games: StoryGame[]
  finals: number
  upsets: number
  /** Games not final at the snapshot (the night was still running). */
  unfinished: number
  /** Results whose replayed check is a Match. */
  checked: number
  /** The night's hero by the same rule (rules.ts pickHero), or null when none finished. */
  hero: string | null
  /** Swaps on the night's winner markets, by who sent them. */
  calls: { agent: number; fans: number; others: number }
}

export interface Story {
  nights: StoryNight[]
  /** The hero (rules.ts pickHero): the date and the game id. */
  hero: { date: string; id: string }
  /** The price path of every night's hero (the overall hero among them), by game id. */
  paths: Record<string, PathPoint[]>
  record: { markets: number; final: number; source: Source }
  /** The reference agent's wallet, as /games/{id} activity names it. */
  agentWallet: string
}
