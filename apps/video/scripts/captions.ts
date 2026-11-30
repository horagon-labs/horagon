// Writes the timed captions of every composition to apps/video/captions/ (captions.ts):
//   pnpm --filter @horagon/video run captions
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { allTracks } from '../src/tracks'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'captions')
await mkdir(dir, { recursive: true })
for (const [name, track] of Object.entries(allTracks())) {
  await writeFile(join(dir, `${name}.json`), `${JSON.stringify(track, null, 2)}\n`)
  console.log(`${name}: ${track.captions.length} lines, ${track.durationMs} ms`)
}
