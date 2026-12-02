// Encodes the local hold-to-call take (apps/web/test/e2e/film-take.spec.ts, pitch script §5
// version B) into a clip the film embeds:
//   pnpm --filter @horagon/video run film:take -- --frames <E2E_FILM dir> [--id P4-01B]
// reads <dir>/frames.json (each painted frame with its time), holds every frame until the next
// one, and writes <media>/clips/<id>.mp4 at 30 fps: the 375×812 page at the clip box's height,
// right of centre on the box's white with a hairline round it. The clip is never committed; the film
// burns "Local build, mocked upstreams" over it.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { clipsDir, flagOf } from './media'

const args = process.argv.slice(2).filter((a) => a !== '--')
const dir = flagOf(args, '--frames')
const id = flagOf(args, '--id') ?? 'P4-01B'
if (!dir) throw new Error('--frames <dir> is required (the E2E_FILM folder of the take)')

interface Take {
  viewport: [number, number]
  frames: Array<{ file: string; t: number }>
}
const take = JSON.parse(readFileSync(join(dir, 'frames.json'), 'utf8')) as Take
if (take.frames.length < 2) throw new Error('the take has fewer than 2 frames')

/** The concat list: each frame held until the next; the last one held 1 s. */
function concatList(frames: Take['frames'], framesDir: string): string {
  const lines: string[] = []
  frames.forEach((f, i) => {
    const next = frames[i + 1]
    const dur = next ? Math.max(1 / 30, next.t - f.t) : 1
    lines.push(
      `file '${resolve(framesDir, f.file).replace(/\\/g, '/')}'`,
      `duration ${dur.toFixed(4)}`,
    )
  })
  // The concat demuxer reads the last duration only when the file is named once more.
  const last = frames.at(-1) as Take['frames'][number]
  lines.push(`file '${resolve(framesDir, last.file).replace(/\\/g, '/')}'`)
  return `${lines.join('\n')}\n`
}

// The clip box is 1568×882 (film/components.tsx ClipShot): the page fills its height.
const BOX = { w: 1568, h: 882 }
const h = BOX.h - 8
const w = Math.round(((take.viewport[0] / take.viewport[1]) * h) / 2) * 2
const list = join(dir, 'frames.txt')
writeFileSync(list, concatList(take.frames, join(dir, 'frames')))
mkdirSync(clipsDir(), { recursive: true })
const out = join(clipsDir(), `${id}.mp4`)
// Right of centre: the burned "Local build" line sits at the box's top left and must not cover it.
const x = BOX.w - w - 220
const filter = [
  `scale=${w}:${h}:flags=lanczos`,
  `pad=${BOX.w}:${BOX.h}:${x}:4:white`,
  `drawbox=x=${x - 2}:y=2:w=${w + 4}:h=${h + 4}:color=0x17191d:t=2`,
  'fps=30',
  'format=yuv420p',
].join(',')
const r = spawnSync(
  'ffmpeg',
  [
    '-v',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    list,
    '-vf',
    filter,
    '-c:v',
    'libx264',
    '-crf',
    '16',
    '-preset',
    'slow',
    '-r',
    '30',
    out,
  ],
  { stdio: 'inherit' },
)
if (r.status !== 0) throw new Error(`ffmpeg failed (${r.status})`)
process.stdout.write(
  `${out} (${take.frames.length} frames, ${(take.frames.at(-1)?.t ?? 0).toFixed(2)} s)\n`,
)
