// The derived story (src/data/story.json, written by `derive`) and the reads a scene needs.
import data from '../data/story.json'
import type { PathPoint, Story, StoryGame, StoryNight } from './types'

export type { PathPoint, Story, StoryGame, StoryNight } from './types'

export const story = data as Story

export function nightOf(date: string, s: Story = story): StoryNight {
  const n = s.nights.find((x) => x.date === date)
  if (!n) throw new Error(`no snapshot for ET ${date}`)
  return n
}

export function gameOf(id: string, s: Story = story): StoryGame {
  const g = s.nights.flatMap((n) => n.games).find((x) => x.id === id)
  if (!g) throw new Error(`no game ${id} in the story`)
  return g
}

export function pathOf(id: string, s: Story = story): PathPoint[] {
  const p = s.paths[id]
  if (!p?.length) throw new Error(`no path for ${id}`)
  return p
}

/** The overall hero (rules.ts pickHero over every snapshotted night). */
export const heroGame = (s: Story = story) => gameOf(s.hero.id, s)

/** "November 27" for an ET date (YYYY-MM-DD). */
export function dateWords(date: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`))
}

/** "Nov 27" for an ET date. */
export function dateShort(date: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`))
}

/** The score from a side: "down 17", "up 3", "level". */
export function margin(m: { winnerScore: number; loserScore: number }): string {
  const d = m.winnerScore - m.loserScore
  return d === 0 ? 'level' : d < 0 ? `down ${-d}` : `up ${d}`
}

/** Swaps on one market, or a whole night: the agent's share. */
export function swaps(calls: { agent: number; fans: number; others: number }) {
  return { agent: calls.agent, fans: calls.fans, total: calls.agent + calls.fans + calls.others }
}
