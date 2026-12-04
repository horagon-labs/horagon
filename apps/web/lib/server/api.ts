// API v1 on the server (R5): the Hono app from @horagon/api, built once per server instance and
// shared by the route handler (app/api/v1) and the pages' first frames. A page asks it in
// process, through the same SDK client the browser uses, so the first HTML holds the same data
// the browser's poll would load, with no network hop. Server only: `server-only` (Next's own
// copy, next/dist/compiled/server-only) fails the build if a client component imports this.
import 'server-only'
import { createApp, depsFromEnv } from '@horagon/api'
import {
  type AgentsBoard,
  AgentsBoardSchema,
  etNight,
  type Game,
  type Night,
  type NightGame,
  NightSchema,
  type PracticeResponse,
  type Proof,
  ProofSchema,
  type RecordResponse,
} from '@horagon/sdk'
import { HoragonClient } from '@horagon/sdk/client'
import { isHoragonError } from '@horagon/sdk/errors'
import { unstable_cache } from 'next/cache'
import type { AgentBeat } from '../agent'
import { lookupTarget, type VerifyTarget } from '../verify-target'
import { storyNight } from './first-screen'
import {
  AGENTS_FAIL_MS,
  AGENTS_READ_MS,
  AGENTS_STALE_MS,
  AGENTS_TTL_MS,
  INITIAL_TIMEOUT_MS,
  INITIAL_TTL_MS,
  type InitialBoard,
  type InitialGame,
  loadAgents,
  loadBoard,
  loadGame,
  loadNight,
  loadPractice,
  loadProof,
  loadRecord,
  PROOF_CAP_MS,
  PROOF_FAIL_MS,
  PROOF_READ_MS,
  PROOF_STALE_MS,
  PROOF_TTL_MS,
  type PracticeRead,
  RECORD_FAIL_MS,
  RECORD_STALE_MS,
  RECORD_TTL_MS,
  STORY_READ_CAP_MS,
  STORY_TTL_MS,
  ttlCache,
  within,
} from './initial'
import { isLastNight, type LastNight, readLastNight } from './last-night'
import { type Peek, peekCache } from './peek'
import { storyOfNight } from './story'

let app: ReturnType<typeof createApp> | undefined

/** The Hono app; its deps (DB pool, RPC connection) are built at the first request. */
export function apiApp(): ReturnType<typeof createApp> {
  app ??= createApp(depsFromEnv(process.env))
  return app
}

// The origin is never contacted: requests go straight to the app above.
const INTERNAL = 'http://horagon.internal/api/v1'

let client: HoragonClient | undefined

/**
 * The local gates only (scripts/lib/serve.mjs `--upstream`): the first frames read API v1 over
 * HTTP from a loopback origin that serves recorded fixtures, so `/` is measured with real data and
 * no database. Unset in every deploy; any origin off this machine is ignored.
 */
export function localUpstream(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw)
    const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
    return u.protocol === 'http:' && local ? u.origin : null
  } catch {
    return null
  }
}

function serverClient(): HoragonClient {
  const upstream = localUpstream(process.env.HORAGON_LOCAL_UPSTREAM)
  client ??= upstream
    ? new HoragonClient({ baseUrl: `${upstream}/api/v1`, retries: 0 })
    : new HoragonClient({
        baseUrl: INTERNAL,
        // One try: the first frame renders without the data rather than wait for a retry.
        retries: 0,
        fetch: async (input, init) => {
          const req = input instanceof Request ? input : new Request(input, init)
          return apiApp().fetch(req)
        },
      })
  return client
}

/**
 * Nothing to keep: the read failed or was late. Thrown, so the data cache keeps nothing. When a
 * background refresh of a stale entry throws it, Next logs "revalidating cache with key: ..." once
 * per refresh and keeps the stale entry: expected while the database or the API is down.
 */
class Missing extends Error {}

/**
 * The data cache is for deploys: off in tests (no Next runtime), and for the local gates, whose
 * loopback upstream changes its answers by scenario (scripts/lib/serve.mjs `--upstream`).
 */
const dataCacheOn = () =>
  process.env.NEXT_RUNTIME !== undefined &&
  localUpstream(process.env.HORAGON_LOCAL_UPSTREAM) === null

