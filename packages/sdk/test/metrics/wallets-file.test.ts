// The repo's docs/metrics-wallets.json must stay valid for the official count as pre-registered:
// ops/prepush-check.sh runs the count-fans.mjs of the pre-registration commit on every change to
// the file, and that copy knows exactly these roles. A new role would fail that check and make
// the official count reject the file, so roles are never added; a new kind of team wallet takes
// one of these (the agent fleet's wallets are team-burner, named in docs/fleet-wallets.json).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateWalletsFile } from '../../../../scripts/count-fans.mjs'

/** TEAM_ROLES of scripts/count-fans.mjs at the pre-registration commit (docs/metrics.md). */
const PREREGISTERED_ROLES = [
  'deployer',
  'creator',
  'sponsor',
  'attestor',
  'guardian-1',
  'guardian-2',
  'treasury',
  'squads-member',
  'team-burner',
  'spike',
]

const file = JSON.parse(
  readFileSync(new URL('../../../../docs/metrics-wallets.json', import.meta.url), 'utf8'),
) as { teamWallets: Array<{ pubkey: string; role: string }> }

describe("the repo's wallets file", () => {
  it('uses only the pre-registered team roles', () => {
    const unknown = file.teamWallets.filter((w) => !PREREGISTERED_ROLES.includes(w.role))
    expect(unknown).toEqual([])
  })

  it('validates with the count script, which knows no role beyond them', () => {
    expect(validateWalletsFile(file).ok).toBe(true)
    const script = readFileSync(
      new URL('../../../../scripts/count-fans.mjs', import.meta.url),
      'utf8',
    )
    const block = /const TEAM_ROLES = new Set\(\[([^\]]*)\]\)/.exec(script)?.[1] ?? ''
    expect([...block.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(PREREGISTERED_ROLES)
  })
})
