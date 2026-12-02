// The first frame's data, loaded on the server (R5): the board's games and a game page's detail
// go into the first HTML, so neither page opens on "Setting the dial…" and a link unfurler or a
// crawler sees real content. Everything here is best effort: a slow or failing API leaves the
// value out, and the page's own poll loads it in the browser as before.
import type {
  AgentsBoard,
  Game,
  GameDetail,
  HoragonClient,
  Night,
  PracticeResponse,
  Proof,
  RecordResponse,
} from '@horagon/sdk'
import { etNextDay, etNight, isHoragonError } from '@horagon/sdk'
import { nightOver, type Upcoming, upcomingOf } from '../chrono/board'
import { isTonight } from '../format'

/** How long a first frame waits for the API before it renders without the data. */
export const INITIAL_TIMEOUT_MS = 1_500
/** A first frame's data is shared for this long (the API caches its answers for 1 s, 5 s stale). */
export const INITIAL_TTL_MS = 3_000
/** On a day with no game ahead, how many more ET days the board looks for the next ones. */
export const LOOKAHEAD_DAYS = 6

export type BoardClient = Pick<HoragonClient, 'games'>

/** `p`'s value, or undefined once `ms` passed or when it fails. Never throws. */
export async function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  try {
    return await Promise.race([p.catch(() => undefined), late])
  } finally {
    clearTimeout(timer)
  }
}

export interface InitialBoard {
  /** Tonight's games as the API lists them; undefined when the API did not answer in time. */
  games: Game[] | undefined
  /** The next games, when the default list (the ET night and the day after it) has nothing ahead. */
  upcoming: Upcoming | null
  /** Unix seconds the data is for: the first frame's clock, so the browser hydrates the same. */
  now: number
  /**
   * Set only when every day the board looked through answered and none has a game still to tip
   * off: the one case a page may say no game night is on the schedule. Absent, a missing
   * `upcoming` is not known to be absent (a late or failed look-ahead, or none asked).
   */
  noneAhead?: true
}

/**
 * The board's first frame. With no game on the board, or every game of the night stopped, and
 * none later in the list, it looks for the next games over the next LOOKAHEAD_DAYS ET days
 * (`lookAhead`).
 */
