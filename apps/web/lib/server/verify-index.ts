// The /verify index (first screen v2 §5.1): "check one" on the proof line lands here, and this
// answers 307 to the latest story's market on /verify, or to /limits#check when there is none. A
// 307, never a 308: the target moves as nights end. Pure; app/verify/route.ts loads the night.
import type { NightGame } from '@horagon/sdk'
import type { LastNight } from './last-night'

/** Where "check one" goes when no result can be named. */
export const NO_RESULT_TARGET = '/limits#check'

/** The path to redirect to: the story's market, else the told night's lead row's, else limits. */
export function verifyIndexTarget(
  story: { game: Pick<NightGame, 'market'> } | null,
  told: Pick<LastNight, 'rows'> | null,
): string {
  const market = story?.game.market ?? told?.rows[0]?.market
  return market ? `/verify/${market}` : NO_RESULT_TARGET
}