/**
 * A snapshot read through Next's data cache, which every server instance shares: a cold instance
 * gets the last kept answer at once (a stale one is served while the cache reads again in the
 * background) instead of waiting on a cold database. A kept answer comes back as JSON: it is
 * checked again, never trusted as it is. `Missing` (the read failed or was late, nothing kept) is
 * null; any other failure of the cache itself reads directly. Off in tests and the local gates.
 */
async function throughDataCache<T>(
  kept: () => Promise<unknown>,
  check: (raw: unknown) => T | null,
  direct: () => Promise<T | null>,
): Promise<T | null> {
  if (!dataCacheOn()) return direct()
  try {
    const answer = check(await kept())
    if (answer !== null) return answer
  } catch (err) {
    if (err instanceof Missing) return null
  }
  return direct()
}

/**
 * The data cache alone, asked from inside a request, where a stale entry is served at once while
 * it refreshes in the background: the checked answer, or null on a failed read or any cache error.
 * Never reads directly. Null at once with the data cache off.
 */
async function keptNow<T>(
  kept: () => Promise<unknown>,
  check: (raw: unknown) => T | null,
): Promise<T | null> {
  if (!dataCacheOn()) return null
  try {
    return check(await kept())
  } catch {
    return null
  }
}

/**
 * The warm-up at server start runs outside any request: the data cache is not ready there (or
 * rebuilds a stale entry in the foreground), so it reads the cold database directly and holds the
 * one load slot. While it runs, a page asks the data cache itself (`keptNow`) beside it.
 */
interface BootWarm<T> {
  cache: Peek<T>
  /** The warm-up: `cache.warm()`, remembered while it runs. */
  warm(): Promise<void>
  /** True while the warm-up's read is still in flight. */
  running(): boolean
}

function bootWarm<T>(cache: Peek<T>): BootWarm<T> {
  let run: Promise<void> | null = null
  return {
    cache,
    warm() {
      const mine = cache.warm()
      run = mine
      void mine.finally(() => {
        if (run === mine) run = null
      })
      return mine
    },
    running: () => run !== null,
  }
}

/** The first non-null answer, or null once every read settled without one. */
function firstOf<T>(reads: Promise<T | null>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let left = reads.length
    for (const read of reads) {
      void read.then(
        (v) => {
          left -= 1
          if (v !== null) resolve(v)
          else if (left === 0) resolve(null)
        },
        () => {
          left -= 1
          if (left === 0) resolve(null)
        },
      )
    }
  })
}

/**
 * The held value at once; else one read (or the one in flight) within `capMs`, raced, when given,
 * against `kept` (the data cache asked from this request, whose answer is then held); else, when
 * that read is late or failed, the last good value this process ever held, at any age. Each
 * carries its own `asOf`, which the page shows, so an older snapshot is dated, never passed off as
 * new. Null only when no read ever answered.
 *
 * `kept` is asked while `booting` (the start's warm-up reads the cold database directly), and
 * whenever no read is in flight at all: a failed read is remembered for `failMs`, and without the
 * data cache a cold instance whose warm-up failed would show no counts for that long.
 */
async function heldWithin<T>(
  cache: Peek<T>,
  capMs: number,
  kept?: () => Promise<T | null>,
  booting = false,
): Promise<T | null> {
  const held = cache.peek()
  if (held) return held
  const reads = [cache.warm().then(() => cache.peek())]
  if (kept && (booting || !cache.busy())) {
    reads.push(
      kept().then((v) => {
        if (v !== null) cache.offer(v)
        return v
      }),
    )
  }
  const fresh = await within(firstOf(reads), capMs)
  return fresh ?? cache.last()
}

/** A snapshot's own read time (unix seconds) in ms: its freshness is judged by that. */
const asOfMs = (v: { asOf: number }) => v.asOf * 1000

const boards = ttlCache<InitialBoard>(INITIAL_TTL_MS)
const games = ttlCache<InitialGame>(INITIAL_TTL_MS)

/** The board's first frame (see lib/server/initial.ts). Never throws. */
export function initialBoard(): Promise<InitialBoard> {
  const now = Math.floor(Date.now() / 1000)
  return boards(
    'board',
    async () => {
      try {
        return await loadBoard(serverClient(), now)
      } catch {
        // depsFromEnv throws without its environment (a local build): no first-frame data.
        return { games: undefined, upcoming: null, now }
      }
    },
    (b) => b.games !== undefined,
  )
}

/**
 * A game page's first frame. A share image waits longer (OG_READ_MS) under a key of its own, so
 * it never shares a page's shorter wait. Never throws.
 */
