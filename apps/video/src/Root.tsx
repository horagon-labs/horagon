// Every composition: the promo in three frames and a recap per snapshotted night (the date is a
// prop, so a later night renders with `--props`). Each one is as long as its script, which follows
// its recorded voice: a night's recap gets its length from its own date.
import { Composition } from 'remotion'
import './fonts'
import { NightRecap, type NightRecapProps } from './compositions/NightRecap'
import { Promo } from './compositions/Promo'
import { pitchCut } from './films/pitch/cut'
import { Pitch } from './films/pitch/Pitch'
import { techCut } from './films/technical/cut'
import { Technical } from './films/technical/Technical'
import { promoScript, recapDates, recapScript } from './script'
import { FPS, toFrame } from './timeline'

export const PROMO_FRAMES = [
  ['Promo-1080x1920', 1080, 1920],
  ['Promo-1920x1080', 1920, 1080],
  ['Promo-1080x1080', 1080, 1080],
] as const

const recapFrames = (date: string) => toFrame(recapScript(date).durationMs)

export function Root() {
  const dates = recapDates()
  const date = dates[0] ?? '2026-11-27'
  return (
    <>
      {PROMO_FRAMES.map(([id, width, height]) => (
        <Composition
          key={id}
          id={id}
          component={Promo}
          durationInFrames={toFrame(promoScript().durationMs)}
          fps={FPS}
          width={width}
          height={height}
          defaultProps={{}}
        />
      ))}
      <Composition
        id="Pitch-1920x1080"
        component={Pitch}
        durationInFrames={toFrame(pitchCut().durationMs)}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{}}
      />
      <Composition
        id="Technical-1920x1080"
        component={Technical}
        durationInFrames={toFrame(techCut().durationMs)}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{}}
      />
      <Composition
        id="NightRecap"
        component={NightRecap}
        durationInFrames={recapFrames(date)}
        calculateMetadata={({ props }: { props: NightRecapProps }) => ({
          durationInFrames: recapFrames(props.date),
        })}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={{ date } as NightRecapProps}
      />
    </>
  )
}