export async function loadBoard(
  client: BoardClient,
  nowSecs: number,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<InitialBoard> {
  const games = await within(client.games.list(), timeoutMs)
  if (!games) return { games: undefined, upcoming: null, now: nowSecs }
  const tonight = games.some((g) => isTonight(g, nowSecs * 1000))
  let upcoming = upcomingOf(games, nowSecs)
  // Also once every game of the night stopped, so "All stopped" can name the next tip-off.
  const ended = !tonight || nightOver(games, nowSecs)
  if (ended && upcoming === null) {
    const ahead = await lookAheadRead(client, nowSecs, timeoutMs)
    upcoming = ahead ?? null
    // Absence only from answers: every day asked said no, and the list itself has nothing ahead.
    const listed = games.some((g) => g.status === 'scheduled' && tipSecs(g) > nowSecs)
    if (ahead === null && !listed) return { games, upcoming, now: nowSecs, noneAhead: true }
  }
  return { games, upcoming, now: nowSecs }
}

const tipSecs = (g: Pick<Game, 'scheduledTipoff'>) =>
  Math.floor(Date.parse(g.scheduledTipoff) / 1000)

/**
 * The next games past the default list's two days (`etNight` and the day after it): the next
 * LOOKAHEAD_DAYS ET days, stepped with `etNextDay`, are asked
 * all at once, under one `timeoutMs` cap for the lot (R5 review finding 8), and the first day
 * that has games answers. A day that fails or is still out when the cap ends stops the search
 * there, so a later day never passes for the next one. Null both when no day has games and when
 * the search stopped (`lookAheadRead` tells the two apart). Never throws.
 */
export async function lookAhead(
  client: BoardClient,
  nowSecs: number,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<Upcoming | null> {
  return (await lookAheadRead(client, nowSecs, timeoutMs)) ?? null
}

/**
 * `lookAhead`, told apart: the next games; null only when every day answered with none ahead;
 * undefined when a day failed or was still out at the cap, so nothing is known about the days
 * from there on. Never throws.
 */
export async function lookAheadRead(
  client: BoardClient,
  nowSecs: number,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<Upcoming | null | undefined> {
  let date = etNextDay(etNextDay(etNight(nowSecs)))
  const days = Array.from({ length: LOOKAHEAD_DAYS }, () => {
    const asked = date
    date = etNextDay(date)
    return client.games.list({ date: asked }).catch(() => undefined)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), timeoutMs)
  })
  try {
    for (const day of days) {
      const more = await Promise.race([day, late])
      if (more === 'late' || more === undefined) return undefined
      const next = upcomingOf(more, nowSecs)
      if (next) return next
    }
    return null
  } finally {
    clearTimeout(timer)
  }
}

export interface InitialGame {
  game: GameDetail | undefined
  /** The API says there is no such game (NOT_FOUND or a malformed id): the still face at once. */
  missing: boolean
  now: number
}

/** A game page's first frame. */
export async function loadGame(
  client: BoardClient,
  id: string,
  nowSecs: number,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<InitialGame> {
  let missing = false
  const game = await within(
    client.games.get(id).catch((err: unknown) => {
      missing = isHoragonError(err) && (err.code === 'NOT_FOUND' || err.code === 'INVALID_INPUT')
      throw err
    }),
    timeoutMs,
  )
  return { game, missing, now: nowSecs }
}

/**
 * Shares one answer per key for `ttlMs` (per server instance), so a burst of first frames costs
 * one API call. A failed or empty answer is not kept. At most `max` keys are held.
 */
export function ttlCache<T>(ttlMs: number, max = 200, nowMs: () => number = Date.now) {
  const held = new Map<string, { at: number; value: Promise<T> }>()
  return (key: string, load: () => Promise<T>, keep: (value: T) => boolean): Promise<T> => {
    const hit = held.get(key)
    if (hit && nowMs() - hit.at < ttlMs) return hit.value
    if (held.size >= max) {
      for (const [k, v] of held) if (nowMs() - v.at >= ttlMs) held.delete(k)
      if (held.size >= max) held.clear()
    }
    const value = load()
    held.set(key, { at: nowMs(), value })
    void value.then(
      (v) => {
        if (!keep(v)) held.delete(key)
      },
      () => held.delete(key),
    )
    return value
  }
}

/** How long a peeked count is fresh: GET /record is cached 60 s at the edge too. */
export const RECORD_TTL_MS = 60_000
/** How long a peeked count is still served while a newer read is on its way (R28). */
export const RECORD_STALE_MS = 600_000
/** How long a failed /record read is remembered before it is asked again (R28). */
export const RECORD_FAIL_MS = 30_000

/**
 * The record's counts (the proof line, /limits): GET /record under the first frame's cap. Null
 * when the API failed or was late. Never throws.
 */
export async function loadRecord(
  client: Pick<HoragonClient, 'record'>,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<RecordResponse | null> {
  return (await within(client.record(), timeoutMs)) ?? null
}

/** How long a peeked proof is fresh: GET /proof's own edge cache (s-maxage=60). */
export const PROOF_TTL_MS = 60_000
/**
 * How long a held proof is still served while a newer read is on its way: a few hours, since a
 * count labelled with its read time is honest and a blank box is not.
 */
export const PROOF_STALE_MS = 6 * 3_600_000
/** How long / waits for the proof when none is held, beside the board's own wait. */
export const PROOF_CAP_MS = 600
/** How long a failed /proof read is remembered before it is asked again. */
export const PROOF_FAIL_MS = 30_000
/**
 * How long the background /proof read may run before it counts as failed: far past the page's own
 * cap (PROOF_CAP_MS), so a slow read still fills the cache for the next visitor, yet bounded,
 * since the transaction-mode pooler can leave a query unanswered.
 */
export const PROOF_READ_MS = 10_000

/**
 * The proof strip's counts and the chain tape (docs/fleet-and-proof.md 4.6): GET /proof under the
 * first frame's cap. Null when the API failed or was late. Never throws.
 */
export async function loadProof(
  client: Pick<HoragonClient, 'proof'>,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<Proof | null> {
  return (await within(client.proof(), timeoutMs)) ?? null
}

/** How long /agent keeps the board per instance: GET /agents is cached 300 s at the edge. */
export const AGENTS_TTL_MS = 60_000
/** How long a held board is still served while a newer read is on its way. */
export const AGENTS_STALE_MS = 600_000
/** How long a failed /agents read is remembered before it is asked again. */
export const AGENTS_FAIL_MS = 30_000
/**
 * How long the background /agents read may run before it counts as failed: past the page's own
 * wait (INITIAL_TIMEOUT_MS), so a slow read still fills the cache for the next visitor.
 */
export const AGENTS_READ_MS = 10_000

/**
 * The /agent board (4.7): GET /agents within the first frame's budget. Undefined when the API
 * failed or was late, so the page says the board did not load, never that there is no agent.
 */
export async function loadAgents(
  client: Pick<HoragonClient, 'agents'>,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<AgentsBoard | undefined> {
  return within(client.agents(), timeoutMs)
}

/** How long / keeps a night's story: GET /nights is cached 10 min at the edge too. */
export const STORY_TTL_MS = 600_000

/**
 * How long the hero waits for its night (first-screen §7.2, §10), from the request's start. GET
 * /nights reads the night's whole price history: about 0.2-0.45 s in process on the recorded ET
 * 11-27 night (11 games, 21,121 price points, 58 kB), and 2-5 s on a cold production instance
 * (its database connection and the halts' block times on the RPC). The hero streams behind
 * Suspense in a box of its own size, so a longer wait delays neither the first paint nor the H1;
 * past it the night's strip stands in.
 */
export const HERO_STORY_MS = 6_000

/**
 * One /nights read is shared by every request that asks for its night while it runs, and may run
 * this long: a request that stops waiting leaves it running, so its answer still reaches the next
 * request, and a read that hangs frees its place.
 */
export const STORY_READ_CAP_MS = 15_000

/**
 * How long a share image waits for its game or night. Not a first frame's 1.5 s: GET /nights takes
 * 2-5 s on a cold production instance (HERO_STORY_MS), and the first request for a card's URL is
 * the unfurler's, which keeps what it gets. At 1.5 s that first answer was the brand card, kept
 * under the URL the page names while a later request got the night. Under STORY_READ_CAP_MS, so
 * the shared read still ends first.
 */
export const OG_READ_MS = 8_000

/**
 * One ET night for the story card (first-screen W1): GET /nights/{date} under the first frame's
 * cap. Null when the API failed or was late; the card then shows its compact form. Never throws.
 */
export async function loadNight(
  client: Pick<HoragonClient, 'nights'>,
  date: string,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<Night | null> {
  return (await within(client.nights(date), timeoutMs)) ?? null
}

/**
 * GET /practice as /practice needs it: `ok` with the answer; `off` only when the API says the
 * feature is off (FLAG_PRACTICE, NOT_FOUND); `down` when it failed, or did not answer within
 * `timeoutMs`. A cold or slow read is never `off`, so it never renders the 404 page (S9: one
 * production 404 on a cold request, then 307s once warm).
 */
export type PracticeRead =
  | { kind: 'ok'; practice: PracticeResponse }
  | { kind: 'off' }
  | { kind: 'down' }

export async function loadPractice(
  client: Pick<HoragonClient, 'practice'>,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<PracticeRead> {
  let off = false
  const practice = await within(
    client.practice().catch((err: unknown) => {
      off = isHoragonError(err) && err.code === 'NOT_FOUND'
      throw err
    }),
    timeoutMs,
  )
  if (practice) return { kind: 'ok', practice }
  return off ? { kind: 'off' } : { kind: 'down' }
}