export function initialGame(id: string, timeoutMs = INITIAL_TIMEOUT_MS): Promise<InitialGame> {
  const now = Math.floor(Date.now() / 1000)
  return games(
    timeoutMs === INITIAL_TIMEOUT_MS ? `game:${id}` : `game:${id}@${timeoutMs}`,
    async () => {
      try {
        return await loadGame(serverClient(), id, now, timeoutMs)
      } catch {
        return { game: undefined, missing: false, now }
      }
    },
    (g) => g.game !== undefined || g.missing,
  )
}

const practiceReads = ttlCache<PracticeRead>(INITIAL_TTL_MS)

/**
 * GET /practice, told apart (lib/server/initial.ts `loadPractice`): an answer, the feature off,
 * or the API down or slow. Only an answer or `off` is kept. Never throws.
 */
export function practiceRead(timeoutMs = INITIAL_TIMEOUT_MS): Promise<PracticeRead> {
  return practiceReads(
    'practice',
    async () => {
      try {
        return await loadPractice(serverClient(), timeoutMs)
      } catch {
        // depsFromEnv throws without its environment (a local build): the API is down.
        return { kind: 'down' }
      }
    },
    (r) => r.kind !== 'down',
  )
}

/**
 * GET /practice for the strip on `/`, the CTA and a Practice game's counterparty line (R8). Null
 * with FLAG_PRACTICE off (NOT_FOUND), and when the API failed or was slow. Never throws.
 */
export async function initialPractice(): Promise<PracticeResponse | null> {
  const read = await practiceRead()
  return read.kind === 'ok' ? read.practice : null
}

/** One ET game day's games, for its calendar file. Undefined when the API failed or was slow. */
export async function gamesOn(date: string): Promise<Game[] | undefined> {
  try {
    return await within(serverClient().games.list({ date }), INITIAL_TIMEOUT_MS)
  } catch {
    return undefined
  }
}

const targets = ttlCache<VerifyTarget | null | undefined>(INITIAL_TTL_MS)

/**
 * /verify/[market]'s lookup on the server (R6 part B), for its title and first frame, within
 * `timeoutMs` (the share image waits OG_READ_MS: three reads in a row, past a first frame's). Null when no
 * Horagon market has that address; undefined when the API failed or was slow (the view asks again
 * from the browser). Never throws.
 */
export function verifyTarget(
  market: string,
  timeoutMs: number = INITIAL_TIMEOUT_MS,
): Promise<VerifyTarget | null | undefined> {
  // A wait of its own per budget: a share image's longer wait never ends at a page's 1.5 s.
  return targets(
    `verify:${timeoutMs}:${market}`,
    async () => {
      try {
        return await within(lookupTarget(serverClient(), market), timeoutMs)
      } catch (err) {
        return isHoragonError(err) && (err.code === 'NOT_FOUND' || err.code === 'INVALID_INPUT')
          ? null
          : undefined
      }
    },
    (t) => t !== undefined,
  )
}

/** How long /agent keeps the agent's mode; the agent beats every 20 s. */
const AGENT_TTL_MS = 15_000
/** /health reads the database and the RPC: a little more time than a first frame gets. */
const AGENT_TIMEOUT_MS = 2_500
const agents = ttlCache<AgentBeat | null | undefined>(AGENT_TTL_MS)

/**
 * The reference agent's mode for /agent: GET /health's `agent`, from the agent's own heartbeat.
 * Null when there is no heartbeat; undefined when the API failed or was slow. Either way the page
 * says nothing about the mode. Only an answer is kept. Never throws.
 */
export function initialAgent(): Promise<AgentBeat | null | undefined> {
  return agents(
    'agent',
    async () => {
      try {
        const health = await within(serverClient().health(), AGENT_TIMEOUT_MS)
        return health === undefined ? undefined : (health.agent ?? null)
      } catch {
        return undefined
      }
    },
    (a) => a !== undefined,
  )
}

/**
 * GET /record for the proof line (first screen v2 §5.1, R28) and /limits: peeked, never awaited.
 * A count up to 10 min old is served; past 60 s (the edge's own cache of /record) a background
 * read starts, under the first frame's cap. A failed or empty read is remembered for 30 s, so a
 * down /record costs no route its time to first byte. The count only lags, and a lag only
 * undercounts: finals only grow. Held on globalThis: instrumentation.ts is bundled apart from the
 * pages, and its warm-up must fill the cache the pages peek.
 */
