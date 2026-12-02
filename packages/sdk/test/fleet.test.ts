import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FLEET_AGENTS, fleetAgent, isValidAgentName } from '../src'

describe('the agent fleet roster', () => {
  it('names five agents, each a valid, unreserved kit agent name, none twice', () => {
    const names = FLEET_AGENTS.map((a) => a.name)
    expect(names).toEqual([
      'fleet-steady',
      'fleet-momentum',
      'fleet-fade',
      'fleet-closer',
      'fleet-anchor',
    ])
    for (const name of names) expect(isValidAgentName(name)).toBe(true)
    expect(new Set(names).size).toBe(names.length)
  })

  it('gives every agent a title and a one-line strategy within the copy rules', () => {
    for (const a of FLEET_AGENTS) {
      expect(a.title.length).toBeGreaterThan(0)
      expect(a.strategy).toMatch(/^[A-Z].*\.$/)
      expect(a.strategy).not.toMatch(/[\r\n!]/)
      expect(`${a.title} ${a.strategy}`).not.toMatch(/\b(bets?|wagers?|odds|gambl\w*|luck\w*)\b/i)
    }
  })

  it('finds an agent by its memo name only', () => {
    expect(fleetAgent('fleet-fade')?.title).toBe('Fade the swing')
    expect(fleetAgent('fade')).toBeUndefined()
  })

  it("matches the names of the repo's docs/fleet-wallets.json, in order", () => {
    const file = JSON.parse(
      readFileSync(new URL('../../../docs/fleet-wallets.json', import.meta.url), 'utf8'),
    ) as { agents: Array<{ name: string }> }
    expect(file.agents.map((a) => a.name)).toEqual(FLEET_AGENTS.map((a) => a.name))
  })
})
