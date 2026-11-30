// Renders every composition with Remotion's CLI, from one bundle, into a folder outside the repo
// (renders are never committed):
//   pnpm --filter @horagon/video run render [-- --out <dir>] [--only promo|recap|stills]
// The output folder defaults to <repo>/../media/video, or HORAGON_MEDIA_DIR. Remotion downloads
// its own Chrome Headless Shell; where that download is blocked, HORAGON_BROWSER (or a cached
// Playwright headless shell under %LOCALAPPDATA%/ms-playwright) is used instead.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { recapDates } from '../src/script'
import { PROMO, RECAP, RECAP_HERO, toFrame } from '../src/timeline'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = resolve(here, '..')
const repo = resolve(pkg, '..', '..')
const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name: string) => {
  const k = args.indexOf(name)
  return k >= 0 ? args[k + 1] : undefined
}
const out = resolve(
  flag('--out') ?? process.env.HORAGON_MEDIA_DIR ?? join(repo, '..', 'media', 'video'),
)
const only = flag('--only')
mkdirSync(out, { recursive: true })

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
remotion('bundle', 'src/index.ts', `--out-dir=${bundle}`)

const props = (date: string) => `--props=${JSON.stringify({ date })}`
const ms = (t: number) => String(toFrame(t))

if (!only || only === 'promo') {
  for (const id of ['Promo-1080x1920', 'Promo-1920x1080', 'Promo-1080x1080']) {
    remotion(
      'render',
      bundle,
      id,
      join(out, `horagon-${id.toLowerCase()}.mp4`),
      '--codec=h264',
      '--crf=18',
      ...common,
    )
  }
}
if (!only || only === 'recap') {
  for (const date of recapDates()) {
    remotion(
      'render',
      bundle,
      'NightRecap',
      join(out, `horagon-recap-${date}.mp4`),
      props(date),
      '--codec=h264',
      '--crf=18',
      ...common,
    )
  }
}
if (!only || only === 'stills') {
  const stills: Array<[string, string, string, string[]]> = [
    ['Promo-1080x1920', ms(PROMO.hook[0] + 1500), 'promo-tall-hook', []],
    ['Promo-1080x1920', ms(PROMO.fall[0] + 4600), 'promo-tall-low', []],
    ['Promo-1080x1920', ms(PROMO.comeback[1] - 300), 'promo-tall-final', []],
    ['Promo-1080x1920', ms(PROMO.disclosure[0] + 1500), 'promo-tall-disclosure', []],
    ['Promo-1080x1920', ms(PROMO.check[1] - 400), 'promo-tall-check', []],
    ['Promo-1080x1920', ms(PROMO.end[1] - 300), 'promo-tall-end', []],
    ['Promo-1920x1080', ms(PROMO.fall[0] + 4600), 'promo-wide-low', []],
    ['Promo-1920x1080', ms(PROMO.check[1] - 400), 'promo-wide-check', []],
    ['Promo-1080x1080', ms(PROMO.fall[0] + 4600), 'promo-square-low', []],
    ['Promo-1080x1080', ms(PROMO.check[1] - 400), 'promo-square-check', []],
  ]
  for (const date of recapDates()) {
    stills.push(['NightRecap', ms(RECAP.title[0] + 1800), `recap-${date}-title`, [props(date)]])
    stills.push(['NightRecap', ms(RECAP.faces[1] - 600), `recap-${date}-faces`, [props(date)]])
    stills.push(['NightRecap', ms(RECAP_HERO.low + 800), `recap-${date}-hero`, [props(date)]])
    stills.push(['NightRecap', ms(RECAP.record[0] + 1800), `recap-${date}-record`, [props(date)]])
  }
  for (const [id, frame, name, extra] of stills) {
    remotion('still', bundle, id, join(out, `${name}.png`), `--frame=${frame}`, ...extra, ...common)
  }
}
console.log(`renders in ${out}`)
