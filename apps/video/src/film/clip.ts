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
}

/** The staged file's path inside the film's public dir. */
export const stagedClip = (shotId: string) => `clips/${shotId}.mp4`