const shared = globalThis as typeof globalThis & { __horagonRecord?: Peek<RecordResponse> }
shared.__horagonRecord ??= peekCache<RecordResponse>(
  async () => {
    try {
      return await loadRecord(serverClient())
    } catch {
      // depsFromEnv throws without its environment (a local build): no counts.
      return null
    }
  },
  { freshMs: RECORD_TTL_MS, staleMs: RECORD_STALE_MS, failMs: RECORD_FAIL_MS },
)
const records = shared.__horagonRecord

/** The record's counts this process holds, or null (cold, or the last read failed). Never waits. */
export function peekRecord(): RecordResponse | null {
  return records.peek()
}

/** The warm-up (instrumentation.ts): one read at server start, settled before it resolves. */
export function warmRecord(): Promise<void> {
  return records.warm()
}

/**
 * GET /proof kept across server instances (Next's data cache, 60 s like the API's own
 * cache-control), so a cold instance shows the last kept counts, dated, while a newer read runs.
 * Its own generous bound, not the page's: a read that lands after the page stopped waiting
 * (proofWithin) is still kept for the next visitor.
 */
const keptProof = unstable_cache(
  async (): Promise<Proof> => {
    const proof = await loadProof(serverClient(), PROOF_READ_MS)
    if (!proof) throw new Missing()
    return proof
  },
  ['horagon-proof-v1'],
  { revalidate: PROOF_TTL_MS / 1000 },
)

/**
 * GET /proof for the home page's proof strip and chain tape (docs/fleet-and-proof.md 4.6). A count
 * up to 6 h old is served (its read line says when, with the date off today's); past 60 s a
 * background read starts, through the data cache (keptProof); a failed read is remembered for
 * 30 s. Held on globalThis so instrumentation.ts's warm-up fills the pages' cache.
 */
const checkProof = (raw: unknown) => ProofSchema.safeParse(raw).data ?? null
const sharedProof = globalThis as typeof globalThis & { __horagonProof?: Peek<Proof> }
sharedProof.__horagonProof ??= peekCache<Proof>(
  async () => {
    try {
      return await throughDataCache(keptProof, checkProof, () =>
        loadProof(serverClient(), PROOF_READ_MS),
      )
    } catch {
      // depsFromEnv throws without its environment (a local build): no counts.
      return null
    }
  },
  { freshMs: PROOF_TTL_MS, staleMs: PROOF_STALE_MS, failMs: PROOF_FAIL_MS, asOfMs },
)
const proofs = sharedProof.__horagonProof
/** Held on globalThis beside the cache it warms: instrumentation.ts and the pages share both. */
const sharedProofWarm = globalThis as typeof globalThis & { __horagonProofWarm?: BootWarm<Proof> }
if (sharedProofWarm.__horagonProofWarm?.cache !== proofs) {
  sharedProofWarm.__horagonProofWarm = bootWarm(proofs)
}
const proofWarm = sharedProofWarm.__horagonProofWarm

/** The proof this process holds, or null (cold, or the last read failed). Never waits. */
export function peekProof(): Proof | null {
  return proofs.peek()
}

/** The warm-up (instrumentation.ts): one read at server start, settled before it resolves. */
export function warmProof(): Promise<void> {
  return proofWarm.warm()
}

/**
 * The proof for one page: the held counts at once, else one read (or the one in flight) within
 * `capMs`, so a judge's visit to a cold or long-idle instance still gets numbers; while the
 * in-flight read is the start's warm-up (a direct read of a cold database), or no read is in flight
 * (the last one failed), the data cache is asked from this request beside it, so the kept counts
 * come at once. When every read is late or
 * failed, the last counts ever held, dated by their read line (heldWithin). Null only when no read
 * ever answered: the strip then says it was not read in time. Never throws.
 */
export function proofWithin(capMs: number = PROOF_CAP_MS): Promise<Proof | null> {
  return heldWithin(proofs, capMs, keptProofNow, proofWarm.running())
}

let keptProofRead: Promise<Proof | null> | null = null

/** The data cache's proof for a page during the warm-up: one ask at a time, shared. */
function keptProofNow(): Promise<Proof | null> {
  keptProofRead ??= keptNow(keptProof, checkProof).finally(() => {
    keptProofRead = null
  })
  return keptProofRead
}

