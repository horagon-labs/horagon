// A captured clip a film embeds: a stretch of a recording in <media>/clips, staged by `render`
// (trimmed, its last frame held) into the film's public dir as clips/<shot id>.mp4, and played
// with <OffthreadVideo>. Clips are never committed.
export interface ClipSpec {
  /** The recording, in <media>/clips. */
  file: string
  /** Where the stretch starts in the recording, and how long it runs, in s. */
  fromSec: number
  lenSec: number
  /** The URL the capture loaded, printed in the URL strip. */
  url: string
  /** A slow push over the shot, as a share of the frame (0.04 = 4%). */
  push?: number
  /** A burned caption the clip always carries (a local build is never shown as production). */
  burned?: string
  /**
   * A push-in onto what the caption talks about: the scale it reaches (eased over its first 3 s)
   * and the point it centres, as shares of the frame. The view never leaves the frame's edges.
   */
  zoom?: { to: number; x: number; y: number }
  /**
   * Only this region of the staged clip (px of the 1568×882 box), shown alone and tall: the
   * phone-size page of a take. Its burned line then sits beside it as a note.
   */
  crop?: { x: number; y: number; w: number; h: number }
  /** When the clip was captured, and from which site version, printed after its URL. */
  captured?: string
}

/** The view of a zoom at progress `p` (0..1): its scale and the top-left offset, in px of a w×h box. */
export function zoomView(
  zoom: NonNullable<ClipSpec['zoom']>,
  p: number,
  w: number,
  h: number,
): { z: number; tx: number; ty: number } {
  const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2
  const z = 1 + (zoom.to - 1) * e
  const half = 0.5 / z
  const cx = Math.min(1 - half, Math.max(half, 0.5 + (zoom.x - 0.5) * e))
  const cy = Math.min(1 - half, Math.max(half, 0.5 + (zoom.y - 0.5) * e))
  return { z, tx: w / 2 - cx * w * z, ty: h / 2 - cy * h * z }
}

/** The staged file's path inside the film's public dir. */
export const stagedClip = (shotId: string) => `clips/${shotId}.mp4`
