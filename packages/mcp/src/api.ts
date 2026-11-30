// The Horagon API v1, read with the SDK's own schemas, made lenient only for the fields a newer
// API build adds (the reference agent's cap, a night's moments and halt time, a night game's
// end_ts and proposal time), so the server works against the deployed build and the one before
// it. A field the API does not serve stays
// absent; nothing fills it in here.
import {
  GameActivitySchema,
  GameDetailSchema,
  GameSchema,
  HistorySchema,
  HoragonError,
  NightGameSchema,
  NightSchema,
  ProblemSchema,
} from '@horagon/sdk'
import { z } from 'zod'

const AgentTallySchema = GameActivitySchema.shape.agent.extend({
  cappedAt: z.number().int().nullable().optional(),
  capKind: z.enum(['swaps', 'budget']).nullable().optional(),
})
export const GameDetailLenientSchema = GameDetailSchema.extend({
  activity: GameActivitySchema.extend({ agent: AgentTallySchema }),
})
export const NightGameLenientSchema = NightGameSchema.partial({
  agent: true,
  moments: true,
  firstFinalReadTs: true,
  haltTs: true,
  closedAt: true,
  endTs: true,
}).extend({
  resolution: NightGameSchema.shape.resolution.partial({ evidenceHash: true, proposedAt: true }),
})
export const NightLenientSchema = NightSchema.extend({ games: z.array(NightGameLenientSchema) })

export type GameDetailLenient = z.infer<typeof GameDetailLenientSchema>
export type NightGameLenient = z.infer<typeof NightGameLenientSchema>
export type NightLenient = z.infer<typeof NightLenientSchema>
export type GameRow = z.infer<typeof GameSchema>
export type History = z.infer<typeof HistorySchema>

export class HoragonApi {
  readonly base: string
  constructor(
    base: string,
    private readonly fetchImpl: typeof fetch,
    private readonly timeoutMs = 20_000,
  ) {
    this.base = base.replace(/\/+$/, '')
  }

  games(date?: string): Promise<GameRow[]> {
    const q = date ? `?date=${encodeURIComponent(date)}` : ''
    return this.get(`/games${q}`, z.object({ games: z.array(GameSchema) })).then((r) => r.games)
  }

  game(id: string): Promise<GameDetailLenient> {
    return this.get(`/games/${encodeURIComponent(id)}`, GameDetailLenientSchema)
  }

  history(id: string): Promise<History> {
    return this.get(`/games/${encodeURIComponent(id)}/history`, HistorySchema)
  }

  night(date: string): Promise<NightLenient> {
    return this.get(`/nights/${encodeURIComponent(date)}`, NightLenientSchema)
  }

  private async get<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> {
    const url = `${this.base}${path}`
    let last: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 300 * 2 ** (attempt - 1)))
      let res: Response
      try {
        res = await this.fetchImpl(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        })
      } catch (cause) {
        last = new HoragonError('NETWORK', `GET ${path}: no response`, { cause })
        continue
      }
      if (res.status >= 500) {
        last = new HoragonError('NETWORK', `GET ${path} answered ${res.status}`)
        continue
      }
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok) {
        const p = ProblemSchema.safeParse(body)
        throw new HoragonError(
          p.success ? p.data.code : res.status === 404 ? 'NOT_FOUND' : 'INVALID_INPUT',
          p.success ? p.data.detail : `GET ${path} answered ${res.status}`,
          p.success && p.data.hint ? { hint: p.data.hint } : {},
        )
      }
      const parsed = schema.safeParse(body)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw new HoragonError(
          'NETWORK',
          `GET ${path}: unexpected response shape (${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid'})`,
        )
      }
      return parsed.data
    }
    throw last
  }
}
