// The words of a call in flight (first screen v2 §3.3), one source for the crown's button, its
// live region and the face's state line (lib/chrono/face.ts). They follow the system and never run
// ahead of it: nothing here says "recorded" before the chain's confirmed answer, and the receipt's
// own words live in lib/receipt.ts, which only a confirmed status reaches.
import type { TradeAction } from '@horagon/sdk'
import type { TradeStage } from '../trade-shared'

/** What the reader is doing: a buy is a call, a sell is a sale. */
export type CallNoun = 'call' | 'sale'

export const nounOf = (action: TradeAction): CallNoun => (action === 'buy' ? 'call' : 'sale')

/** The button's line for each stage but `confirming`, which counts its seconds. */
export function phaseLine(stage: Exclude<TradeStage, 'confirming'>, noun: CallNoun): string {
  switch (stage) {
    case 'building':
      return `Preparing your ${noun}…`
    case 'signing':
      return 'Signing with your play wallet…'
    case 'submitting':
      return `Sending your ${noun}…`
    case 'requoting':
      return 'The price moved · getting a new quote…'
  }
}

/** "Recording your call · 3 s": whole seconds since the release, never below 0. */
export const recordingLine = (noun: CallNoun, secs: number): string =>
  `Recording your ${noun} · ${Math.max(0, Math.floor(Number.isFinite(secs) ? secs : 0))} s`

/**
 * What the crown's one polite region says for a stage. Signing takes milliseconds and is not
 * announced: it keeps the words of the stage before it, so the region does not change.
 */
export function phaseSpoken(stage: TradeStage, noun: CallNoun): string {
  switch (stage) {
    case 'building':
    case 'signing':
      return `Preparing your ${noun}`
    case 'submitting':
      return `Sending your ${noun}`
    case 'confirming':
      return `Recording your ${noun}`
    case 'requoting':
      return phaseLine('requoting', noun)
  }
}

/** The receipt's heading, once the chain says confirmed (§3.5). */
export const recordedHeading = (noun: CallNoun): string =>
  noun === 'call' ? 'Call recorded' : 'Sale recorded'

/** The unsure card's title (§10.1). */
export const unsureTitle = (noun: CallNoun): string => `Your ${noun} may still land`

/** The landed-and-failed box's title (§10.1). */
export const failedTitle = (noun: CallNoun): string => `Your ${noun} did not go through`
