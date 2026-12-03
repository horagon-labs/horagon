'use client'
import { isHoragonError } from '@horagon/sdk/errors'
// The result read's one client island (first screen v2 §6, S11a): it places the server's parts
// (components/result-read.tsx) in the page's order and runs the 7 checks of lib/verify.ts in this
// browser, against a Solana RPC the viewer picks. The opening sentence (the H1), the engraving
// round the face, the hash rows and the status follow the run: each check arrives through
// `onStep` and shows at once, and one polite live region counts them. Before any run (and with
// JS off) the server's HTML already holds the head, the sentence from our record, the faint
// engraving, the grouped hash and the status.
//
// The checks (web3.js) and, when the server could not reach our record, the full API client and
// the server parts load only on this page and only when needed, so its first load stays small.
// Every link out of the page is a plain <a>, never next/link (R33): a soft navigation would carry
// /verify's wider connect-src (https:) into pages where the play key lives.
//
// On paper (S11b, app/globals.css @media print) the island's last part, the printed sheet's foot,
// shows: the server's QR code to this page, what this browser checked, and when it was printed.
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { fullApi } from '../lib/api-lazy'
import { DISABLED } from '../lib/chrono/controls'
import { arcPath, polar, priceToAngle } from '../lib/chrono/geometry'
import { PUBLIC_RPC } from '../lib/format'
import { glue } from '../lib/glue'
import { printedLine, printStatus, rpcHost } from '../lib/print-sheet'
import {
  type ChainStatus,
  chainStatus,
  checksFor,
  differingGroups,
  entryMarks,
  errorBoxOf,
  evidenceView,
  hasProposal,
  openingSentence,
  openingSentences,
  proposerFromRun,
  type ResultSeed,
  type RunRead,
  reachable,
  readRun,
  runChain,
  seedOf,
  sentenceFacts,
  yourCall,
} from '../lib/result-read'
import type { Check, VerifyResult } from '../lib/verify'
import { checkMark, lookupTarget } from '../lib/verify-target'
import { STALE_ARC } from './chrono/dial-look'
import { FeedText } from './feed-text'
import { Glyph } from './glyph'
import { HashEngraving } from './hash-engraving'
import { LongId } from './long-id'
import type { ResultSlots } from './result-read'
import { useWallet } from './wallet'

