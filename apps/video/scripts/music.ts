// A film's music bed, made once with Eleven Music and looped under the voice:
//   bash ops/session-tools/el-run.sh music -- pnpm --filter @horagon/video run music -- --film pitch --make
//   pnpm --filter @horagon/video run music -- --film pitch --loop
// --make asks for one instrumental bed (at most 60 s) and writes <audio>/music/<film>-bed.mp3,
// with the prompt and length beside it; a bed that already exists is kept, so no credit is spent
// twice. The key comes from ELEVENLABS_API_KEY only and is never printed. --loop lays copies of
// the bed end to end with a 4 s crossfade, to the film's length, as <audio>/<film id>/music.wav.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pitchCut } from '../src/films/pitch/cut'
import { PITCH } from '../src/films/pitch/script'
import { techCut } from '../src/films/technical/cut'
import { TECHNICAL } from '../src/films/technical/script'
import { audioDir, flagOf } from './media'

const args = process.argv.slice(2).filter((a) => a !== '--')
const which = flagOf(args, '--film') ?? 'pitch'
const MAX_MS = 60_000
const CROSSFADE_S = 4

const FILMS = {
  pitch: {
    id: PITCH.id,
    durationMs: () => pitchCut().durationMs,
    lengthMs: 48_000,
    // pitch-script-v3.md §1.2, "Scorer's Table v3".
    prompt:
      'Instrumental, 80 BPM, 4/4, calm and precise late-night basketball broadcast underscore. Felt piano repeating a simple four-note figure, round low synth bass, a quiet wooden clock tick on each beat, very soft brushed snare from bar 5. Even dynamics, no build, no ending, loopable on a bar line, leaves room for a voice. No vocals, no crowd, no horns, no risers.',
  },
  technical: {
    id: TECHNICAL.id,
    durationMs: () => techCut().durationMs,
    lengthMs: 48_000,
    // technical-script-v3.md §1.
    prompt:
      'Instrumental, 80 BPM, 4/4, calm focused technical explainer bed with a quiet arena-at-night feel. Muted felt piano chords every bar, warm analog pad, soft pulsing sub bass, a quiet wooden clock tick on each beat, light brushed hi-hat from bar 5. Even dynamics, no build, no ending, loopable on a bar line, sits under a voice. No vocals, no crowd, no horns, no risers, no drops.',
  },
} as const
const f = FILMS[which as keyof typeof FILMS]
if (!f) throw new Error(`no film ${which}`)
const bed = join(audioDir(), 'music', `${which}-bed.mp3`)

if (args.includes('--make')) {
  if (existsSync(bed)) {
    console.log(`kept ${bed}`)
  } else {
    const key = process.env.ELEVENLABS_API_KEY
    if (!key) throw new Error('ELEVENLABS_API_KEY is not set (run through el-run.sh music)')
    if (f.lengthMs > MAX_MS) throw new Error('a bed is at most 60 s')
    const res = await fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({
        prompt: f.prompt,
        music_length_ms: f.lengthMs,
        model_id: 'music_v2_5',
        force_instrumental: true,
      }),
    })
    if (!res.ok) {
      throw new Error(`Eleven Music answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
    }
    mkdirSync(join(audioDir(), 'music'), { recursive: true })
    writeFileSync(bed, Buffer.from(await res.arrayBuffer()))
    writeFileSync(
      `${bed}.json`,
      `${JSON.stringify({ madeAt: new Date().toISOString(), model: 'music_v2_5', lengthMs: f.lengthMs, prompt: f.prompt }, null, 2)}\n`,
    )
    console.log(`made ${bed} (${f.lengthMs / 1000} s)`)
  }
}

if (args.includes('--loop')) {
  if (!existsSync(bed)) throw new Error(`no bed ${bed}: run --make first`)
  const probe = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', bed],
    { encoding: 'utf8' },
  )
  const len = Number(probe.stdout.trim())
  const total = f.durationMs() / 1000
  const copies = Math.max(1, Math.ceil((total - len) / (len - CROSSFADE_S)) + 1)
  const inputs = Array.from({ length: copies }, () => ['-i', bed]).flat()
  let graph = ''
  let last = '[0:a]'
  for (let i = 1; i < copies; i++) {
    graph += `${last}[${i}:a]acrossfade=d=${CROSSFADE_S}:c1=tri:c2=tri[x${i}];`
    last = `[x${i}]`
  }
  graph += `${last}aresample=48000,atrim=0:${total.toFixed(3)}[out]`
  const dir = join(audioDir(), f.id)
  mkdirSync(dir, { recursive: true })
  const outFile = join(dir, 'music.wav')
  const r = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...inputs,
      '-filter_complex',
      graph,
      '-map',
      '[out]',
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      outFile,
    ],
    { stdio: 'inherit' },
  )
  if (r.status !== 0) throw new Error('ffmpeg failed')
  console.log(
    `${outFile}: ${copies} copies of ${len.toFixed(1)} s, ${CROSSFADE_S} s crossfades, ${total.toFixed(1)} s`,
  )
}