/** GET /agents kept across server instances (Next's data cache), as keptProof. */
const keptAgents = unstable_cache(
  async (): Promise<AgentsBoard> => {
    const board = await loadAgents(serverClient(), AGENTS_READ_MS)
    if (!board) throw new Missing()
    return board
  },
  ['horagon-agents-v1'],
  { revalidate: AGENTS_TTL_MS / 1000 },
)

/**
 * GET /agents for /agent: one read at a time per instance, bounded by AGENTS_READ_MS, never by a
 * page's wait, so a read that lands after a page stopped waiting fills the cache for the next
 * visitor; through the data cache (keptAgents), so a cold instance starts from the last kept
 * board. A failed read is remembered for AGENTS_FAIL_MS.
 */
const boardsOfAgents = peekCache<AgentsBoard>(
  async () => {
    try {
      return await throughDataCache(
        keptAgents,
        (raw) => AgentsBoardSchema.safeParse(raw).data ?? null,
        async () => (await loadAgents(serverClient(), AGENTS_READ_MS)) ?? null,
      )
    } catch {
      return null
    }
  },
  { freshMs: AGENTS_TTL_MS, staleMs: AGENTS_STALE_MS, failMs: AGENTS_FAIL_MS, asOfMs },
)

/**
 * The /agent board: the held board at once, else the read (or the one in flight) within the first
 * frame's budget; when that read is late or failed, the last board ever held, dated by its read
 * line (heldWithin). Undefined only when no read ever answered (the page says so). Never throws.
 */
export async function initialAgents(
  capMs: number = INITIAL_TIMEOUT_MS,
): Promise<AgentsBoard | undefined> {
  return (await heldWithin(boardsOfAgents, capMs)) ?? undefined
}

type Story = { night: Night; game: NightGame } | null

/** The shared /nights reads, one per date (STORY_READ_CAP_MS); only a found story is kept. */
const stories = ttlCache<Story>(STORY_TTL_MS)

/**
 * GET /nights/{date} kept across server instances (Next's data cache, 10 min like the API's own
 * cache-control), so a cold instance tells a finished night at once instead of reading its whole
 * history again. Asked only for a settled night (every game of its date seen over), so a night
 * that may still gain a game is never kept; a failed or late read throws, and nothing is kept.
 */
const keptNight = unstable_cache(
  async (date: string): Promise<Night> => {
    const night = await loadNight(serverClient(), date, STORY_READ_CAP_MS)
    if (!night) throw new Missing()
    return night
  },
  ['horagon-night-v1'],
  { revalidate: STORY_TTL_MS / 1000 },
)

/** How long / keeps last night per instance, and how often the data cache checks it again. */
const LAST_NIGHT_TTL_MS = 60_000
const lastNights = ttlCache<LastNight | null | undefined>(LAST_NIGHT_TTL_MS)

/** Not kept across instances: carries what the read saw (an unsettled night, none, or nothing). */
class NotKept extends Error {
  constructor(readonly seen: LastNight | null | undefined) {
    super('last night not kept')
  }
}

/**
 * Last night kept across server instances (Next's data cache), per ET night, so a cold instance
 * tells it at once instead of asking six ET days of /games again over a cold database. Only a
 * settled night (every game of its date seen over) is kept, and it is checked again every
 * LAST_NIGHT_TTL_MS; anything else throws `NotKept` with what was seen, and nothing is kept.
 */
const keptLastNight = unstable_cache(
  async (night: string): Promise<LastNight> => {
    const now = Math.floor(Date.now() / 1000)
    const seen = await readLastNight(serverClient(), now, STORY_READ_CAP_MS)
    if (seen?.settled === true && etNight(now) === night) return seen
    throw new NotKept(seen)
  },
  ['horagon-last-night-v1'],
  { revalidate: LAST_NIGHT_TTL_MS / 1000 },
)

async function readLastNightNow(now: number): Promise<LastNight | null | undefined> {
  if (!dataCacheOn()) return readLastNight(serverClient(), now, STORY_READ_CAP_MS)
  try {
    // A kept answer comes back as JSON: it is checked again, never trusted as it is.
    const kept: unknown = await keptLastNight(etNight(now))
    if (isLastNight(kept)) return kept
  } catch (err) {
    if (err instanceof NotKept) return err.seen
  }
  return readLastNight(serverClient(), now, STORY_READ_CAP_MS)
}

