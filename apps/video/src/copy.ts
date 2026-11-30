// Every word a frame shows, apart from the captions (script.ts). Numbers come in as arguments,
// read from the story; the wording test reads every string built here.
import type { StoryGame, StoryNight } from './story'
import { dateShort, swaps } from './story'
import { UPSET_MAX_BPS } from './story/rules'

export const END_CARD = {
  thesis: 'Game time, kept.',
  site: 'horagon.xyz',
  playMoney: 'Play money on Solana devnet',
} as const

export const AGENT_NAME = 'Reference agent (horagon:bot)'
export const DISCLOSURE_HEAD = `${AGENT_NAME} moved most prices.`

/** The line right under any price shown: who moved it, with the market's own count. */
export function whoMoved(g: Pick<StoryGame, 'calls'>): string {
  const c = swaps(g.calls)
  return `Price moves: ${AGENT_NAME}, ${c.agent} of ${c.total} swaps`
}

export function disclosureLines(market: StoryGame, nights: readonly StoryNight[]): string[] {
  const m = swaps(market.calls)
  const all = nights.reduce(
    (a, n) => ({
      agent: a.agent + n.calls.agent,
      fans: a.fans + n.calls.fans,
      others: a.others + n.calls.others,
    }),
    { agent: 0, fans: 0, others: 0 },
  )
  const t = swaps(all)
  return [
    `This market: ${m.agent} of ${m.total} swaps, fans ${m.fans}`,
    `${nights.length} nights: ${t.agent} of ${t.total} swaps, fans ${t.fans}`,
  ]
}

export function nightDisclosure(n: StoryNight): string[] {
  const c = swaps(n.calls)
  return [`This night: ${c.agent} of ${c.total} swaps`, `Fans: ${c.fans}`]
}

/** The hero face's legend: the hollow ring and ▲, drawn as shapes beside these words. */
export const LEGEND = {
  opened: (pct: string) => `opened ${pct}`,
  model: 'our model',
} as const

export const CHECK = {
  title: 'Result checked on chain',
  computed: 'Evidence sha256',
  onChain: 'Hash on chain',
  propose: 'Proposal',
  finalize: 'Finalize',
} as const

/** "ATL at BOS · Nov 27 · ET" */
export const gameEyebrow = (g: Pick<StoryGame, 'away' | 'home' | 'date'>) =>
  `${g.away} at ${g.home} · ${dateShort(g.date)} · ET`

/** "Result final on chain · ATL won 87–86" */
export function finalLine(g: StoryGame): string {
  const f = g.moments.final
  if (!f || !g.winner) return 'Not final'
  return `Result final on chain · ${g.winner} won ${f.winnerScore}–${f.loserScore}`
}

/** The chip at the low: "Low · 6% · Q3 6:07". */
export const lowChip = (g: StoryGame) => (g.low ? `Low · ${g.low.pct} · ${g.low.clock}` : '')

/** A recap cell's lines. */
export function cellLines(g: StoryGame): { score: string; low: string; tag: string | null } {
  const score = `${g.away} ${g.awayScore}–${g.homeScore} ${g.home}`
  if (!g.winner || !g.low || g.winnerOpenedBps === null) {
    const when =
      g.status === 'scheduled' ? 'not started' : g.status === 'final' ? 'final' : 'live when read'
    return { score, low: `${g.clock} · ${when}`, tag: null }
  }
  const opened = `${Math.round(g.winnerOpenedBps / 100)}%`
  return {
    score,
    // A price that never fell under its open has the open as its low.
    low: `${g.winner} low ${g.low.pct} · ${g.low.ts === g.moments.open?.ts ? 'at the open' : g.low.clock}`,
    tag: g.upset ? `Upset · opened ${opened}` : `Opened ${opened}`,
  }
}

export const recapTitle = (n: StoryNight) => ({
  eyebrow: 'Night recap · ET',
  title: dateShort(n.date),
  sub:
    n.unfinished > 0
      ? `${n.games.length} games · ${n.finals} final when read · ${n.upsets} ${n.upsets === 1 ? 'upset' : 'upsets'}`
      : `${n.games.length} games · ${n.upsets} ${n.upsets === 1 ? 'upset' : 'upsets'}`,
})

export const RECAP_FACES_HEAD = 'Each winner, at its lowest chance'
export const upsetRule = () =>
  `Upset: the winner opened at ${Math.round(UPSET_MAX_BPS / 100)}% or less`

export const recordLines = (n: StoryNight, record: { markets: number; final: number }) => ({
  big: `${n.checked} of ${n.finals}`,
  head: 'results checked on chain',
  sub: 'Evidence sha256 equals the hash on chain, for each one',
  all: `All time: ${record.final} of ${record.markets} NBA winner markets final on chain`,
})

/** "Read 2026-11-30 00:44Z from api.devnet.solana.com" */
export function readLine(src: { url: string; fetchedAt: string }): string {
  const at = src.fetchedAt.replace(/:\d{2}\.\d{3}Z$/, 'Z').replace('T', ' ')
  return `Read ${at} from ${new URL(src.url).host}`
}
