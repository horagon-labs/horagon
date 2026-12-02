// GET /agents (docs/fleet-and-proof.md sections 4.4 and 4.5): every agent that trades Horagon's
// NBA markets, in a fixed order (the reference agent, the fleet in roster order, then outside
// agents by first swap), with its swaps and a calibration measure: the Brier score of the sampled
// price just before and just after each of its swaps, against the final result. A measurement,
// never a ranking: the order never depends on it, and there is no prize and no profit board.
import { type CalibrationRow, calibrationRows, type Db, type WalletSwaps } from '@horagon/db'
import {
  type AgentBoardRow,
  type AgentsBoard,
  CALIBRATION_METHOD,
  FLEET_AGENTS,
  fleetAgent,
  formatAmount,
  REFERENCE_AGENT_WALLET,
} from '@horagon/sdk'
import { type ClassedWallets, classedWallets, REFERENCE_AGENT_NAME } from './proof'
import { TEAM_AGENT_WALLETS } from './team-wallets'

/** The reference agent's line on the board, as written in docs/fleet-and-proof.md 4.4. */
export const REFERENCE_AGENT_TITLE = 'Win model'
export const REFERENCE_AGENT_STRATEGY =
  'Trades toward our win model, the average of its last 8 readings before the 4th quarter.'

/** The fleet agent's name on the board when its swaps carry no name yet. */
const UNNAMED_FLEET = 'fleet agent'

export interface Calibration {
  scored: number
  brierBefore: number | null
  brierAfter: number | null
}

/** Half up at 3 decimals; the small nudge keeps 0.3365 from reading as 0.336 in binary. */
const round3 = (x: number) => Math.round(x * 1000 + 1e-9) / 1000

/**
 * One agent's calibration over its rows: only swaps with a price point on both sides within the
 * window and no other trade between them are scored. Per swap, `(b − y)²` before and `(a − y)²`
 * after; the means are rounded to 3 decimals.
 */
export function calibrationOf(rows: readonly CalibrationRow[]): Calibration {
  let scored = 0
  let before = 0
  let after = 0
  for (const r of rows) {
    if (r.before === null || r.after === null || r.overlapped) continue
    scored++
    before += (r.before - r.y) ** 2
    after += (r.after - r.y) ** 2
  }
  if (scored === 0) return { scored: 0, brierBefore: null, brierAfter: null }
  return { scored, brierBefore: round3(before / scored), brierAfter: round3(after / scored) }
}

const empty = (): Calibration => ({ scored: 0, brierBefore: null, brierAfter: null })

function rowOf(
  w: WalletSwaps,
  kind: AgentBoardRow['kind'],
  name: string,
  title: string | null,
  strategy: string | null,
  cal: Calibration,
): AgentBoardRow {
  return {
    wallet: w.wallet,
    name,
    kind,
    title,
    strategy,
    swaps: w.swaps,
    games: w.games,
    volumeUsdc: formatAmount(w.volume),
    firstTs: w.first,
    lastTs: w.last,
    calibration: cal,
  }
}

/** The board from its reads, in its fixed order. Pure. */
export function buildAgentsBoard(
  classed: ClassedWallets,
  calibration: readonly CalibrationRow[],
  now: number,
): AgentsBoard {
  const byWallet = new Map<string, CalibrationRow[]>()
  for (const r of calibration) {
    const list = byWallet.get(r.wallet)
    if (list) list.push(r)
    else byWallet.set(r.wallet, [r])
  }
  const cal = (wallet: string) => calibrationOf(byWallet.get(wallet) ?? [])
  const of = (cls: string) => classed.rows.filter((r) => classed.classOf.get(r.wallet) === cls)

  const agents: AgentBoardRow[] = []
  // The reference agent: always on the board, with zeros before its first swap.
  const ref = classed.rows.find((r) => r.wallet === REFERENCE_AGENT_WALLET)
  agents.push(
    ref
      ? rowOf(
          ref,
          'reference-agent',
          REFERENCE_AGENT_NAME,
          REFERENCE_AGENT_TITLE,
          REFERENCE_AGENT_STRATEGY,
          cal(ref.wallet),
        )
      : {
          wallet: REFERENCE_AGENT_WALLET,
          name: REFERENCE_AGENT_NAME,
          kind: 'reference-agent',
          title: REFERENCE_AGENT_TITLE,
          strategy: REFERENCE_AGENT_STRATEGY,
          swaps: 0,
          games: 0,
          volumeUsdc: '0',
          firstTs: null,
          lastTs: null,
          calibration: empty(),
        },
  )
  // The fleet in roster order; a roster name with no swap yet shows with zeros and no wallet
  // (its swaps name it). A fleet wallet whose memo is not on the roster follows, by first swap.
  const fleet = of('fleet-agent')
  const byName = new Map<string, WalletSwaps>()
  for (const w of fleet) if (w.agentName && !byName.has(w.agentName)) byName.set(w.agentName, w)
  const placed = new Set<string>()
  for (const a of FLEET_AGENTS) {
    const w = byName.get(a.name)
    if (w) {
      placed.add(w.wallet)
      agents.push(rowOf(w, 'fleet-agent', a.name, a.title, a.strategy, cal(w.wallet)))
    } else {
      agents.push({
        wallet: null,
        name: a.name,
        kind: 'fleet-agent',
        title: a.title,
        strategy: a.strategy,
        swaps: 0,
        games: 0,
        volumeUsdc: '0',
        firstTs: null,
        lastTs: null,
        calibration: empty(),
      })
    }
  }
  const byFirst = (a: WalletSwaps, b: WalletSwaps) =>
    a.first - b.first || (a.wallet < b.wallet ? -1 : 1)
  for (const w of fleet.filter((x) => !placed.has(x.wallet)).sort(byFirst)) {
    const known = w.agentName ? fleetAgent(w.agentName) : undefined
    agents.push(
      rowOf(
        w,
        'fleet-agent',
        w.agentName ?? UNNAMED_FLEET,
        known?.title ?? null,
        known?.strategy ?? null,
        cal(w.wallet),
      ),
    )
  }
  for (const w of of('outside-agent').sort(byFirst)) {
    agents.push(rowOf(w, 'outside-agent', w.agentName ?? 'agent', null, null, cal(w.wallet)))
  }
  return { asOf: now, method: CALIBRATION_METHOD, agents, fleetWallets: [...TEAM_AGENT_WALLETS] }
}

/** GET /agents: the classed wallets, then the calibration rows of the agents among them. */
export async function agentsBoardFor(db: Db, now: number): Promise<AgentsBoard> {
  const classed = await classedWallets(db)
  const wallets = classed.rows
    .filter((r) => {
      const cls = classed.classOf.get(r.wallet)
      return cls === 'reference-agent' || cls === 'fleet-agent' || cls === 'outside-agent'
    })
    .map((r) => r.wallet)
  return buildAgentsBoard(classed, await calibrationRows(db, wallets), now)
}
