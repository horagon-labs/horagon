// The printed result's QR code (first screen v2 §6 "Print", S11b), encoded on the server with uqr
// (pinned at an exact version) and drawn as one SVG path: no image request, no third-party QR
// service, no script. Only server modules import this file, so the encoder is in no browser chunk
// (the size gate checks the build's client files for it, scripts/lib/budget.mjs SERVER_ONLY).
import { encode } from 'uqr'

/** The light margin round the code, in modules: the 4 the QR standard asks for. */
export const QUIET_ZONE = 4

export interface QrDrawing {
  /** Modules per side, the quiet zone included: the SVG's viewBox is 0 0 size size. */
  size: number
  /** Every dark module, as one horizontal run per rectangle: "M4 4h7v1h-7z…". */
  d: string
}

/**
 * The code for `text` at error correction M (§6: about 15% of it can be lost and it still reads),
 * as runs of dark modules row by row, so the path stays short and paints with crisp edges.
 */
export function qrDrawing(text: string): QrDrawing {
  const qr = encode(text, { ecc: 'M', border: QUIET_ZONE })
  const parts: string[] = []
  qr.data.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (!row[x]) {
        x++
        continue
      }
      const start = x
      while (x < row.length && row[x]) x++
      const w = x - start
      parts.push(`M${start} ${y}h${w}v1h-${w}z`)
    }
  })
  return { size: qr.size, d: parts.join('') }
}
