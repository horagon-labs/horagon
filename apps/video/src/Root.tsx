// Every composition: the promo in three frames and a recap per snapshotted night (the date is a
// prop, so a later night renders with `--props`).
import { Composition } from 'remotion'
import './fonts'
import { NightRecap } from './compositions/NightRecap'
import { Promo } from './compositions/Promo'
import { recapDates } from './script'
import { FPS, PROMO_MS, RECAP_MS, toFrame } from './timeline'

export const PROMO_FRAMES = [
  ['Promo-1080x1920', 1080, 1920],
  ['Promo-1920x1080', 1920, 1080],
  ['Promo-1080x1080', 1080, 1080],
] as const

export function Root() {
  const dates = recapDates()
  return (
    <>
      {PROMO_FRAMES.map(([id, width, height]) => (
        <Composition
          key={id}
          id={id}
          component={Promo}
          durationInFrames={toFrame(PROMO_MS)}
          fps={FPS}
          width={width}
          height={height}
          defaultProps={{}}
        />
      ))}
      <Composition
        id="NightRecap"
        component={NightRecap}
        durationInFrames={toFrame(RECAP_MS)}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={{ date: dates[0] ?? '2026-11-27' }}
      />
    </>
  )
}
