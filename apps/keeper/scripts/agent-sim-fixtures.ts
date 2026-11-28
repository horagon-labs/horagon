// Writes the reference agent's simulation fixtures (src/agent/sim-fixture.ts) from the public
// API: for every NBA game of each ET date, its detail, its history and its market state, compacted
// to test/fixtures/agent-sim/<date>/<gameId>.json. Public GETs only: no key, no RPC, no write
// anywhere but the fixture folder. A game that is not final yet is skipped unless --allow-live.
// A game already recorded as final is kept unless --refetch.
//   pnpm --filter @horagon/keeper exec tsx scripts/agent-sim-fixtures.ts --date 2026-11-27 [--date ...] [--allow-live] [--refetch] [--api https://www.horagon.xyz/api/v1]
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  ApiGameDetailSchema,
  ApiHistorySchema,
  ApiMarketStateSchema,
  compactGame,
  type SimFixture,
  SimFixtureSchema,
} from '../src/agent/sim-fixture'
import { stripArgSeparator } from '../src/ops/args'

const DEFAULT_API = 'https://www.horagon.xyz/api/v1'
export const FIXTURE_DIR = join(import.meta.dirname, '../test/fixtures/agent-sim')
const TIMEOUT_MS = 20_000

const GameListSchema = z.object({
  games: z.array(z.object({ id: z.string(), league: z.string(), status: z.string() })),
})

async function getJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'horagon-agent-sim' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`)
  return schema.parse(await res.json())
}

/** One line per snapshot and price point, so a diff of a refetch reads by the row. */
export function fixtureJson(f: SimFixture): string {
  const rows = (xs: unknown[]) =>
    xs.length === 0 ? '[]' : `[\n${xs.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`
  const fields = Object.entries(f).map(([k, v]) => {
    const body = Array.isArray(v) ? rows(v) : JSON.stringify(v)
    return `  ${JSON.stringify(k)}: ${body}`
  })
  return `{\n${fields.join(',\n')}\n}\n`
}

/** A fixture already written for a final game: kept unless --refetch. */
async function recordedFinal(file: string): Promise<boolean> {
  try {
    return SimFixtureSchema.parse(JSON.parse(await readFile(file, 'utf8'))).finalTs !== null
  } catch {
    return false
  }
}

async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: stripArgSeparator(argv),
    options: {
      date: { type: 'string', multiple: true },
      'allow-live': { type: 'boolean', default: false },
      refetch: { type: 'boolean', default: false },
      api: { type: 'string', default: DEFAULT_API },
    },
  })
  const dates = values.date ?? []
  if (dates.length === 0 || dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) {
    throw new Error('pass --date YYYY-MM-DD at least once')
  }
  const api = values.api.replace(/\/$/, '')
  for (const date of dates) {
    const list = await getJson(`${api}/games?date=${date}`, GameListSchema)
    const dir = join(FIXTURE_DIR, date)
    await mkdir(dir, { recursive: true })
    for (const g of list.games.filter((x) => x.league === 'NBA')) {
      if (g.status !== 'final' && !values['allow-live']) {
        console.log(`${date} ${g.id}: ${g.status}, skipped`)
        continue
      }
      const file = join(dir, `${g.id}.json`)
      if (!values.refetch && (await recordedFinal(file))) {
        console.log(`${date} ${g.id}: recorded final already, kept`)
        continue
      }
      const game = await getJson(`${api}/games/${g.id}`, ApiGameDetailSchema)
      const history = await getJson(`${api}/games/${g.id}/history`, ApiHistorySchema)
      const winner = game.markets.find((m) => m.kind === 'winner')
      if (!winner) throw new Error(`${g.id}: no winner market`)
      const market = await getJson(`${api}/markets/${winner.pubkey}`, ApiMarketStateSchema)
      const f = compactGame({
        game,
        history,
        market,
        gameDate: date,
        fetchedAt: Math.floor(Date.now() / 1000),
      })
      await writeFile(file, fixtureJson(f))
      console.log(
        `${date} ${g.id} ${f.away}@${f.home}: ${f.snapshots.length} snapshots, ${f.prices.length - 1} price changes, ${f.activity.agentSwaps} agent swaps, final ${f.finalTs !== null}`,
      )
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2))
}
