// The lean browser client (first screen v2 §11.2, S3, S5): reads over fetch with typed guards
// instead of zod. Here, the three of `/`: GET /games (the board's poll), GET /positions/{wallet}
// (the header's wallet) and GET /practice (the Practice card's score). The game screen's reads
// sit in lib/api-lean-game.ts on the same guards (S5). `HoragonClient` (lib/api.ts) validates with
// the SDK's zod schemas, which put zod and the schemas on a route's first load (`/`: 221,231 B
// before S3, 185,650 B after; `/game/[id]`: 239,693 B before S5; measured with
// scripts/size.mjs). The SDK schemas stay the contract: test/api-lean.test.ts runs both over the
// saved API captures and a set of broken bodies and asserts the same verdict and the same value.
// The request and error rules are HoragonClient's: one retry for a network failure or a 5xx, 10 s
// per request, problem+json to a HoragonError with the API's code, hint and Retry-After, and a
// body of the wrong shape to a NETWORK error that is not retried. Every write (a trade's build
// and submit, a claim, the faucet) and the reads of /me and /verify still go through lib/api.ts,
// loaded with the signer or by their route.
import type { Game, PositionsResponse, PracticeResponse } from '@horagon/sdk'
import {
  HORAGON_ERROR_CODES,
  HoragonError,
  type HoragonErrorCode,
  isHoragonError,
} from '@horagon/sdk/errors'
import { API_BASE } from './csp'

/** A check that returns the value it accepts, copied with only the keys it knows (as zod does). */
export type Guard<T> = (value: unknown, path: string) => T

class ShapeError extends Error {}

