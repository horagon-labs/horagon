// Generates the voice-over, one file per line, with ElevenLabs:
//   ELEVENLABS_API_KEY=… pnpm --filter @horagon/video run voice [-- --only <composition>] [--force]
// The key is read from the environment only and never printed. Each line goes to
// <audio dir>/<composition>/<lineId>.mp3 (media.ts), with the words it says beside it in
// <lineId>.txt. A file that already exists is skipped, so no credit is spent twice; --force makes
// them again. A skipped file whose words no longer match the script is listed as stale. After
// this, run voice:measure, then voice:track.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spoken } from '../src/spoken'
import { voiceData } from '../src/voice'
import { audioDir, flagOf, voicedCompositions } from './media'
import { MODEL_ID, OUTPUT_FORMAT, VOICE_ID, VOICE_SETTINGS } from './voice-config'

const args = process.argv.slice(2).filter((a) => a !== '--')
const force = args.includes('--force')
const only = flagOf(args, '--only')
/** Only these line ids (a film's scenes), comma separated. */
const lineIds = flagOf(args, '--lines')?.split(',')

const key = process.env.ELEVENLABS_API_KEY
if (!key) {
  console.error('ELEVENLABS_API_KEY is not set. Set it in this shell only, then run voice again.')
  process.exit(1)
}

async function speak(text: string): Promise<Buffer> {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=${OUTPUT_FORMAT}`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'xi-api-key': key as string,
      'content-type': 'application/json',
      accept: 'audio/mpeg',
    },
    body: JSON.stringify({ text, model_id: MODEL_ID, voice_settings: VOICE_SETTINGS }),
  })
  if (!res.ok) {
    // The body is the service's error message; the request (and its key) is never printed.
    throw new Error(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
  return Buffer.from(await res.arrayBuffer())
}

/** The words an existing file says: its .txt beside it, else the measured record, else unknown. */
function recorded(dir: string, composition: string, id: string): string | null {
  const txt = join(dir, `${id}.txt`)
  if (existsSync(txt)) return readFileSync(txt, 'utf8')
  return voiceData.lines[composition]?.[id]?.text ?? null
}

const root = audioDir()
const stale: string[] = []
let made = 0
for (const c of voicedCompositions()) {
  if (only && c.id !== only) continue
  const dir = join(root, c.id)
  mkdirSync(dir, { recursive: true })
  for (const w of c.words) {
    if (lineIds && !lineIds.includes(w.id)) continue
    const text = spoken(w.text)
    const mp3 = join(dir, `${w.id}.mp3`)
    if (existsSync(mp3) && !force) {
      const was = recorded(dir, c.id, w.id)
      if (was !== null && was !== text) stale.push(`${c.id}/${w.id}`)
      console.log(`${c.id}/${w.id}: kept`)
      continue
    }
    writeFileSync(mp3, await speak(text))
    writeFileSync(join(dir, `${w.id}.txt`), text)
    made += 1
    console.log(`${c.id}/${w.id}: made (${text.length} characters)`)
  }
}
console.log(`${made} lines made into ${root}`)
if (stale.length > 0) {
  console.log(`stale, kept: ${stale.join(', ')}. Run again with --force --only <composition>.`)
}
