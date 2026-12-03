// The agents board on /agent (docs/fleet-and-proof.md 4.7): every agent that trades Horagon's
// markets, in a fixed order (horagon:bot, the fleet in roster order, then outside agents by first
// swap), never sorted by a score. Strategy, swaps, games, volume and a calibration measurement
// (4.5), with the footnote that says what it is and what it is not. A table from md up; at phone
// width each agent is a card, so nothing scrolls sideways. A server component with no client
// module. Names of outside agents are their own labels: text only, in the machine voice.
import type { AgentsBoard as Board } from '@horagon/sdk'
import { explorerAddress } from '../lib/format'
import {
  BOARD_COLUMNS,
  BOARD_FOOTNOTE,
  BOARD_LATE,
  BOARD_NOT_SCORED,
  type BoardRow,
  boardRows,
  CALIBRATION_HINT,
  FLEET_LISTED_LEAD,
  FLEET_WAITING_MORE,
  fleetWaitingLead,
  readLine,
  WALLETS_DOC,
} from '../lib/proof'
import { Glyph } from './glyph'

const LINK = 'text-ink underline underline-offset-2'

function Wallet({ r }: { r: BoardRow }) {
  if (!r.wallet || !r.walletShort) {
    return <span className="text-12 text-ink-muted">No swap yet</span>
  }
  return (
    <a
      href={explorerAddress(r.wallet)}
      target="_blank"
      rel="noreferrer"
      className={`ledger inline-flex min-h-6 items-center text-12 ${LINK}`}
      aria-label={`Wallet ${r.wallet} on Solana Explorer`}
      title={r.wallet}
    >
      {r.walletShort}
    </a>
  )
}

function Calibration({ r }: { r: BoardRow }) {
  if (!r.calibration) return <span className="text-13 text-ink-muted">{BOARD_NOT_SCORED}</span>
  return (
    <>
      <span className="ledger inline-flex items-center gap-1 text-13 text-ink">
        {r.calibration.before}
        <Glyph name="arrow" />
        <span className="sr-only">then</span>
        {r.calibration.after}
      </span>
      {r.scored && <span className="block text-12 text-ink-muted">{r.scored}</span>}
    </>
  )
}

