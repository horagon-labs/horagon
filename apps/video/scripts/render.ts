// Renders every composition with Remotion's CLI, from one bundle, into a folder outside the repo
// (renders are never committed):
//   pnpm --filter @horagon/video run render [-- --out <dir>] [--only promo|recap|stills]
//     [--frames Promo-1080x1920,…] [--date <ET date>] [--music-volume 0.18]
// The output folder defaults to <repo>/../media/video, or HORAGON_MEDIA_DIR. The audio folder
// (media.ts) is the bundle's public dir: a composition whose voice is recorded and current plays
// its voice.wav, with the music bed under it when audio/music/<bed>.mp3 exists (promo.mp3 for the
// promo, recap.mp3 for the recaps). Remotion downloads its own Chrome Headless Shell; where that
// download is blocked, HORAGON_BROWSER (or a cached Playwright headless shell under
// %LOCALAPPDATA%/ms-playwright) is used instead.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AudioProps } from '../src/components/Frame'
import { promoScript, recapDates, recapScript, type Script } from '../src/script'
import { toFrame } from '../src/timeline'
import { audioDir, flagOf, mediaDir, pkg } from './media'

const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name: string) => flagOf(args, name)
const out = resolve(flag('--out') ?? mediaDir())
const only = flag('--only')
const frames = flag('--frames')?.split(',') ?? [
  'Promo-1080x1920',
  'Promo-1920x1080',
  'Promo-1080x1080',
]
const onlyDate = flag('--date')
const musicVolume = Number(flag('--music-volume') ?? 0.18)
mkdirSync(out, { recursive: true })
const audio = audioDir()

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

/** What a composition plays, as paths in the public dir: nothing without a current voice. */
function audioOf(s: Script, bed: 'promo' | 'recap'): AudioProps | undefined {
  const voice = `${s.composition}/voice.wav`
  if (!s.voiced || !existsSync(join(audio, voice))) {
    console.log(`${s.composition}: silent, no current voice track (voice:measure, voice:track)`)
    return undefined
  }
  const music = `music/${bed}.mp3`
  return existsSync(join(audio, music)) ? { voice, music, musicVolume } : { voice }
}

// The CLI's own bin (the package exports no path to it).
const cli = join(pkg, 'node_modules', '@remotion', 'cli', 'remotion-cli.js')
const exe = browser()
const common = exe ? [`--browser-executable=${exe}`] : []

function remotion(...rest: string[]): void {
  console.log(`remotion ${rest.join(' ')}`)
  const r = spawnSync(process.execPath, [cli, ...rest], { cwd: pkg, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`remotion ${rest[0]} failed (${r.status})`)
}

const bundle = join(tmpdir(), 'horagon-video-bundle')
const pub = existsSync(audio) ? [`--public-dir=${audio}`] : []
remotion('bundle', 'src/index.ts', `--out-dir=${bundle}`, ...pub)

const props = (p: object) => `--props=${JSON.stringify(p)}`
const ms = (t: number) => String(toFrame(t))
const promo = promoScript()
const dates = recapDates().filter((d) => !onlyDate || d === onlyDate)

if (!only || only === 'promo') {
  const a = audioOf(promo, 'promo')
  for (const id of frames) {
    remotion(
      'render',
      bundle,
      id,
      join(out, `horagon-${id.toLowerCase()}.mp4`),
      props({ audio: a }),
      '--codec=h264',
      '--crf=18',
      ...common,
    )
  }
}
if (!only || only === 'recap') {
  for (const date of dates) {
    remotion(
      'render',
      bundle,
      'NightRecap',
      join(out, `horagon-recap-${date}.mp4`),
      props({ date, audio: audioOf(recapScript(date), 'recap') }),
      '--codec=h264',
      '--crf=18',
      ...common,
    )
  }
}
if (!only || only === 'stills') {
  // Each still sits on a beat of its composition's own timeline.
  const P = promo.scenes
  const stills: Array<[string, string, string, string[]]> = [
    ['Promo-1080x1920', ms(P.hook[0] + 1500), 'promo-tall-hook', []],
    ['Promo-1080x1920', ms(promo.hero.low + 800), 'promo-tall-low', []],
    ['Promo-1080x1920', ms(P.comeback[1] - 300), 'promo-tall-final', []],
    ['Promo-1080x1920', ms(P.disclosure[0] + 1500), 'promo-tall-disclosure', []],
    ['Promo-1080x1920', ms(P.check[1] - 400), 'promo-tall-check', []],
    ['Promo-1080x1920', ms(P.end[1] - 300), 'promo-tall-end', []],
    ['Promo-1920x1080', ms(promo.hero.low + 800), 'promo-wide-low', []],
    ['Promo-1920x1080', ms(P.check[1] - 400), 'promo-wide-check', []],
    ['Promo-1080x1080', ms(promo.hero.low + 800), 'promo-square-low', []],
    ['Promo-1080x1080', ms(P.check[1] - 400), 'promo-square-check', []],
  ]
  for (const date of dates) {
    const r = recapScript(date)
    const R = r.scenes
    const p = [props({ date })]
    stills.push(['NightRecap', ms(R.title[0] + 1800), `recap-${date}-title`, p])
    stills.push(['NightRecap', ms(R.faces[1] - 600), `recap-${date}-faces`, p])
    stills.push(['NightRecap', ms(r.hero.low + 800), `recap-${date}-hero`, p])
    stills.push(['NightRecap', ms(R.record[0] + 1800), `recap-${date}-record`, p])
  }
  for (const [id, frame, name, extra] of stills) {
    remotion('still', bundle, id, join(out, `${name}.png`), `--frame=${frame}`, ...extra, ...common)
  }
}
console.log(`renders in ${out}`)
