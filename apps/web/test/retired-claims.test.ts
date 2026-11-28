// First-screen v2 S1 (brief R4): every retired claim stays out of the web app's source, comments
// included. A market closes when the keeper first reads the final (seconds to minutes after the
// last play), end_ts at the latest, never "at the buzzer"; our disclosed bot works within
// per-game caps, so no price "follows the game" or moves "with every run"; and its 90 s wait is
// never stated bare. words.test.ts bans the single words in product strings; this file bans the
// retired sentences and names everywhere in the source.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk/notice'
import { describe, expect, it } from 'vitest'
import { HERO_LINE, HERO_STEPS } from '../components/chrono/hero'
import { AGENT_DISCLOSURE } from '../lib/agent'
import { STOP_SPOKEN } from '../lib/chrono/stop'
import { SITE_DESCRIPTION } from '../lib/meta'

const WEB = join(import.meta.dirname, '..')
/** Every folder of web source; the test folder is left out, as it names the claims to ban them. */
const SOURCES = ['app', 'components', 'lib', 'content']
const ROOT_FILES = ['instrumentation-client.ts', 'next.config.ts', 'proxy.ts']

/** The retired lines of brief R4, matched in any case. */
const RETIRED: readonly string[] = [
  // HERO_LINE_MOVED, SITE_DESCRIPTION
  'move with every run',
  // HERO_STEPS[2]
  'move with the game',
  // HERO_LINE (and the og image that drew it), stateLine, state.ts, clutch.ts, me.ts
  'until the final buzzer',
  // story C8
  'at the buzzer the price',
  // STOP_SPOKEN and the stop line, stateLine's closed line
  'stopped at the buzzer',
  // BUZZER_CLOSED, copy.ts's external LP note, study-view, agent-view
  'at the final buzzer',
  'before the buzzer close',
  // agent-view's lead
  'follows the game',
  // AGENT_DISCLOSURE's bare 90 s rule
  's without another trade',
  // the holder's line after the stop: the price at the close, not at a horn
  'at the horn the price',
  // the retired names
  'HERO_LINE_MOVED',
  'BUZZER_CLOSED',
  'heroMoved',
]

function sourceFiles(): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (const dir of SOURCES) {
    const files = readdirSync(join(WEB, dir), { recursive: true, encoding: 'utf8' })
    for (const f of files.filter((f) => /\.(tsx?|mjs|css|json|mdx?)$/.test(f))) {
      // readdirSync joins with the platform's separator; the names here use '/'.
      out.push([`${dir}/${f.replaceAll('\\', '/')}`, readFileSync(join(WEB, dir, f), 'utf8')])
    }
  }
  for (const f of ROOT_FILES) out.push([f, readFileSync(join(WEB, f), 'utf8')])
  return out
}

describe('retired claims (brief R4)', () => {
  it('reads the whole web source', () => {
    const files = sourceFiles()
    expect(files.length).toBeGreaterThan(100)
    expect(files.some(([f]) => f === 'components/chrono/hero.tsx')).toBe(true)
    expect(files.some(([f]) => f === 'app/opengraph-image.tsx')).toBe(true)
  })

  it('finds 0 retired lines in the source, comments included', () => {
    const hits = sourceFiles().flatMap(([file, text]) => {
      const low = text.toLowerCase()
      return RETIRED.filter((r) => low.includes(r.toLowerCase())).map((r) => `${file}: ${r}`)
    })
    expect(hits).toEqual([])
  })

  it('writes the replacements: the close is our first read of the final', () => {
    expect(HERO_LINE).toBe(
      'Call the winner while the NBA game is on. Open until our first read of the final.',
    )
    expect(HERO_STEPS[2]).toBe('Watch the price beside the score; claim after the result.')
    expect(SITE_DESCRIPTION).toBe(
      `Call NBA games live on Horagon: one market per game, open until our first read of the final. ${PLAY_MONEY_NOTICE}`,
    )
    expect(STOP_SPOKEN).toBe('Trading closed')
  })

  it('says the agent works within caps, and states no bare 90 s rule', () => {
    expect(AGENT_DISCLOSURE).toBe(
      'A disclosed Horagon agent trades toward the model, within per-game caps, so the price can stand still. It never counts as a fan.',
    )
    expect(AGENT_DISCLOSURE).not.toMatch(/\d+\s?s\b/)
  })
})
