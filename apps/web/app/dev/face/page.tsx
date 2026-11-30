// Dev-only gallery of the kept face (first-screen v2 §2): every row of §2.3 at the game dial's
// 288 px, last night's frames at the hero's three sizes, the time rings and the case at every
// size that draws a ring, and one face at every size of §2.4,
// drawn by the server KeptFace from the fixtures and the served ET 11-27 night. A production
// build answers 404 here.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type NightGame, NightSchema } from '@horagon/sdk'
import { notFound } from 'next/navigation'
import { KeptFace } from '../../../components/chrono/kept-face'
import { Matchup } from '../../../components/feed-text'
import { FACE_SIZES, type FaceSurface } from '../../../lib/chrono/face'
import { faceFromNight, nightFrames } from '../../../lib/chrono/face-data'
import { faceSamples } from '../../../lib/chrono/face-samples'

const ATL_BOS = 'nba-401909330'
/** The rows whose ring or case changes form with the size (§2.4). */
const RING_ROWS = [
  'live',
  'closing',
  'halted',
  'proposed',
  'closed',
  'challenged',
  'practice',
] as const

function night(): NightGame {
  const file = join(
    process.cwd(),
    '..',
    '..',
    'tests',
    'fixtures',
    'nights',
    '2026-11-27.night.json',
  )
  const n = NightSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  const g = n.games.find((x) => x.id === ATL_BOS)
  if (!g) throw new Error(`no ${ATL_BOS}`)
  return g
}

export default function FaceGalleryPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  const g = night()
  const samples = faceSamples(g)
  const now = (g.firstFinalReadTs ?? 0) + 12 * 3_600
  return (
    <div className="space-y-12 py-6" data-dev-face>
      <section className="space-y-4" data-face-section="rows">
        <h2 className="text-12 uppercase tracking-[0.2em] text-ink-muted">
          Every row · game dial 288
        </h2>
        <div className="grid grid-cols-[repeat(auto-fill,288px)] gap-x-8 gap-y-10">
          {Object.entries(samples).map(([key, input]) => (
            <div key={key} data-face-sample={key} className="w-[288px] space-y-2">
              <p className="font-mono text-12 text-ink-muted">{key}</p>
              <KeptFace
                input={input}
                surface="game"
                size={288}
                caption={`${input.words.side}'s chance`}
              />
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-4" data-face-section="hero">
        <h2 className="text-12 uppercase tracking-[0.2em] text-ink-muted">
          Last night · <Matchup away={g.away} home={g.home} /> · hero 200 / 240 / 320
        </h2>
        {FACE_SIZES.hero.map((size) => (
          <div key={size} className="flex flex-wrap items-start gap-6" data-face-hero={size}>
            {nightFrames(g).map((frame) => {
              const input = faceFromNight(g, frame, now)
              return input ? (
                <div key={frame} style={{ width: size }} data-face-frame={frame}>
                  <p className="mb-1 font-mono text-12 text-ink-muted">{frame}</p>
                  <KeptFace
                    input={input}
                    surface="hero"
                    size={size}
                    caption={`${g.winner}'s chance`}
                    words={false}
                  />
                </div>
              ) : null
            })}
          </div>
        ))}
      </section>
      <section className="space-y-4" data-face-section="rings">
        <h2 className="text-12 uppercase tracking-[0.2em] text-ink-muted">
          Time rings and the case at every size with a ring
        </h2>
        {RING_ROWS.map((key) => (
          <div key={key} className="flex flex-wrap items-end gap-6" data-face-ring={key}>
            {(Object.entries(FACE_SIZES) as [FaceSurface, readonly number[]][])
              .filter(([surface]) => surface !== 'button' && surface !== 'receipt')
              .flatMap(([surface, sizes]) =>
                sizes.map((size) => (
                  <div key={`${surface}-${size}`} style={{ width: size }}>
                    <KeptFace input={samples[key]} surface={surface} size={size} words={false} />
                    <p className="mt-1 font-mono text-12 text-ink-muted">
                      {key} {surface} {size}
                    </p>
                  </div>
                )),
              )}
          </div>
        ))}
      </section>
      <section className="space-y-4" data-face-section="sizes">
        <h2 className="text-12 uppercase tracking-[0.2em] text-ink-muted">Every size of §2.4</h2>
        <div className="flex flex-wrap items-end gap-6">
          {(Object.entries(FACE_SIZES) as [FaceSurface, readonly number[]][]).flatMap(
            ([surface, sizes]) =>
              sizes.map((size) => (
                <div
                  key={`${surface}-${size}`}
                  style={{ width: size }}
                  data-face-size={`${surface}-${size}`}
                >
                  <KeptFace
                    input={
                      surface === 'receipt'
                        ? { ...samples.receipt, receipt: { before: 0.77, after: 0.79 } }
                        : surface === 'button'
                          ? { ...samples.asked, wind: 0.6 }
                          : surface === 'sheet' || surface === 'inline'
                            ? samples.asked
                            : samples['stood-still']
                    }
                    surface={surface}
                    size={size}
                    words={false}
                  />
                  <p className="mt-1 font-mono text-12 text-ink-muted">
                    {surface} {size}
                  </p>
                </div>
              )),
          )}
        </div>
      </section>
    </div>
  )
}
