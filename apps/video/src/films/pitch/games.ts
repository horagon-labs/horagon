// The counted markets of ET 11-27, 11-28 and 11-29, as `film:fetch -- --only games` saved them
// (data/films/games.json), each value with the answer it came from.
import games from '../../../data/films/games.json'

export interface CountedGame {
  id: string
  date: string
  away: string
  home: string
  endTs: number
  proposedAt: number | null
  /** null: never capped; "not served": the answer predates the field. */
  cappedAt: number | null | string
  externalLp: boolean | null
  url: string
  fetchedAt: string
}

export const nightGames = (): CountedGame[] => games as CountedGame[]

/** The 15 games after the pacing fix (ET 11-28 and 11-29), in end-time order. */
export function capGames(): Array<CountedGame & { cappedAt: number | null }> {
  const after = nightGames().filter((g) => g.date !== '2026-11-27')
  for (const g of after) {
    if (typeof g.cappedAt === 'string') throw new Error(`${g.id}: cappedAt not served when read`)
    if (g.proposedAt === null) throw new Error(`${g.id}: not proposed`)
  }
  return (after as Array<CountedGame & { cappedAt: number | null }>).sort(
    (a, b) => a.endTs - b.endTs || a.id.localeCompare(b.id),
  )
}