const fail = (path: string, why: string): never => {
  throw new ShapeError(`${path || 'body'}: ${why}`)
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const str: Guard<string> = (v, p) =>
  typeof v === 'string' ? v : fail(p, 'expected a string')
export const bool: Guard<boolean> = (v, p) =>
  typeof v === 'boolean' ? v : fail(p, 'expected a boolean')
/** `true` only (a zod `z.literal(true)`). */
export const isTrue: Guard<true> = (v, p) => (v === true ? true : fail(p, 'expected true'))

export const num =
  (min = -Infinity, max = Infinity, int = false): Guard<number> =>
  (v, p) =>
    typeof v === 'number' &&
    Number.isFinite(v) &&
    (!int || Number.isSafeInteger(v)) &&
    v >= min &&
    v <= max
      ? v
      : fail(
          p,
          `expected ${int ? 'an integer' : 'a number'}${min > -Infinity ? ` >= ${min}` : ''}${max < Infinity ? ` <= ${max}` : ''}`,
        )

export const pattern =
  (re: RegExp, what: string, extra?: (s: string) => boolean): Guard<string> =>
  (v, p) =>
    typeof v === 'string' && re.test(v) && (extra === undefined || extra(v))
      ? v
      : fail(p, `expected ${what}`)

export const oneOf =
  <const T extends string>(values: readonly T[]): Guard<T> =>
  (v, p) =>
    typeof v === 'string' && (values as readonly string[]).includes(v)
      ? (v as T)
      : fail(p, `expected one of ${values.join(', ')}`)

export const nullable =
  <T>(g: Guard<T>): Guard<T | null> =>
  (v, p) =>
    v === null ? null : g(v, p)

export const array =
  <T>(g: Guard<T>): Guard<T[]> =>
  (v, p) =>
    Array.isArray(v) ? v.map((item, i) => g(item, `${p}[${i}]`)) : fail(p, 'expected an array')

/** An optional key: absent stays absent, and a present undefined stays undefined (as in zod). */
interface Optional<T> {
  optional: Guard<T>
}
export const optional = <T>(g: Guard<T>): Optional<T> => ({ optional: g })

/** A guard for each key of `T`, every key named: an optional key takes `optional(…)`. */
export type Shape<T> = { [K in keyof T]-?: Guard<T[K]> | Optional<NonNullable<T[K]>> }

/**
 * An object with exactly the keys of `T`: the type makes the shape name every key, so a field the
 * SDK adds to Game or Position fails the typecheck here until the guard checks it too.
 */
export const object =
  <T extends object>(shape: Shape<T>) =>
  (v: unknown, p: string): T => {
    if (!isRecord(v)) return fail(p, 'expected an object')
    const out: Record<string, unknown> = {}
    for (const [k, g] of Object.entries(shape) as [string, Guard<unknown> | Optional<unknown>][]) {
      const at = p ? `${p}.${k}` : k
      if (typeof g === 'function') out[k] = g(v[k], at)
      else if (k in v) out[k] = v[k] === undefined ? undefined : g.optional(v[k], at)
    }
    return out as T
  }

// The SDK's scalar rules (packages/sdk/src/schemas.ts), one for one.
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Bytes `value` decodes to in base58 (PubkeySchema's refine), or null outside the alphabet. */
function base58Bytes(value: string): number | null {
  let zeros = 0
  while (value[zeros] === '1') zeros++
  let n = 0n
  for (const c of value) {
    const digit = BASE58.indexOf(c)
    if (digit < 0) return null
    n = n * 58n + BigInt(digit)
  }
  let bytes = 0
  for (; n > 0n; n >>= 8n) bytes++
  return zeros + bytes
}

export const pubkey = pattern(
  /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  'a base58 public key',
  (s) => s.length <= 44 && base58Bytes(s) === 32,
)
export const amount = pattern(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'a decimal amount')
const signedAmount = pattern(/^-?(0|[1-9]\d*)(\.\d{1,6})?$/, 'a signed decimal amount')
export const gameId = pattern(/^[a-z]{2,8}-[A-Za-z0-9]{1,16}$/, 'a game id')
export const signature = pattern(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, 'a signature')
/** zod's `z.iso.datetime()`: a real calendar date, seconds required, UTC `Z` only. */
const isoDatetime = pattern(
  /^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/,
  'an ISO date-time in UTC',
)
export const unixSeconds = num(0, Infinity, true)
export const probability = num(0, 1)
export const int = num(-Infinity, Infinity, true)

export const marketKind = oneOf(['winner', 'second-half'])
export const marketStatus = oneOf([
  'open',
  'halted',
  'proposed',
  'challenged',
  'finalized',
  'recycled',
])
export const outcome = oneOf(['yes', 'no'])

const marketSummary = object<Game['markets'][number]>({
  pubkey,
  kind: marketKind,
  status: marketStatus,
  endTs: unixSeconds,
  initialPriceBps: num(0, 10_000, true),
  seedUsdc: amount,
  price: nullable(probability),
  priceTs: nullable(unixSeconds),
  outcome: nullable(outcome),
})

export const gameShape: Shape<Game> = {
  id: gameId,
  league: str,
  home: str,
  away: str,
  scheduledTipoff: isoDatetime,
  status: oneOf(['scheduled', 'live', 'final', 'postponed', 'canceled']),
  homeScore: int,
  awayScore: int,
  period: int,
  clockSecs: nullable(int),
  featured: bool,
  modelProb: nullable(probability),
  markets: array(marketSummary),
  updatedAt: isoDatetime,
}
const game = object<Game>(gameShape)

const position = object<PositionsResponse['positions'][number]>({
  market: pubkey,
  gameId,
  kind: marketKind,
  side: oneOf(['home', 'away']),
  shares: amount,
  costUsdc: amount,
  valueUsdc: amount,
  pnlUsdc: signedAmount,
  price: nullable(probability),
  marketStatus,
  outcome: nullable(outcome),
  claimable: bool,
})

/** GET /games's `games` (GameSchema.array()). */
export const parseGames: Guard<Game[]> = array(game)

/** GET /positions/{wallet} (PositionsResponseSchema). */
export const parsePositions = object<PositionsResponse>({
  wallet: pubkey,
  usdcBalance: nullable(amount),
  positions: array(position),
  nights: optional(num(0, Infinity, true)),
})

/** GET /practice (PracticeResponseSchema). */
export const parsePractice = object<PracticeResponse>({
  current: nullable(game),
  nextAt: nullable(unixSeconds),
  counterparty: oneOf(['agent', 'none']),
})

interface Problem {
  detail: string
  code: HoragonErrorCode
  hint?: string
  programCode?: number
  reason?: string
  requestId?: string
}

/** ProblemSchema: RFC 9457 problem details with Horagon's error code. */
const parseProblem = object<Problem & { type: string; title: string; status: number }>({
  type: str,
  title: str,
  status: int,
  detail: str,
  code: oneOf(HORAGON_ERROR_CODES),
  hint: optional(str),
  programCode: optional(int),
  reason: optional(str),
  requestId: optional(str),
})

const SHAPE_HINT = 'The API and this SDK version disagree; upgrade @horagon/sdk.'

/** HoragonClient's shape error: a NETWORK error with the version-skew hint, never retried. */
const shapeError = (what: string, why: string) =>
  new HoragonError('NETWORK', `${what}: unexpected response shape (${why})`, { hint: SHAPE_HINT })

/** Seconds from a Retry-After header, as delta-seconds or an HTTP date (at least 1). */
function retryAfter(header: string | null): number | undefined {
  if (header === null || header.trim() === '') return undefined
  const n = Number(header)
  if (Number.isFinite(n)) return n > 0 ? n : undefined
  const at = Date.parse(header)
  return Number.isNaN(at) ? undefined : Math.max(1, Math.ceil((at - Date.now()) / 1000))
}

/** HoragonClient's problem+json reading, with the same codes, words and fallbacks. */
async function problemError(res: Response, what: string): Promise<HoragonError> {
  const raw: unknown = await res.json().catch(() => null)
  let p: Problem | null = null
  try {
    p = parseProblem(raw, '')
  } catch {
    p = null
  }
  const retryAfterSecs = retryAfter(res.headers.get('retry-after'))
  const requestId = p?.requestId ?? res.headers.get('x-request-id') ?? undefined
  const rid = requestId === undefined ? '' : ` (request id ${requestId})`
  if (p !== null) {
    const reason = p.reason === undefined ? '' : ` [${p.reason}]`
    const err = new HoragonError(p.code, `${p.detail}${reason}${rid}`, {
      ...(p.hint === undefined ? {} : { hint: p.hint }),
      ...(p.programCode === undefined ? {} : { programCode: p.programCode }),
      ...(retryAfterSecs === undefined ? {} : { retryAfterSecs }),
    })
    const sig = (raw as { signature?: unknown }).signature
    let named: string | undefined
    try {
      named = signature(sig, 'signature')
    } catch {
      named = undefined
    }
    if (named !== undefined) {
      Object.defineProperty(err, 'signature', { value: named, enumerable: true })
    }
    return err
  }
  const code: HoragonErrorCode =
    res.status === 404
      ? 'NOT_FOUND'
      : res.status === 429
        ? 'RATE_LIMITED'
        : res.status >= 500
          ? 'NETWORK'
          : 'INVALID_INPUT'
  return new HoragonError(
    code,
    `${what} answered ${res.status}${rid}`,
    retryAfterSecs === undefined ? {} : { retryAfterSecs },
  )
}

/** The API base, as HoragonClient trims it; connect-src follows the same base (lib/csp.ts). */
const BASE = API_BASE.replace(/\/+$/, '')
const TIMEOUT_MS = 10_000
const RETRIES = 1
const RETRY_DELAY_MS = 300

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** One GET: send, read the whole body, retry a network failure or a 5xx once. */
export async function getBody(
  path: string,
  cache: RequestInit['cache'] | undefined,
  as: 'json' | 'text' = 'json',
): Promise<{ res: Response; data: unknown }> {
  const what = `GET ${path}`
  let last: unknown
  for (let i = 0; i <= RETRIES; i++) {
    if (i > 0) await sleep(RETRY_DELAY_MS * 2 ** (i - 1))
    try {
      let res: Response
      try {
        res = await fetch(`${BASE}${path}`, {
          method: 'GET',
          headers: { accept: 'application/json' },
          ...(cache === undefined ? {} : { cache }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch (cause) {
        throw new HoragonError('NETWORK', `${what}: no response`, { cause })
      }
      if (!res.ok) throw await problemError(res, what)
      try {
        return { res, data: as === 'text' ? await res.text() : await res.json() }
      } catch (cause) {
        throw new HoragonError('NETWORK', `${what}: unreadable response (${res.status})`, {
          cause,
        })
      }
    } catch (err) {
      last = err
      if (!(isHoragonError(err) && err.code === 'NETWORK')) throw err
    }
  }
  throw last
}

/** Reads `path` and checks it with `guard`; `key` picks one member of the body first. */
export async function read<T>(
  path: string,
  guard: Guard<T>,
  key?: string,
  cache?: RequestInit['cache'],
): Promise<T> {
  const { data: body } = await getBody(path, cache)
  if (key !== undefined && !isRecord(body)) throw shapeError(path, 'not an object')
  try {
    return guard(key === undefined ? body : (body as Record<string, unknown>)[key], key ?? '')
  } catch (err) {
    if (err instanceof ShapeError) throw shapeError(path, err.message)
    throw err
  }
}

export const leanApi = {
  /**
   * The board's poll (first-screen G4): each tick asks the server before using the browser's
   * copy (a 304 keeps it). `/games` answers `s-maxage=1, stale-while-revalidate=5` for the edge,
   * and a browser honours the stale-while-revalidate too: by default each 3 s tick would show the
   * answer fetched one tick earlier, so a market opening would reach the board a poll late.
   */
  games: (): Promise<Game[]> => read('/games', parseGames, 'games', 'no-cache'),
  /** Positions plus the wallet's mUSDC balance, in one request. */
  portfolio: (wallet: string): Promise<PositionsResponse> =>
    read(`/positions/${encodeURIComponent(wallet)}`, parsePositions),
  /** The Practice run in flight and the next one (R8). NOT_FOUND while FLAG_PRACTICE is off. */
  practice: (): Promise<PracticeResponse> => read('/practice', parsePractice),
}
