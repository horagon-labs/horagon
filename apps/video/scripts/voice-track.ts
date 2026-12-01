// Assembles each composition's voice-over into one track, <audio dir>/<composition>/voice.wav:
//   pnpm --filter @horagon/video run voice:track [-- --only <composition>]
// Every line file is delayed to its line's start (script.ts, cut to the measured voice), the
// lines are mixed without level changes (amix normalize=0), the mix is brought to about -16 LUFS
// (two-pass loudnorm) and padded with silence to the composition's length. A composition whose
// voice is missing or stale gets no track: its video renders silent, on the fixed timeline.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { audioDir, flagOf, type TrackPiece, voicedCompositions } from './media'

const LUFS = -16
const TRUE_PEAK = -1.5
const RANGE = 11

const args = process.argv.slice(2).filter((a) => a !== '--')
const only = flagOf(args, '--only')

function ffmpeg(args: string[]): string {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`ffmpeg failed (${r.status}): ${r.stderr.slice(-600)}`)
  return r.stderr
}

/**
 * The ffmpeg inputs and filter that lay each piece at its start, mixed, to `tail`. A piece is a
 * whole line file, or a stretch of one (a film scene cut at its beats).
 */
function mix(dir: string, pieces: readonly TrackPiece[], tail: string): string[] {
  const inputs = pieces.flatMap((p) => ['-i', join(dir, `${p.line}.mp3`)])
  const delayed = pieces.map((p, i) => {
    const trim =
      p.toMs === null && p.fromMs === 0
        ? ''
        : `atrim=start=${p.fromMs / 1000}${p.toMs === null ? '' : `:end=${p.toMs / 1000}`},asetpts=PTS-STARTPTS,`
    return `[${i}:a]${trim}adelay=delays=${p.atMs}:all=1[a${i}]`
  })
  const labels = pieces.map((_, i) => `[a${i}]`).join('')
  const graph = `${delayed.join(';')};${labels}amix=inputs=${pieces.length}:normalize=0:dropout_transition=0,${tail}`
  return [...inputs, '-filter_complex', graph]
}

const root = audioDir()
for (const c of voicedCompositions()) {
  if (only && c.id !== only) continue
  const s = c.track
  if (!s.voiced) {
    console.log(`${c.id}: no track, its recorded voice is missing or stale`)
    continue
  }
  const dir = join(root, c.id)
  const missing = s.pieces.filter((p) => !existsSync(join(dir, `${p.line}.mp3`)))
  if (missing.length > 0) {
    console.log(`${c.id}: no track, no file for ${missing.map((p) => p.line).join(', ')}`)
    continue
  }
  const seconds = (s.durationMs / 1000).toFixed(3)
  // Pass 1 measures the mix; pass 2 applies one linear gain from that measure.
  const loud = `loudnorm=I=${LUFS}:TP=${TRUE_PEAK}:LRA=${RANGE}`
  const report = ffmpeg([...mix(dir, s.pieces, `${loud}:print_format=json`), '-f', 'null', '-'])
  const json = report.slice(report.lastIndexOf('{'), report.lastIndexOf('}') + 1)
  const m = JSON.parse(json) as Record<string, string>
  const measured = [
    `measured_I=${m.input_i}`,
    `measured_TP=${m.input_tp}`,
    `measured_LRA=${m.input_lra}`,
    `measured_thresh=${m.input_thresh}`,
    `offset=${m.target_offset}`,
    'linear=true',
  ].join(':')
  const out = join(dir, 'voice.wav')
  ffmpeg([
    '-y',
    ...mix(dir, s.pieces, `${loud}:${measured},aresample=48000,apad=whole_dur=${seconds}`),
    '-t',
    seconds,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    out,
  ])
  console.log(`${c.id}: ${out}, ${seconds} s, ${s.pieces.length} pieces, from ${m.input_i} LUFS`)
}