/**
 * "Last night on the dial" for / (R10). The night; null only when every day asked answered with no
 * final NBA game; undefined when the API was late or failed (`readLastNight`), so a page says
 * nothing about absence. One read per ET night is shared and runs up to STORY_READ_CAP_MS, so a
 * request that stops waiting (each part of / waits its own budget, with `within`) still leaves its
 * answer to the next. Only a found night is kept, for 60 s per instance and, settled, across
 * instances; per ET night, so a page asked for again just after the 06:00 ET rollover
 * (components/tonight-board.tsx) gets the night that has just become last night, not the one
 * before it. Never throws.
 */
export function initialLastNight(): Promise<LastNight | null | undefined> {
  const now = Math.floor(Date.now() / 1000)
  return lastNights(
    `last-night:${etNight(now)}`,
    async () => {
      try {
        return await readLastNightNow(now)
      } catch {
        return undefined
      }
    },
    (n) => n != null,
  )
}

async function readNight(date: string, settled: boolean): Promise<Night | null> {
  if (!dataCacheOn() || !settled) return loadNight(serverClient(), date, STORY_READ_CAP_MS)
  try {
    // A kept answer comes back as JSON: it is checked again, never trusted as it is.
    const kept = NightSchema.safeParse(await keptNight(date))
    if (kept.success && kept.data.date === date) return kept.data
  } catch (err) {
    if (err instanceof Missing) return null
  }
  return loadNight(serverClient(), date, STORY_READ_CAP_MS)
}

/**
 * The story card's night on / (first-screen W1, §7.2): GET /nights/{date} for the ET `date`, and
 * the game it tells (`pickStory`). Null when the night has no story, or the API failed or was
 * slower than `timeoutMs`; the hero then shows the night's strip and the card its compact form.
 * One read per date is shared and runs up to STORY_READ_CAP_MS whatever this caller's wait, so a
 * request that stops waiting still leaves its answer to the next; a found story is kept 10 min
 * per instance and, for a `settled` night, across instances too. Never throws.
 */
export async function initialStory(
  date: string,
  timeoutMs = INITIAL_TIMEOUT_MS,
  settled = false,
): Promise<Story> {
  const shared = stories(
    `story:${date}`,
    async () => {
      try {
        const night = await readNight(date, settled)
        return night ? storyOfNight(night) : null
      } catch {
        // depsFromEnv throws without its environment (a local build): no story.
        return null
      }
    },
    (s) => s !== null,
  )
  return (await within(shared, timeoutMs)) ?? null
}

/**
 * The night `/` tells and its story (storyNight, then initialStory): for "check one" on the proof
 * line (/verify) and the results to check on /limits, so all three name the same night. Both are
 * null with no final night in the last six days, or when the API failed or was slow; `unknown`
 * says which (a read that failed or was late), so no page reads a failed read as "none" (§10).
 * Never throws.
 */
export async function latestStory(): Promise<{
  told: LastNight | null
  story: { night: Night; game: NightGame } | null
  unknown?: boolean
}> {
  const [initial, lastNight] = await Promise.all([initialBoard(), initialLastNight()])
  const told = storyNight(initial.games, initial.now, lastNight ?? null)
  const story = told
    ? await initialStory(told.date, INITIAL_TIMEOUT_MS, told.settled === true)
    : null
  const unknown = !told && (lastNight === undefined || initial.games === undefined)
  return { told, story, ...(unknown ? { unknown } : {}) }
}

/**
 * A night's page and share image (M6): its story, `none` only when GET /nights/{date} answered
 * with no final game to tell, and `unknown` when the read failed or was late, so a page never
 * says a night has no final game from a read that did not answer (first-screen §10). Both reads
 * share one `timeoutMs` budget: the second waits only what the first left.
 */
export async function nightStory(
  date: string,
  timeoutMs = INITIAL_TIMEOUT_MS,
): Promise<{ kind: 'found'; story: NonNullable<Story> } | { kind: 'none' } | { kind: 'unknown' }> {
  const deadline = Date.now() + timeoutMs
  const story = await initialStory(date, timeoutMs)
  if (story) return { kind: 'found', story }
  let night: Night | null = null
  try {
    const left = deadline - Date.now()
    night = left > 0 ? await loadNight(serverClient(), date, left) : null
  } catch {
    // depsFromEnv throws without its environment (a local build): nothing is known.
  }
  if (!night) return { kind: 'unknown' }
  const told = storyOfNight(night)
  return told ? { kind: 'found', story: told } : { kind: 'none' }
}
