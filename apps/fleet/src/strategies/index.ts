// The five fleet strategies, by agent name (FLEET_AGENTS in @horagon/sdk holds the board copy).
import { anchor } from './anchor'
import { closer } from './closer'
import type { FleetStrategy } from './common'
import { fade } from './fade'
import { momentum } from './momentum'
import { steady } from './steady'

export type { FleetStrategy } from './common'

/** A fresh strategy, with its own empty memory, for each fleet agent name. */
export const STRATEGIES: Readonly<Record<string, () => FleetStrategy>> = {
  'fleet-steady': steady,
  'fleet-momentum': momentum,
  'fleet-fade': fade,
  'fleet-closer': closer,
  'fleet-anchor': anchor,
}
