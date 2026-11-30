import { errorSummary, type GameDetail, HoragonError, isHoragonError } from '@horagon/sdk'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { jsonSafe } from '../format'

export const GameIdInput = z
  .string()
  .regex(/^[a-z]{2,8}-[A-Za-z0-9]{1,16}$/)
  .describe('A Horagon game id, e.g. "nba-401910046" (from list_games).')

export const EtDateInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('An NBA game date: the US Eastern (ET) calendar day of tip-off, YYYY-MM-DD.')

/** A tool's answer: a short summary for people, then the same facts as JSON for programs. */
export function toolResult(summary: string, data: Record<string, unknown>): CallToolResult {
  const structured = jsonSafe(data) as Record<string, unknown>
  return {
    content: [
      { type: 'text', text: summary },
      { type: 'text', text: JSON.stringify(structured) },
    ],
    structuredContent: structured,
  }
}

export function toolError(err: unknown): CallToolResult {
  const s = errorSummary(err)
  const hint = isHoragonError(err) && err.hint ? ` ${err.hint}` : ''
  return {
    isError: true,
    content: [{ type: 'text', text: `${s.code ? `${s.code}: ` : ''}${s.message}.${hint}` }],
  }
}

/** The game's winner market (YES = the home team wins). */
export function winnerMarket(game: { id: string; markets: GameDetail['markets'] }) {
  const m = game.markets.find((x) => x.kind === 'winner')
  if (!m) throw new HoragonError('NOT_FOUND', `${game.id} has no winner market`)
  return m
}

export function matchup(g: { away: string; home: string }): string {
  return `${g.away} @ ${g.home}`
}

/** "final 116-91 ORL" or "live 54-60 Q3 4:20": away first, as the matchup reads. */
export function scoreLine(g: {
  status: string
  away: string
  home: string
  awayScore: number
  homeScore: number
}): string {
  if (g.status === 'scheduled') return 'scheduled'
  const lead =
    g.homeScore === g.awayScore ? 'tied' : g.homeScore > g.awayScore ? `${g.home}` : `${g.away}`
  return `${g.status} ${g.away} ${g.awayScore}-${g.homeScore} ${g.home}${g.status === 'final' ? `, ${lead} won` : ''}`
}
