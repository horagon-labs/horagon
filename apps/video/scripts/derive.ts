// Derives src/data/story.json from the saved snapshots (src/story/derive.ts):
//   pnpm --filter @horagon/video derive
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deriveStory } from '../src/story/derive'
import { loadSnapshot } from '../src/story/load'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'story.json')
const story = await deriveStory(loadSnapshot())
await writeFile(out, `${JSON.stringify(story, null, 2)}\n`)
const hero = story.nights.flatMap((n) => n.games).find((g) => g.id === story.hero.id)
console.log(
  `hero ${story.hero.date} ${hero?.away} @ ${hero?.home}: ${hero?.winner} low ${hero?.low?.pct} at ${hero?.low?.clock}; ${story.paths[story.hero.id]?.length} path points`,
)
for (const n of story.nights) {
  console.log(
    `${n.date}: ${n.finals} final, ${n.upsets} upsets, ${n.checked} checked, ${n.unfinished} unfinished, hero ${n.hero}; swaps agent ${n.calls.agent} fans ${n.calls.fans} others ${n.calls.others}`,
  )
}