const LINK = 'text-ink underline underline-offset-4'
const BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-card border border-rule px-4 text-13 font-medium text-ink ${DISABLED}`
const HEX64 = /^[0-9a-f]{64}$/
/** The read's box, shared by the loading frame so the swap keeps its place and width. */
const FRAME =
  'mx-auto max-w-[62ch] space-y-8 rounded-card bg-surface-raised px-5 py-6 outline outline-1 -outline-offset-8 outline-rule-faint sm:px-8'
/** One cell of a slot's grid: its layers stack, so the slot holds the taller one. */
const LAYER = 'col-start-1 row-start-1'
/** In place of the stranger's context line when this browser's play wallet held a call here. */
export const HOLDER_LINE = glue(
  "This browser's play wallet held a call on this game, so what it pays is read for you below.",
)

/** Reads the evidence's bytes for the hash; a non-2xx answer counts as no answer. */
async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

const NOT_RUN: RunRead = {
  run: 'not-run',
  verdict: 'unchecked',
  passed: 0,
  failure: null,
  stopped: null,
}

/**
 * The sentence of a cell; a cell no page should reach falls back to our record's words. Once the
 * run's proposer check passed, it names who proposed (the keeper or a guardian), not both.
 */
function sentence(chain: ChainStatus, r: RunRead, seed: ResultSeed, checks?: Check[]): string {
  const record = sentenceFacts(seed)
  const facts = {
    ...record,
    proposer: proposerFromRun(checks) ?? record.proposer,
    passed: r.passed,
    failure: r.failure,
    stopped: r.stopped,
  }
  const cell = reachable(chain, r.run, r.verdict) ? r : NOT_RUN
  return glue(openingSentence(chain, cell.run, cell.verdict, facts))
}

/** The live region's words: what is being checked, then what came of it. */
function statusLine(
  r: RunRead,
  total: number,
  arrived: number,
  result: VerifyResult | null,
): string {
  if (r.run === 'not-run') return 'Not checked in this browser yet.'
  if (r.run === 'running') return glue(`Checking ${Math.min(arrived + 1, total)} of ${total}`)
  // Why it stopped is the error box's: one short line, so the run's end moves nothing.
  if (r.run === 'failed') return 'The check could not finish.'
  const checks = result?.checks ?? []
  const failed = checks.findIndex((c) => c.state === 'fail')
  if (failed >= 0) return glue(`Check ${failed + 1} of ${total} failed in this browser.`)
  const passed = glue(`${r.passed} of ${r.passed} checks passed in this browser.`)
  return r.passed < total
    ? `${passed} The other ${total - r.passed} need a result on chain.`
    : passed
}

/** ◆ for each side the play wallet holds, at its average entry, over the face (§2.1). */
function EntryMarks({ marks }: { marks: number[] }) {
  if (marks.length === 0) return null
  return (
    <svg
      viewBox="0 0 200 200"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full"
      data-entry-marks={marks.length}
    >
      {marks.map((p) => {
        const a = priceToAngle(p)
        const at = (r: number, side: number) =>
          polar(100, 100, r, a + ((side * 4) / 86) * (180 / Math.PI))
        const pts = [at(90, 0), at(86, 1), at(82, 0), at(86, -1)]
        return (
          <path
            key={p}
            d={`${pts.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join('')}Z`}
            className="fill-ink stroke-surface-raised"
            strokeWidth={1}
            data-entry={Math.round(p * 1000) / 1000}
          />
        )
      })}
    </svg>
  )
}

/**
 * The check rows' held height by count (checksFor: 7 with a proposal, else 3): a 44 px row and an
 * 8 px gap each, the pending rows' own height, as classes (no style attribute, R9 CSP).
 */
const RESERVE: Readonly<Record<number, string>> = {
  3: 'min-h-[9.25rem]',
  7: 'min-h-[22.25rem]',
}

/**
 * RPC_UNREACHABLE before any check row (§6.1): the error box in the pending rows' place, with the
 * RPC field in it, opened and focused by the run; the same field the raw record holds.
 */
function RpcBox(p: {
  box: { code: string; title: string; hint: string }
  host: string
  said: string | null
  running: boolean
  inputId: string
  inputRef: RefObject<HTMLInputElement | null>
  endpoint: string
  onEndpoint: (v: string) => void
  onRun: () => void
}) {
  return (
    <div
      role="alert"
      className="space-y-2 rounded-card border border-error p-4"
      data-error-box={p.box.code}
      data-error-in-place
    >
      <p className="text-15 font-medium text-ink">{p.box.title}</p>
      <p className="text-13 text-ink">
        Your browser could not reach the chain through <FeedText value={p.host} max={60} />.{' '}
        {p.box.hint}
      </p>
      <p className="ledger text-12 text-ink-muted [overflow-wrap:anywhere]">
        {p.box.code}
        {p.said !== null && (
          <>
            {' · '}
            <FeedText value={p.said} max={160} />
          </>
        )}
      </p>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          p.onRun()
        }}
        data-rpc-field
      >
        <label htmlFor={p.inputId} className="min-w-0 flex-1 space-y-1">
          <span className="block text-12 text-ink-muted">Solana devnet RPC</span>
          <input
            id={p.inputId}
            ref={p.inputRef}
            value={p.endpoint}
            onChange={(e) => p.onEndpoint(e.target.value)}
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            className="ledger min-h-11 w-full rounded-card border border-rule bg-surface-raised px-3 text-13 text-ink"
          />
        </label>
        <button type="submit" disabled={p.running} className={`${BUTTON} shrink-0`}>
          Check again
        </button>
      </form>
      <a
        href={`/limits#error-${p.box.code}`}
        className={`${LINK} inline-flex min-h-11 items-center text-13`}
      >
        What this code means
      </a>
    </div>
  )
}

