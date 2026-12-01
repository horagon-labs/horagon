// One test line read by the voice, outside any composition (the pronunciation test of the R11
// scripts, §1.1 step 1), with the same voice, model and settings as every line:
//   bash ops/session-tools/el-run.sh voice <chars> -- pnpm --filter @horagon/video exec tsx scripts/voice-say.ts --text "<text>" --name <name>
// Writes <audio>/tests/<name>.mp3 and its text; an existing file is kept. The key is read from
// ELEVENLABS_API_KEY only and never printed.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { audioDir, flagOf } from './media'
import { MODEL_ID, OUTPUT_FORMAT, VOICE_ID, VOICE_SETTINGS } from './voice-config'

const args = process.argv.slice(2).filter((a) => a !== '--')
const text = flagOf(args, '--text')
const name = flagOf(args, '--name')
if (!text || !name) throw new Error('--text and --name are required')
const dir = join(audioDir(), 'tests')
const mp3 = join(dir, `${name}.mp3`)
if (existsSync(mp3)) {
  console.log(`kept ${mp3}`)
} else {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) throw new Error('ELEVENLABS_API_KEY is not set (run through el-run.sh voice)')
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=${OUTPUT_FORMAT}`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: MODEL_ID, voice_settings: VOICE_SETTINGS }),
    },
  )
  if (!res.ok)
    throw new Error(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(mp3, Buffer.from(await res.arrayBuffer()))
  writeFileSync(join(dir, `${name}.txt`), text)
  console.log(`made ${mp3} (${text.length} characters)`)
}
