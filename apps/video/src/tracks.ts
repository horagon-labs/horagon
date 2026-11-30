// Every composition's caption track, by the file name it is written under (captions/<name>.json).
import { type CaptionTrack, captionsOf } from './captions'
import { promoScript, recapDates, recapScript } from './script'
import { story as defaultStory, type Story } from './story'

export function allTracks(s: Story = defaultStory): Record<string, CaptionTrack> {
  return {
    promo: captionsOf(promoScript(s)),
    ...Object.fromEntries(
      recapDates(s).map((d) => [`night-recap-${d}`, captionsOf(recapScript(d, s))]),
    ),
  }
}