/** The case's stale arc while the chain cannot be read (§2.3 aux, §6.1 RPC unavailable). */
function StaleArc() {
  return (
    <svg
      viewBox="0 0 200 200"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
      data-stale-arc
    >
      <path
        d={arcPath(100, 100, 97, STALE_ARC[0], STALE_ARC[1])}
        fill="none"
        strokeWidth={3}
        className="stroke-error"
      />
    </svg>
  )
}

export interface VerifyRunProps {
  market: string
  /** Our record, read on the server; undefined when it could not ask (this island asks then). */
  seed: ResultSeed | undefined
  /** The server's parts; with no seed, this island loads them itself. */
  slots?: ResultSlots
  /** Unix seconds when the server rendered: the first frame reads the clock the server read. */
  now: number
  /**
   * The printed sheet's code to this page (components/result-qr.tsx), drawn on the server; null
   * when the server knows no origin to encode.
   */
  qr?: ReactNode
}

export function VerifyRun(p: VerifyRunProps) {
  const [seed, setSeed] = useState(p.seed)
  const [slots, setSlots] = useState<ResultSlots | undefined>(p.slots)
  const [missing, setMissing] = useState<'not-found' | 'unavailable' | null>(null)
  const [now, setNow] = useState(p.now)
  const [endpoint, setEndpoint] = useState(PUBLIC_RPC)
  const [ranAt, setRanAt] = useState(PUBLIC_RPC)
  const [steps, setSteps] = useState<Check[]>([])
  const [result, setResult] = useState<VerifyResult | null>(null)
  const [running, setRunning] = useState(false)
  const [rpcError, setRpcError] = useState<string | null>(null)
  const [rawOpen, setRawOpen] = useState(false)
  const [copied, setCopied] = useState<'curl' | 'link' | null>(null)
  // When the sheet was printed: the server's clock in its HTML (the copy printed with JS off),
  // then the moment the browser starts to print.
  const [printedAt, setPrintedAt] = useState(p.now)
  const runId = useRef(0)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const rpcRef = useRef<HTMLInputElement>(null)
  const boxRpcRef = useRef<HTMLInputElement>(null)
  const focusAfter = useRef<'status' | 'rpc' | null>(null)
  const rpcId = useId()
  const boxRpcId = useId()
  const { portfolio } = useWallet()

  const run = useCallback(async (s: ResultSeed, rpc: string, byUser: boolean) => {
    const id = ++runId.current
    setRunning(true)
    setSteps([])
    setResult(null)
    setRpcError(null)
    setRanAt(rpc)
    let rpcFailed = false
    let seen = 0
    try {
      const { rpcAccount, verifyMarket } = await import('../lib/verify')
      const r = await verifyMarket(
        {
          account: (address) => rpcAccount(fetch, rpc, address),
          fetchBytes,
          onStep: (c) => {
            seen++
            if (id === runId.current) setSteps((prev) => [...prev, c])
          },
        },
        {
          market: s.resolution.market,
          gameMarket: s.resolution.gameMarket,
          evidenceUrl: s.resolution.evidenceUrl,
        },
      )
      if (id === runId.current) setResult(r)
    } catch (err) {
      if (id !== runId.current) return
      rpcFailed = true
      setRpcError(err instanceof Error ? err.message : 'no answer')
      // The field opens and takes focus: the next step is another endpoint (§6.1). With no check
      // row yet, the field is in the error box, which takes the pending rows' place, so nothing
      // under it moves; after some rows, it is the raw record's field, opened.
      if (seen > 0) setRawOpen(true)
      focusAfter.current = 'rpc'
    } finally {
      if (id === runId.current) {
        setRunning(false)
        setNow(Math.floor(Date.now() / 1000))
        if (byUser && !rpcFailed) focusAfter.current = 'status'
      }
    }
  }, [])

  // After a run the viewer asked for, focus goes to the verdict (or the RPC field on no answer).
  useEffect(() => {
    if (running) return
    const target = focusAfter.current
    focusAfter.current = null
    if (target === 'status') statusRef.current?.focus()
    if (target === 'rpc') (boxRpcRef.current ?? rpcRef.current)?.focus()
  }, [running])

  // The server could not reach our record: ask once from the browser, then draw its parts here.
  useEffect(() => {
    if (seed !== undefined) return
    let live = true
    fullApi()
      .then((api) => lookupTarget(api, p.market))
      .then(async (t) => {
        if (!live) return
        if (!t) return setMissing('not-found')
        const data = { market: p.market, game: t.game, resolution: t.resolution, night: t.night }
        const parts = await import('./result-read')
        if (!live) return
        const at = Math.floor(Date.now() / 1000)
        setNow(at)
        setSlots(parts.resultSlots(data, at))
        setSeed(seedOf(data))
      })
      .catch((err: unknown) => {
        if (!live) return
        const none =
          isHoragonError(err) && (err.code === 'NOT_FOUND' || err.code === 'INVALID_INPUT')
        setMissing(none ? 'not-found' : 'unavailable')
      })
    return () => {
      live = false
    }
  }, [seed, p.market])

  useEffect(() => {
    const stamp = () => setPrintedAt(Math.floor(Date.now() / 1000))
    window.addEventListener('beforeprint', stamp)
    return () => window.removeEventListener('beforeprint', stamp)
  }, [])

  // The first check runs on its own, against the default RPC.
  const started = useRef(false)
  useEffect(() => {
    if (!seed || started.current) return
    started.current = true
    void run(seed, PUBLIC_RPC, false)
  }, [seed, run])

  if (missing) {
    return (
      <section className="mx-auto max-w-[62ch] space-y-4 py-6" data-result-missing={missing}>
        <p className="ledger text-12 uppercase tracking-[0.12em] text-ink-muted">Result</p>
        <h1 className="text-display font-medium text-ink">
          {missing === 'not-found'
            ? 'There is no Horagon market at this address.'
            : 'Our record did not answer, so this result cannot be read right now.'}
        </h1>
        <p>
          <a href="/" className={`${LINK} inline-flex min-h-11 items-center text-15`}>
            See tonight's games
          </a>
        </p>
      </section>
    )
  }

  if (!seed || !slots) {
    // Our record is being read from the browser: the page's frame, never invented numbers. The
    // frame is the read's own box (same width, padding and outline, the face's size) and at least
    // a screen tall, so the site's footer is already below the fold. Its key differs from the
    // read's, so the read mounts new nodes in its place and none carries over to move (CLS 0,
    // §11.5).
    return (
      <article
        key="loading"
        className={`${FRAME} min-h-svh`}
        data-result-read="loading"
        aria-busy="true"
      >
        <header className="space-y-4">
          <p className="ledger text-12 uppercase tracking-[0.12em] text-ink-muted">Result</p>
          <h1 className="text-title font-medium text-ink">Reading our record of this result…</h1>
        </header>
        <div
          aria-hidden="true"
          className="mx-auto aspect-square w-[236px] rounded-full border border-rule-faint md:w-[283px]"
        />
      </article>
    )
  }

  const record = chainStatus(
    seed.resolution.status,
    seed.resolution.challengeEndsAt,
    now,
    seed.game,
  )
  const chain = runChain(record, result, now)
  const read: RunRead = running
    ? { ...NOT_RUN, run: 'running' }
    : result || rpcError
      ? readRun(result, rpcError !== null)
      : NOT_RUN
  const total = checksFor(record)
  const rows = result?.checks ?? steps
  const positions = portfolio?.positions ?? []
  const calls = yourCall(positions, seed)
  const marks = entryMarks(positions, seed.market, slots.faceHome)
  const box = errorBoxOf(result, rpcError !== null)
  // No answer before any check row: the error box, with its RPC field, stands in the rows' place.
  const rpcInPlace = box?.code === 'RPC_UNREACHABLE' && rows.length === 0
  const failedIndex = result?.checks.findIndex((c) => c.state === 'fail') ?? -1
  const failedAt = failedIndex >= 0 ? failedIndex + 1 : null
  const printed = printStatus(read, total, rpcHost(ranAt), failedAt)

  // The hash: on chain (the run's read, else our record's), and as this browser computed it.
  const hashCheck = rows.find((c) => c.id === 'hash')
  const onChain =
    hashCheck?.values[0]?.value && HEX64.test(hashCheck.values[0].value)
      ? hashCheck.values[0].value
      : seed.resolution.evidenceHash
  const computed =
    hashCheck?.values[1]?.value && HEX64.test(hashCheck.values[1].value)
      ? hashCheck.values[1].value
      : null
  const differing = onChain && computed ? differingGroups(onChain, computed) : []
  const engraving =
    hashCheck?.state === 'pass' ? 'match' : hashCheck?.state === 'fail' ? 'mismatch' : 'faint'
  const published = rows.find((c) => c.id === 'canonical')?.values[0]?.value
  const evidence = published ? evidenceView(published) : null
  const curl = result?.curl ?? null
  const opening = sentence(chain, read, seed, result?.checks)
  const held = openingSentences(seed.resolution.status, seed.game, sentenceFacts(seed))
    .map(glue)
    .filter((s) => s !== opening)

  return (
    <article
      key="read"
      className={FRAME}
      data-result-read={chain}
      data-run={read.run}
      data-verdict={read.verdict}
    >
      <header className="space-y-4">
        {slots.score}
        {/* The H1 holds its box from the first paint: every sentence this page can show is
            stacked in one grid cell, the others invisible, so the run's end (a match, a
            mismatch, no answer) swaps the words and moves nothing below (CLS 0, §11.5). */}
        <div className="grid" data-opening-slot>
          <h1 className={`${LAYER} text-title font-medium text-ink`} data-opening>
            {opening}
          </h1>
          {held.map((s) => (
            <div
              key={s}
              aria-hidden="true"
              className={`${LAYER} invisible text-balance text-title font-medium print:hidden`}
              data-opening-held
            >
              {s}
            </div>
          ))}
        </div>
        {/* One slot, two layers in the same grid cell: the stranger's context line and the
            holder's pointer to Your call. The play wallet is read after the first paint, so
            the slot keeps the taller layer's height for everyone and only the words swap:
            nothing under the H1 moves when the portfolio lands (CLS 0, §11.5). */}
        <div className="grid" data-context-slot={calls.length > 0 ? 'holder' : 'stranger'}>
          <div
            className={calls.length > 0 ? `${LAYER} invisible` : LAYER}
            aria-hidden={calls.length > 0 || undefined}
          >
            {slots.context}
          </div>
          <p
            className={`${LAYER} text-body text-ink-muted${calls.length > 0 ? '' : ' invisible'}`}
            aria-hidden={calls.length === 0 || undefined}
            data-holder-line
          >
            {HOLDER_LINE}{' '}
            <a href="#call-title" className={LINK}>
              Read Your call
            </a>
          </p>
        </div>
      </header>

      <div className="space-y-4" data-print-face>
        <div
          className="relative mx-auto aspect-square w-[236px] md:w-[283px]"
          data-result-face
          data-engraving={engraving}
        >
          {onChain && <HashEngraving hash={onChain} state={engraving} differing={differing} />}
          <div className="absolute inset-[7.63%]">
            <div aria-hidden="true">{slots.face}</div>
            <EntryMarks marks={marks} />
            {rpcError !== null && <StaleArc />}
          </div>
        </div>
        {slots.faceWords}
      </div>

      {slots.movement}

      {calls.length > 0 && (
        <section aria-labelledby="call-title" className="space-y-2" data-your-call>
          <h2 id="call-title" className="text-title font-medium text-ink">
            Your call
          </h2>
          {calls.map((line) => (
            <p key={line} className="text-body text-ink" data-call-line>
              {glue(line)}
            </p>
          ))}
          <p className="text-13">
            <a
              href={`/game/${seed.game.id}`}
              className={`${LINK} inline-flex min-h-11 items-center`}
            >
              Open the game page
            </a>
          </p>
        </section>
      )}

      <section aria-labelledby="check-title" className="space-y-4" data-check-it>
        <h2 id="check-title" className="text-title font-medium text-ink">
          Check it yourself
        </h2>
        <p className="text-13 text-ink-muted">
          {hasProposal(record)
            ? 'Seven checks run in this browser, against a Solana devnet RPC you choose. Horagon answers none of them.'
            : 'With no result on chain yet, three checks run in this browser: the account is this market. Horagon answers none of them.'}
        </p>
        <p
          ref={statusRef}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          className="ledger text-13 font-medium text-ink"
          data-status={read.run}
        >
          {statusLine(read, total, steps.length, result)}
        </p>
        <noscript>
          <p className="text-13 text-ink-muted">
            This check needs JavaScript. Without it, compare the hash below with the one the
            explorer shows for this market.
          </p>
        </noscript>

        {/* The pending rows' height is held (one 44 px row and an 8 px gap per check), so the
            error box that takes their place when the RPC never answers moves nothing below. */}
        <div className={RESERVE[total] ?? ''} data-check-slot>
          <ol className="space-y-2" data-check-rows>
            {Array.from({ length: Math.max(total, rows.length) }, (_, i) => {
              const c = rows[i]
              if (!c) {
                if (!running && read.run !== 'not-run') return null
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: a pending row's place is its identity.
                    key={`wait-${i}`}
                    aria-hidden="true"
                    className="flex min-h-11 items-center gap-3 rounded-card border border-dashed border-rule-faint px-3"
                    data-check-pending
                  >
                    <span className="size-4 rounded-full border border-rule-faint" />
                    <span className="h-2 flex-1 rounded-full bg-surface-sunk" />
                  </li>
                )
              }
              const mark = checkMark(c.state)
              return (
                <li
                  key={c.id}
                  className="flex min-h-11 items-start gap-3 rounded-card border border-rule-faint px-3 py-2.5"
                  data-check={c.id}
                  data-state={c.state}
                >
                  <span className={`shrink-0 pt-0.5 text-13 ${mark.tone}`}>
                    <Glyph name={mark.glyph} />
                  </span>
                  <span className="min-w-0 flex-1 text-13 text-ink">{c.label}</span>
                  <span className={`shrink-0 text-12 ${mark.tone}`}>{mark.text}</span>
                </li>
              )
            })}
          </ol>
          {box && rpcInPlace && (
            <RpcBox
              box={box}
              host={rpcHost(ranAt)}
              said={rpcError}
              running={running}
              inputId={boxRpcId}
              inputRef={boxRpcRef}
              endpoint={endpoint}
              onEndpoint={setEndpoint}
              onRun={() => void run(seed, endpoint.trim() || PUBLIC_RPC, true)}
            />
          )}
        </div>

        {onChain && (
          <div className="space-y-3 rounded-card bg-surface px-2 py-3 sm:px-3" data-hash-rows>
            <LongId value={onChain} label="Hash on chain" />
            {computed ? (
              <LongId value={computed} label="Hash in your browser" marked={differing} />
            ) : (
              <div className="grid gap-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4">
                <p className="text-13 text-ink-muted">Hash in your browser</p>
                {/* Two lines held below sm: the run's end swaps in a longer line, which wraps there. */}
                <p className="min-h-10 text-13 text-ink-muted sm:min-h-0" data-hash-browser="none">
                  {running || read.run === 'not-run'
                    ? 'Not computed yet'
                    : 'Nothing was hashed: the evidence did not load'}
                </p>
              </div>
            )}
            {differing.length > 0 && (
              <p className="text-13 text-error">
                {glue(`${differing.length} of 16 groups differ, underlined above.`)}
              </p>
            )}
          </div>
        )}

        {/* On paper only: the market the code and the hash belong to, in full groups. */}
        <div className="hidden print:block" data-print-market>
          <LongId value={seed.market} label="Market" />
        </div>

        {box && !rpcInPlace && (
          <div
            role="alert"
            className="space-y-2 rounded-card border border-error p-4"
            data-error-box={box.code}
          >
            <p className="text-15 font-medium text-ink">{box.title}</p>
            <p className="text-13 text-ink">
              {box.code === 'RPC_UNREACHABLE' ? (
                <>
                  Your browser could not reach the chain through{' '}
                  <FeedText value={rpcHost(ranAt)} max={60} />. {box.hint}
                </>
              ) : (
                box.hint
              )}
            </p>
            <p className="ledger text-12 text-ink-muted">{box.code}</p>
            {rpcError !== null && (
              <p className="text-12 text-ink-muted">
                The RPC said: <FeedText value={rpcError} max={160} />
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-4">
              <a
                href={`/limits#error-${box.code}`}
                className={`${LINK} inline-flex min-h-11 items-center text-13`}
              >
                What this code means
              </a>
              <button
                type="button"
                className={BUTTON}
                disabled={running}
                onClick={() => void run(seed, endpoint.trim() || PUBLIC_RPC, true)}
              >
                Check again
              </button>
            </div>
          </div>
        )}

        <details
          open={rawOpen}
          onToggle={(e) => setRawOpen(e.currentTarget.open)}
          className="rounded-card border border-rule-faint"
          data-raw-record
        >
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-13 font-medium text-ink">
            Raw record
          </summary>
          <div className="space-y-4 border-t border-rule-faint p-3">
            {rows.map((c) => (
              <div key={c.id} className="space-y-1" data-raw={c.id}>
                <p className="text-12 font-medium text-ink">{c.label}</p>
                <dl className="space-y-1">
                  {c.values.map((v) => (
                    <div key={v.name}>
                      <dt className="text-12 text-ink-muted">{v.name}</dt>
                      <dd className="break-all text-12 text-ink">
                        <FeedText value={v.value} max={600} />
                      </dd>
                    </div>
                  ))}
                </dl>
                {c.note && <p className="text-12 text-ink-muted">{c.note}</p>}
              </div>
            ))}
            {curl && (
              <div className="space-y-2">
                <p className="text-12 text-ink-muted">Hash it yourself:</p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="ledger min-w-0 flex-1 break-all rounded-card border border-rule-faint bg-surface-sunk px-3 py-2 text-12 text-ink">
                    {curl}
                  </code>
                  <button
                    type="button"
                    className={BUTTON}
                    onClick={() => {
                      navigator.clipboard?.writeText(curl).then(
                        () => setCopied('curl'),
                        () => setCopied(null),
                      )
                    }}
                  >
                    {copied === 'curl' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void run(seed, endpoint.trim() || PUBLIC_RPC, true)
              }}
            >
              <label htmlFor={rpcId} className="min-w-0 flex-1 space-y-1">
                <span className="block text-12 text-ink-muted">Solana devnet RPC</span>
                <input
                  id={rpcId}
                  ref={rpcRef}
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  inputMode="url"
                  spellCheck={false}
                  autoComplete="off"
                  className="ledger min-h-11 w-full rounded-card border border-rule bg-surface-raised px-3 text-13 text-ink"
                />
              </label>
              <button type="submit" disabled={running} className={BUTTON}>
                Check again
              </button>
            </form>
          </div>
        </details>
      </section>

      <EvidenceSection
        evidence={evidence}
        proposal={hasProposal(record)}
        running={running}
        failed={read.run === 'failed'}
      />

      {slots.stop}
      {slots.glossary}

      <section aria-label="Actions" className="flex flex-wrap gap-2" data-actions>
        <button type="button" className={BUTTON} onClick={() => window.print()}>
          Print this result
        </button>
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            navigator.clipboard?.writeText(window.location.href).then(
              () => setCopied('link'),
              () => setCopied(null),
            )
          }}
        >
          {copied === 'link' ? 'Link copied' : 'Copy link'}
        </button>
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            setRawOpen(true)
            requestAnimationFrame(() => rpcRef.current?.focus())
          }}
        >
          Check with another RPC
        </button>
      </section>

      <footer className="border-t border-rule-faint pt-4" data-read-foot>
        <a href="/" className={`${LINK} inline-flex min-h-11 items-center text-15`}>
          See tonight's games
        </a>
      </footer>

      {/* The printed sheet's foot (§6 "Print"), on paper only: the code to this page and its
          address, what this browser checked, and when it was printed. */}
      <section aria-label="Printed copy" className="hidden print:grid" data-print-sheet>
        {p.qr}
        <div className="space-y-1" data-print-words>
          <p className="text-13 font-medium text-ink" data-print-status>
            {printed.lead}
            {printed.host !== null && <FeedText value={printed.host} max={60} />}
            {glue(printed.tail)}
          </p>
          <p className="ledger text-12 text-ink-muted" data-printed>
            {printedLine(printedAt)}
          </p>
        </div>
      </section>
    </article>
  )
}

