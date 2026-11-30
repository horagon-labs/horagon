// One sample of every face row (first-screen v2 §2.3), for the face tests and the dev gallery
// (app/dev/face). Each is read by `faceFromGame` from the fixtures at 9:08 PM ET, the same API
// shapes the board and the game page get, or by `faceFromNight` from the served ET 11-27 night;
// a row the data cannot reach by itself (the call's own phases) adds only the call to a live face.
import { DEFAULT_DISPUTE_WINDOW_SECS, type NightGame } from '@horagon/sdk'
import type { FaceInput, FaceRow } from './face'
import { faceFromGame, faceFromNight } from './face-data'
import { at, game, history, market, NOW } from './fixtures'

const iso = (secs: number) => new Date(secs * 1000).toISOString()
const H = history()
/** The fixture history's own times: the agent's last swap lands on its 4th snapshot. */
const CAP_TS = H.snapshots[3]?.ts ?? NOW

const activity = (over: { cappedAt?: number | null; agent?: number; fans?: number } = {}) => ({
  agent: {
    wallet: 'Agent111111111111111111111111111111111111111',
    swaps: over.agent ?? 12,
    wallets: 1,
    volumeUsdc: '600',
    cappedAt: over.cappedAt ?? null,
    capKind: over.cappedAt != null ? ('budget' as const) : null,
  },
  fans: { swaps: over.fans ?? 0, wallets: over.fans ? 1 : 0, volumeUsdc: '0' },
  others: { swaps: 0, wallets: 0, volumeUsdc: '0' },
})

const final = {
  status: 'final' as const,
  homeScore: 101,
  awayScore: 99,
  period: 4,
  clockSecs: null,
}

/** A live face with the call in one of its phases (§3.3): before 77%, after the quote 79%. */
const withCall = (kind: 'asked' | 'unsure' | 'recorded'): FaceInput => {
  const live = faceFromGame({ game: game(), market: market(), now: NOW })
  return {
    ...live,
    quote: kind === 'asked' ? { after: 0.79 } : null,
    call: { kind, before: 0.77, after: 0.79 },
    entry: kind === 'recorded' ? 0.782 : null,
    words: { ...live.words, phase: 'recording', phaseSecs: 3 },
  }
}

export type SampleKey = FaceRow | 'who-moved' | 'closing' | 'practice' | 'stale' | 'last-night'

/** Every row of §2.3 and the aux states, keyed by row; `night` is the ET 11-27 ATL @ BOS game. */
export function faceSamples(night: NightGame): Record<SampleKey, FaceInput> {
  const closedNight = faceFromNight(
    // The same game before its result was proposed: trading closed on chain, the result pending.
    { ...night, resolution: { ...night.resolution, status: 'halted' } },
    'final',
    night.firstFinalReadTs ?? NOW,
  )
  const lastNight = faceFromNight(night, 'low', at('2026-11-28T15:00:00Z'))
  if (!closedNight || !lastNight) throw new Error('the night has no final or low frame')
  const scheduledTip = NOW + 3 * 3_600 + 12 * 60 + 3_600
  return {
    loading: { ...faceFromGame({ game: game(), market: market(), now: NOW }), loading: true },
    void: faceFromGame({ game: game({ status: 'postponed' }), market: market(), now: NOW }),
    scheduled: faceFromGame({
      game: game({ status: 'scheduled', scheduledTipoff: iso(scheduledTip), markets: [] }),
      now: NOW,
    }),
    'opening-late': faceFromGame({
      game: game({ status: 'scheduled', scheduledTipoff: iso(NOW + 3_600 - 180), markets: [] }),
      now: NOW,
    }),
    'no-market': faceFromGame({ game: game({ markets: [] }), now: NOW }),
    'market-open': faceFromGame({
      game: game({ status: 'scheduled', scheduledTipoff: iso(NOW + 42 * 60), modelProb: 0.55 }),
      market: market({ price: 0.55, initialPriceBps: 5_500 }),
      now: NOW,
    }),
    live: faceFromGame({ game: game(), market: market(), now: NOW }),
    closing: faceFromGame({ game: game(), market: market({ endTs: NOW + 252 }), now: NOW }),
    run: faceFromGame({
      game: game(),
      market: market(),
      now: NOW,
      run: {
        team: 'home',
        start: H.snapshots[1]?.ts ?? NOW,
        from: NOW - 840,
        to: NOW - 660,
        points: 10,
        priceFrom: 0.74,
        priceTo: 0.77,
      },
    }),
    'who-moved': faceFromGame({ game: game(), market: market(), now: NOW, activity: activity() }),
    'stood-still': faceFromGame({
      game: game(),
      market: market({ price: 0.62, priceTs: CAP_TS - 30 }),
      now: NOW,
      activity: activity({ cappedAt: CAP_TS }),
      history: H,
    }),
    asked: withCall('asked'),
    unsure: withCall('unsure'),
    receipt: withCall('recorded'),
    halted: faceFromGame({ game: game(), market: market({ status: 'halted' }), now: NOW }),
    closed: { ...closedNight, engraving: null, quiet: false },
    proposed: faceFromGame({
      game: game(final),
      market: market({ status: 'proposed', price: 0.97 }),
      proposed: 'yes',
      stopPrice: 0.97,
      // Proposed 2:19 ago under the program's default window: 12:41 of it left.
      proposedAt: NOW + 12 * 60 + 41 - DEFAULT_DISPUTE_WINDOW_SECS,
      challengeEndsAt: NOW + 12 * 60 + 41,
      now: NOW,
    }),
    challenged: faceFromGame({
      game: game(final),
      market: market({ status: 'challenged', price: 0.97 }),
      stopPrice: 0.97,
      now: NOW,
    }),
    final: faceFromGame({
      game: game(final),
      market: market({ status: 'recycled', price: 0.97, outcome: 'yes' }),
      stopPrice: 0.97,
      now: NOW,
    }),
    practice: faceFromGame({ game: game({ league: 'PRACTICE' }), market: market(), now: NOW }),
    stale: { ...faceFromGame({ game: game(), market: market(), now: NOW }), stale: true },
    'last-night': lastNight,
  }
}
