// Renders a film (the pitch or the technical film) into <media>/films, outside the
// repo, as <film>-draft-<n>.mp4 (1920×1080, 30 fps, H.264, AAC), with its two sidecars:
//   pnpm --filter @horagon/video run render:film -- --film pitch [--stills <dir>] [--no-video]
// It first stages the film's public dir (<media>/films/public-<film>): each captured clip the
// film embeds, trimmed to its stretch with the last frame held (so a shot never runs past its
// clip into black), and the film's voice track and looped bed when they exist. Then it bundles
// once and renders. --stills writes one PNG at the middle of every shot, for the review.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { stagedClip } from '../src/film/clip'
import { sourcesSrt, subtitlesSrt } from '../src/film/srt'
import type { FilmCut } from '../src/film/timeline'
import type { Film } from '../src/film/types'
import { pitchCut } from '../src/films/pitch/cut'
import { PITCH } from '../src/films/pitch/script'
import { techCut } from '../src/films/technical/cut'
import { TECHNICAL } from '../src/films/technical/script'
import { toFrame } from '../src/timeline'
import { audioDir, clipsDir, filmsDir, flagOf, pkg } from './media'

const args = process.argv.slice(2).filter((a) => a !== '--')
const which = flagOf(args, '--film') ?? 'pitch'
const stillsDir = flagOf(args, '--stills')
const noVideo = args.includes('--no-video')

const FILMS: Record<string, { film: Film; cut: () => FilmCut; composition: string }> = {
  pitch: { film: PITCH as Film, cut: () => pitchCut(), composition: 'Pitch-1920x1080' },
  technical: {
    film: TECHNICAL as Film,
    cut: () => techCut(),
    composition: 'Technical-1920x1080',
  },
}
const entry = FILMS[which]
if (!entry) throw new Error(`no film ${which}`)
const { film, composition } = entry
const cut = entry.cut()

function run(cmd: string, a: string[]): void {
  const r = spawnSync(cmd, a, { stdio: ['ignore', 'inherit', 'inherit'] })
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status})`)
}

/** A cached headless shell: HORAGON_BROWSER, else the newest Playwright one, else none. */
function browser(): string | null {
  if (process.env.HORAGON_BROWSER) return process.env.HORAGON_BROWSER
  const base = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright')
  if (!base || !existsSync(base)) return null
  const shells = readdirSync(base)
    .filter((d) => d.startsWith('chromium_headless_shell-'))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const d of shells) {
    const exe = join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe')
    if (existsSync(exe)) return exe
  }
  return null
}

// 1. Stage the public dir.
const out = filmsDir()
const pub = join(out, `public-${which}`)
mkdirSync(join(pub, 'clips'), { recursive: true })
mkdirSync(join(pub, 'audio', film.id), { recursive: true })
for (const scene of film.scenes) {
  for (const s of scene.shots) {
    const p = s.props as { draw?: string; clip?: { file: string; fromSec: number; lenSec: number } }
    if (p.draw !== 'clip' || !p.clip) continue
    const src = join(clipsDir(), p.clip.file)
    if (!existsSync(src)) throw new Error(`${s.id}: no clip ${src}`)
    const dst = join(pub, stagedClip(s.id))
    run('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-ss',
      String(p.clip.fromSec),
      '-t',
      String(p.clip.lenSec),
      '-i',
      src,
      '-vf',
      'fps=30,tpad=stop_mode=clone:stop_duration=30',
      '-an',
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-pix_fmt',
      'yuv420p',
      dst,
    ])
    console.log(`staged ${s.id}: ${p.clip.file} from ${p.clip.fromSec} s, ${p.clip.lenSec} s`)
  }
}
const audio: { voice?: string; music?: string } = {}
for (const [k, name] of [
  ['voice', 'voice.wav'],
  ['music', 'music.wav'],
] as const) {
  const src = join(audioDir(), film.id, name)
  if (cut.voiced.length > 0 && existsSync(src)) {
    copyFileSync(src, join(pub, 'audio', film.id, name))
    audio[k] = `audio/${film.id}/${name}`
  }
}
console.log(
  `voiced: ${cut.voiced.join(', ') || 'none'}; silent: ${cut.silent.join(', ') || 'none'}`,
)

/**
 * The mix mastered to -14 LUFS integrated, -1 dBTP (two-pass loudnorm, linear), the picture copied.
 */
function master(input: string, output: string): void {
  const target = 'I=-14:TP=-1:LRA=11'
  const probe = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-i', input, '-af', `loudnorm=${target}:print_format=json`, '-f', 'null', '-'],
    { encoding: 'utf8' },
  )
  const json = probe.stderr.slice(probe.stderr.lastIndexOf('{'))
  const m = JSON.parse(json.slice(0, json.indexOf('}') + 1)) as Record<string, string>
  const measured = [
    `measured_I=${m.input_i}`,
    `measured_TP=${m.input_tp}`,
    `measured_LRA=${m.input_lra}`,
    `measured_thresh=${m.input_thresh}`,
    `offset=${m.target_offset}`,
    'linear=true',
  ].join(':')
  run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    input,
    '-af',
    `loudnorm=${target}:${measured},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`,
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    output,
  ])
  console.log(`mastered: input ${m.input_i} LUFS, ${m.input_tp} dBTP -> -14 LUFS`)
}

// 2. Bundle once.
const cli = join(pkg, 'node_modules', '@remotion', 'cli', 'remotion-cli.js')
const exe = browser()
const common = exe ? [`--browser-executable=${exe}`] : []
const bundle = join(tmpdir(), `horagon-film-${which}-bundle`)
const remotion = (...rest: string[]) => {
  console.log(`remotion ${rest[0]} ${rest.slice(2, 4).join(' ')}`)
  const r = spawnSync(process.execPath, [cli, ...rest], { cwd: pkg, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`remotion ${rest[0]} failed (${r.status})`)
}
remotion('bundle', 'src/index.ts', `--out-dir=${bundle}`, `--public-dir=${pub}`)
// The bed sits 6 dB over draft 3's (0.12): ducked under the voice (duckAt), it carries the gaps.
const MUSIC_VOLUME = 0.24
const props = `--props=${JSON.stringify({ audio: { ...audio, musicVolume: MUSIC_VOLUME } })}`

// 3. The draft and its sidecars.
if (!noVideo) {
  let n = 1
  while (existsSync(join(out, `${which}-draft-${n}.mp4`))) n += 1
  const file = join(out, `${which}-draft-${n}.mp4`)
  const raw = join(tmpdir(), `horagon-film-${which}-premaster.mp4`)
  remotion(
    'render',
    bundle,
    composition,
    raw,
    props,
    '--codec=h264',
    '--crf=16',
    '--audio-codec=aac',
    ...common,
  )
  master(raw, file)
  writeFileSync(join(out, `${which}-draft-${n}.srt`), subtitlesSrt(cut))
  writeFileSync(join(out, `${which}-sources-draft-${n}.srt`), sourcesSrt(cut))
  console.log(`rendered ${file} (${(cut.durationMs / 1000).toFixed(1)} s)`)
}

// 4. One still per shot, at its middle.
if (stillsDir) {
  const dir = resolve(stillsDir)
  mkdirSync(dir, { recursive: true })
  for (const s of cut.scenes) {
    for (const x of s.shots) {
      const mid = toFrame((x.span[0] + x.span[1]) / 2)
      remotion(
        'still',
        bundle,
        composition,
        join(dir, `${x.id}.png`),
        `--frame=${mid}`,
        props,
        ...common,
      )
    }
  }
}
