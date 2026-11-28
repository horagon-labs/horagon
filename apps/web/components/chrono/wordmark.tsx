// The wordmark (spec 2.7, R5): "HORAGON" in ink 15/600 (its brass-named class paints ink, review
// §3.3), spaced wide, after the dial mark of the icon: white face, brass case, live needle, ink hub.
import { MARK_COLORS } from '../../lib/icons'
import { DialMark } from './dial-mark'

/**
 * The header's wordmark, a link home on every page (R33): a plain <a>, never next/link, so leaving
 * /verify loads a new document with its own CSP, and never keeps /verify's wider connect-src.
 */
export function HomeMark() {
  return (
    <a href="/" aria-label="Horagon, tonight's games" className="flex min-h-11 items-center">
      <Wordmark />
    </a>
  )
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2 text-brass-500">
      <DialMark size={20} {...MARK_COLORS} className="size-5" />
      <span className="text-15 font-semibold tracking-[0.35em]">HORAGON</span>
    </span>
  )
}
