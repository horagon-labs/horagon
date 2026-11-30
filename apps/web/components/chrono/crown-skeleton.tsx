// The crown's place while its code loads (spec 3.7, 11.3): the sheet opens on this at once, and
// the inline slot from 1024 px holds it until the idle load lands. It has the panel's first
// shapes at the panel's sizes (the Back/Sell chips, the dial frame in its bezel, the ledger line
// and the presets), with no needle, no number and no team, so nothing stands in for data. It is
// `aria-hidden`: the place is held silently, and the panel announces itself once it is there.
import { Dial } from './dial'

/** The crown's dial in its bezel: 15rem in the sheet, 14rem inline from 1024 px (R27). */
export const CROWN_DIAL = 'mx-auto max-w-60 lg:max-w-56'

const BOX = 'h-11 flex-1 rounded-card border border-rule-faint'

export function CrownSkeleton() {
  return (
    <div className="space-y-2.5 lg:space-y-2" aria-hidden="true" data-crown-skeleton>
      <div className="flex gap-2">
        <div className={BOX} />
        <div className={BOX} />
      </div>
      <div className={`relative aspect-square w-full ${CROWN_DIAL}`}>
        <div className="absolute inset-[2.5%] rounded-full border-[3px] border-surface-sunk" />
        <div className="absolute inset-[7%]">
          <Dial
            loading
            price={null}
            modelProb={null}
            timeLeft={1}
            state="pre"
            label="Setting the crown…"
          />
        </div>
      </div>
      <div className="mx-auto h-5 w-2/3 rounded-full bg-surface-sunk" />
      <div className="flex gap-2">
        <div className={BOX} />
        <div className={BOX} />
        <div className={BOX} />
        <div className={BOX} />
        <div className={BOX} />
      </div>
    </div>
  )
}
