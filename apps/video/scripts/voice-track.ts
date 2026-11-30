// Assembles each composition's voice-over into one track, <audio dir>/<composition>/voice.wav:
//   pnpm --filter @horagon/video run voice:track [-- --only <composition>]
// Every line file is delayed to its line's start (script.ts, cut to the measured voice), the
// lines are mixed without level changes (amix normalize=0), the mix is brought to about -16 LUFS
// (two-pass loudnorm) and padded with silence to the composition's length. A composition whose
// voice is missing or stale gets no track: its video renders silent, on the fixed timeline.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Script } from '../src/script'
import { audioDir, flagOf, voicedCompositions } from './media'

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

/** The ffmpeg inputs and filter that lay each line at its start, mixed, to `tail`. */
function mix(dir: string, s: Script, tail: string): string[] {
  const inputs = s.lines.flatMap((l) => ['-i', join(dir, `${l.id}.mp3`)])
  const delayed = s.lines.map((l, i) => `[${i}:a]adelay=delays=${l.startMs}:all=1[a${i}]`)
  const labels = s.lines.map((_, i) => `[a${i}]`).join('')
  const graph = `${delayed.join(';')};${labels}amix=inputs=${s.lines.length}:normalize=0:dropout_transition=0,${tail}`
  return [...inputs, '-filter_complex', graph]
}

const root = audioDir()
for (const c of voicedCompositions()) {
  if (only && c.id !== only) continue
  const s = c.script
  if (!s.voiced) {
    console.log(`${c.id}: no track, its recorded voice is missing or stale`)
    continue
  }
  const dir = join(root, c.id)
  const missing = s.lines.filter((l) => !existsSync(join(dir, `${l.id}.mp3`)))
  if (missing.length > 0) {
    console.log(`${c.id}: no track, no file for ${missing.map((l) => l.id).join(', ')}`)
    continue
  }
  const seconds = (s.durationMs / 1000).toFixed(3)
  // Pass 1 measures the mix; pass 2 applies one linear gain from that measure.
  const loud = `loudnorm=I=${LUFS}:TP=${TRUE_PEAK}:LRA=${RANGE}`
  const report = ffmpeg([...mix(dir, s, `${loud}:print_format=json`), '-f', 'null', '-'])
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
    ...mix(dir, s, `${loud}:${measured},aresample=48000,apad=whole_dur=${seconds}`),
    '-t',
    seconds,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    out,
  ])
  console.log(`${c.id}: ${out}, ${seconds} s, ${s.lines.length} lines, from ${m.input_i} LUFS`)
}
