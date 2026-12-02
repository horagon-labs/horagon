// Prints a film's cut: each scene's span, its shots, captions and subtitles, and the voice pieces.
//   pnpm --filter @horagon/video exec tsx scripts/film-cut.ts [--film pitch|technical]
import { pitchCut } from '../src/films/pitch/cut'
import { techCut } from '../src/films/technical/cut'
import { flagOf } from './media'

const s = (ms: number) => (ms / 1000).toFixed(1)
const span = (x: readonly [number, number]) => `${s(x[0])}-${s(x[1])}`
const args = process.argv.slice(2).filter((a) => a !== '--')
const cut = flagOf(args, '--film') === 'technical' ? techCut() : pitchCut()
console.log(
  `total ${s(cut.durationMs)} s · voiced ${cut.voiced.join(',')} · silent ${cut.silent.join(',')}`,
)
for (const sc of cut.scenes) {
  console.log(`${sc.id} ${span(sc.span)}`)
  for (const x of sc.shots) console.log(`   shot ${x.id} ${span(x.span)}`)
  for (const c of sc.captions) console.log(`   cap  ${span(c.span)} ${c.caption.text.slice(0, 60)}`)
  for (const t of sc.subtitles) console.log(`   sub  ${span(t.span)} ${t.text.slice(0, 50)}`)
}
for (const p of cut.segments) console.log(`piece ${p.scene} ${p.fromMs}-${p.toMs} at ${p.atMs}`)