/** "What the evidence says" (§6 item 9): every value through FeedText, sources as text. */
function EvidenceSection({
  evidence,
  proposal,
  running,
  failed,
}: {
  evidence: ReturnType<typeof evidenceView>
  proposal: boolean
  running: boolean
  /** The run stopped before it read the evidence. */
  failed: boolean
}): ReactNode {
  return (
    <section aria-labelledby="evidence-title" className="space-y-3" data-evidence>
      <h2 id="evidence-title" className="text-title font-medium text-ink">
        What the evidence says
      </h2>
      {!evidence ? (
        <p className="text-13 text-ink-muted">
          {!proposal
            ? 'No evidence is on chain yet: a result has not been proposed.'
            : failed
              ? 'Nothing was read here: the check above could not finish. Check again to read it.'
              : running
                ? 'The evidence loads with the check above.'
                : 'The evidence loads with the check above, from the address stored on chain.'}
        </p>
      ) : (
        <>
          {evidence.periods.length > 0 && (
            <div className="overflow-x-auto">
              <table className="ledger w-full text-13 text-ink" data-periods>
                <caption className="sr-only">Score by quarter</caption>
                <thead>
                  <tr className="text-12 text-ink-muted">
                    <th scope="col" className="py-1 pr-3 text-left font-normal">
                      Team
                    </th>
                    {evidence.periods.map((q) => (
                      <th key={q.name} scope="col" className="px-1 py-1 text-right font-normal">
                        {q.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(['away', 'home'] as const).map((side) => (
                    <tr key={side} className="border-t border-rule-faint">
                      <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                        <FeedText value={evidence[side]} max={6} />
                      </th>
                      {evidence.periods.map((q) => (
                        <td key={q.name} className="px-1 py-1.5 text-right">
                          <FeedText value={q[side]} max={4} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <dl className="space-y-2 text-13">
            <div>
              <dt className="text-12 text-ink-muted">The rule</dt>
              <dd className="text-ink">
                <FeedText value={evidence.rule} max={120} />
              </dd>
            </div>
            <div>
              <dt className="text-12 text-ink-muted">The outcome it names</dt>
              <dd className="text-ink">
                <FeedText value={evidence.outcome} max={60} />
              </dd>
            </div>
            <div>
              <dt className="text-12 text-ink-muted">Its sources, as text (open them yourself)</dt>
              <dd>
                <ul className="space-y-1">
                  {evidence.sources.map((s) => (
                    <li key={`${s.name}${s.url}`} className="break-all text-12 text-ink">
                      <FeedText value={s.name} max={40} /> · <FeedText value={s.url} max={200} /> ·{' '}
                      <FeedText value={s.fetchedAt} max={30} />
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
        </>
      )}
    </section>
  )
}
