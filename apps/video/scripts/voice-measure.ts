// Measures the recorded voice and writes data/voice.json, which the timeline is cut to:
//   pnpm --filter @horagon/video run voice:measure
// For each line file (<audio dir>/<composition>/<lineId>.mp3, media.ts), ffprobe reads its length
// and ffmpeg's silencedetect (-40 dB) finds its silences: the speech ends where the trailing
// silence starts, and the silences inside it are the pauses. A composition is measured only when
// every one of its lines has a file. The words recorded for a line are the ones its file says
// (its .txt, else the last measure, else the script's); when they differ from what the script
// reads now, the line is stale: it is written as recorded, listed, and the run exits 1.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spoken } from '../src/spoken'
import type { LineVoice } from '../src/timeline'
import { measureOf, type VoiceData, voiceData, voiceProblems } from '../src/voice'
import { audioDir, pkg, voicedCompositions } from './media'
import { MODEL_ID, VOICE_ID, VOICE_SETTINGS } from './voice-config'

/** A silence shorter than this is a breath inside a word group, not a pause. */
const MIN_PAUSE_S = 0.12

function run(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status}): ${r.stderr.slice(-400)}`)
  return `${r.stdout}${r.stderr}`
}

/** The file's length in s (ffprobe). */
function lengthOf(file: string): number {
  const out = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ])
  return Number(out.trim())
}

/** The silences in a file, in s (ffmpeg silencedetect at -40 dB). */
function silencesOf(file: string, length: number): Array<[number, number]> {
  const out = run('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-af',
    `silencedetect=noise=-40dB:d=${MIN_PAUSE_S}`,
    '-f',
    'null',
    '-',
  ])
  const spans: Array<[number, number]> = []
  let open: number | null = null
  for (const m of out.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Number(m[2])
    if (m[1] === 'start') open = Math.max(0, t)
    else if (open !== null) {
      spans.push([open, t])
      open = null
    }
  }
  // A silence still open at the end of the file runs to its end.
  if (open !== null) spans.push([open, length])
  return spans
}

function recordedText(dir: string, composition: string, id: string, now: string): string {
  const txt = join(dir, `${id}.txt`)
  if (existsSync(txt)) return readFileSync(txt, 'utf8')
  return voiceData.lines[composition]?.[id]?.text ?? now
}

/** The data file as the repo's formatter writes it: each line's pauses on one line. */
function jsonOf(v: VoiceData): string {
  const pauses: string[] = []
  const text = JSON.stringify(
    v,
    (k, x) => {
      if (k !== 'pausesMs') return x
      pauses.push(`[${(x as number[][]).map(([a, b]) => `[${a}, ${b}]`).join(', ')}]`)
      return `@pauses${pauses.length - 1}@`
    },
    2,
  )
  // A pause list that fits in 100 columns stays on one line; a longer one gets a pair per line.
  const lines = text.split('\n').map((line) =>
    line.replace(/^(\s*)"pausesMs": "@pauses(\d+)@"(,?)$/, (_, pad: string, i: string, comma) => {
      const list = pauses[Number(i)] ?? '[]'
      const one = `${pad}"pausesMs": ${list}${comma}`
      if (one.length <= 100) return one
      const pairs = list.slice(1, -1).split(/(?<=\]), /)
      return [
        `${pad}"pausesMs": [`,
        ...pairs.map((p, k) => `${pad}  ${p}${k < pairs.length - 1 ? ',' : ''}`),
        `${pad}]${comma}`,
      ].join('\n')
    }),
  )
  return `${lines.join('\n')}\n`
}

const root = audioDir()
const out: VoiceData = {
  voice: VOICE_ID,
  model: MODEL_ID,
  speed: VOICE_SETTINGS.speed,
  lines: { ...voiceData.lines },
}
const stale: string[] = []
for (const c of voicedCompositions()) {
  const dir = join(root, c.id)
  const missing = c.words.filter((w) => !existsSync(join(dir, `${w.id}.mp3`)))
  // A film is measured scene by scene, as its files exist (a blocked scene has none yet).
  const words = c.partial ? c.words.filter((w) => !missing.includes(w)) : c.words
  if (missing.length > 0 && !c.partial) {
    console.log(`${c.id}: not measured, no file for ${missing.map((w) => w.id).join(', ')}`)
    continue
  }
  if (c.partial && missing.length > 0) {
    console.log(`${c.id}: no file yet for ${missing.map((w) => w.id).join(', ')}`)
  }
  const lines: Record<string, LineVoice> = {}
  for (const w of words) {
    const file = join(dir, `${w.id}.mp3`)
    const length = lengthOf(file)
    const m = measureOf(silencesOf(file, length), length)
    lines[w.id] = { text: recordedText(dir, c.id, w.id, spoken(w.text)), ...m }
    console.log(`${c.id}/${w.id}: ${m.speechMs} ms of speech in ${Math.round(length * 1000)} ms`)
  }
  out.lines[c.id] = lines
  stale.push(...voiceProblems(c.id, words, out))
}

const file = join(pkg, 'data', 'voice.json')
writeFileSync(file, jsonOf(out))
console.log(`wrote ${file}`)
if (stale.length > 0) {
  console.error(`stale lines, generate them again (voice -- --force --only <composition>):`)
  for (const s of stale) console.error(`  ${s}`)
  process.exit(1)
}