function Strategy({ r }: { r: BoardRow }) {
  return (
    <>
      {r.title && <span className="block text-13 font-medium text-ink">{r.title}</span>}
      <span className="block text-13 text-ink-muted">{r.strategy}</span>
    </>
  )
}

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`

/**
 * The fleet agents with no swap yet, as one row: how many, their strategies behind a disclosure,
 * and the fleet wallets the API lists (the disclosure before a first swap).
 */
function Waiting({ rows, wallets }: { rows: BoardRow[]; wallets: readonly string[] }) {
  return (
    <div data-fleet-waiting>
      <p className="text-13 text-ink">{fleetWaitingLead(rows.length)}.</p>
      <details className="mt-1">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-13 text-ink underline underline-offset-4">
          {FLEET_WAITING_MORE}
        </summary>
        <ul className="mt-1 space-y-2">
          {rows.map((r) => (
            <li key={r.key}>
              <span className="ledger block text-13 text-ink">{r.name}</span>
              <Strategy r={r} />
            </li>
          ))}
        </ul>
      </details>
      {wallets.length > 0 && (
        <p className="mt-2 text-12 text-ink-muted" data-fleet-wallets>
          <a href={WALLETS_DOC} className={LINK}>
            {FLEET_LISTED_LEAD}
          </a>{' '}
          {wallets.map((w, i) => (
            <span key={w}>
              {i > 0 && ', '}
              <a
                href={explorerAddress(w)}
                target="_blank"
                rel="noreferrer"
                className={`ledger ${LINK}`}
                aria-label={`Wallet ${w} on Solana Explorer`}
                title={w}
              >
                {short(w)}
              </a>
            </span>
          ))}
        </p>
      )}
    </div>
  )
}

export function AgentsBoard({
  board,
  now = Math.floor(Date.now() / 1000),
}: {
  board: Board | undefined
  /** The reader's time (unix seconds): the read line gets a date when it is not today's (UTC). */
  now?: number
}) {
  if (!board) {
    return (
      <p
        className="rounded-card border border-dashed border-rule-faint px-4 py-6 text-15 text-ink-muted"
        data-agents-board="late"
      >
        {BOARD_LATE}
      </p>
    )
  }
  const { active: rows, waiting } = boardRows(board.agents)
  const listed = board.fleetWallets ?? []
  const [agent, strategy, swaps, games, volume, calibration] = BOARD_COLUMNS
  return (
    <div data-agents-board="ok">
      {/* When the board was read, as the proof strip says it: a board kept from an earlier read
          (a fresh one was late) is dated, never passed off as live. */}
      <p className="ledger mb-2 text-12 text-ink-muted" data-agents-read>
        {readLine(board.asOf, now)}
      </p>
      {/* md and up: one table, numbers right-aligned in the machine voice. */}
      <table className="hidden w-full border-collapse text-left md:table">
        <thead>
          <tr className="border-b border-rule text-12 text-ink-muted">
            <th scope="col" className="py-2 pr-4 font-normal">
              {agent}
            </th>
            <th scope="col" className="py-2 pr-4 font-normal">
              {strategy}
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-normal">
              {swaps}
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-normal">
              {games}
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-normal">
              {volume}
            </th>
            <th scope="col" className="py-2 font-normal">
              {calibration}
              <span className="block text-12 text-ink-muted" data-calibration-hint>
                {CALIBRATION_HINT}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-rule-faint align-top" data-agent-row>
              <th scope="row" className="py-3 pr-4 font-normal">
                <span className="ledger block text-13 text-ink">{r.name}</span>
                <span className="block text-12 text-ink-muted">{r.kind}</span>
                <Wallet r={r} />
              </th>
              <td className="max-w-[22rem] py-3 pr-4">
                <Strategy r={r} />
              </td>
              <td className="ledger py-3 pr-4 text-right text-13 text-ink">{r.swaps}</td>
              <td className="ledger py-3 pr-4 text-right text-13 text-ink">{r.games}</td>
              <td className="ledger py-3 pr-4 text-right text-13 text-ink">{r.volume}</td>
              <td className="py-3 whitespace-nowrap">
                <Calibration r={r} />
              </td>
            </tr>
          ))}
          {waiting.length > 0 && (
            <tr className="border-b border-rule-faint align-top" data-agent-row="waiting">
              <th scope="row" className="py-3 pr-4 font-normal">
                <span className="ledger block text-13 text-ink">Horagon fleet</span>
                <span className="block text-12 text-ink-muted">No swap yet</span>
              </th>
              <td colSpan={5} className="py-3">
                <Waiting rows={waiting} wallets={listed} />
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Phone width: one card per agent, the same cells as a definition list. */}
      <ul className="space-y-3 md:hidden">
        {rows.map((r) => (
          <li
            key={r.key}
            className="rounded-card border border-rule-faint bg-surface-raised p-4"
            data-agent-card
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="ledger text-15 text-ink">{r.name}</span>
              <span className="text-12 text-ink-muted">{r.kind}</span>
            </div>
            <div className="mt-1">
              <Wallet r={r} />
            </div>
            <div className="mt-2">
              <Strategy r={r} />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2 border-t border-rule-faint pt-3">
              <div>
                <dt className="text-12 text-ink-muted">{swaps}</dt>
                <dd className="ledger text-13 text-ink">{r.swaps}</dd>
              </div>
              <div>
                <dt className="text-12 text-ink-muted">{games}</dt>
                <dd className="ledger text-13 text-ink">{r.games}</dd>
              </div>
              <div>
                <dt className="text-12 text-ink-muted">{volume}</dt>
                <dd className="ledger text-13 text-ink">{r.volume}</dd>
              </div>
              <div className="col-span-3">
                <dt className="text-12 text-ink-muted">
                  {calibration} <span className="text-ink-muted">({CALIBRATION_HINT})</span>
                </dt>
                <dd>
                  <Calibration r={r} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
        {waiting.length > 0 && (
          <li
            className="rounded-card border border-rule-faint bg-surface-raised p-4"
            data-agent-card="waiting"
          >
            <span className="ledger text-15 text-ink">Horagon fleet</span>
            <div className="mt-1">
              <Waiting rows={waiting} wallets={listed} />
            </div>
          </li>
        )}
      </ul>

      <p className="mt-4 text-13 text-ink-muted" data-board-footnote>
        {BOARD_FOOTNOTE}
      </p>
    </div>
  )
}
