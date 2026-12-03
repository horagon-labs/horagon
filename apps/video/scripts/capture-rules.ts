// The pure parts of the screen-capture tool (capture.ts): its arguments, the refusal rule that
// keeps it away from wallets and the 18+ gate, the game-clock parse of the live mode, the shot
// list's descriptive targets, and the ffmpeg arguments. Nothing here touches a browser or a file.

export type Args =
  | {
      mode: 'shots'
      shots: string
      only: string[] | null
      out: string | null
    }
  | {
      mode: 'live'
      gameId: string
      from: { clock: Clock } | { time: number }
      until: { final: true } | { time: number }
      tailSec: number
      shot: string | null
      shots: string | null
      scrollTo: string | null
      api: string
      out: string | null
    }

export const SITE = 'https://www.horagon.xyz'

/** The value after `name`, or null; a flag given twice, or with no value, is an error. */
function flagValue(argv: readonly string[], name: string): string | null {
  const at = argv.flatMap((a, i) => (a === name ? [i] : []))
  if (at.length === 0) return null
  if (at.length > 1) throw new Error(`${name} is given twice`)
  const v = argv[(at[0] as number) + 1]
  if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`)
  return v
}

const KNOWN = new Set([
  '--shots',
  '--only',
  '--out',
  '--live',
  '--from-clock',
  '--from-time',
  '--until',
  '--tail',
  '--shot',
  '--scroll-to',
  '--api',
])

/** An ISO time in UTC (with Z or an offset), as epoch ms. */
export function parseTime(s: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s))
    throw new Error(`not a UTC time: "${s}" (write it like 2026-12-01T06:00:00Z)`)
  return Date.parse(s)
}

export function parseArgs(raw: readonly string[]): Args {
  const argv = raw.filter((a) => a !== '--')
  for (const a of argv)
    if (a.startsWith('--') && !KNOWN.has(a)) throw new Error(`unknown flag ${a}`)
  const out = flagValue(argv, '--out')
  const live = flagValue(argv, '--live')
  if (live === null) {
    const shots = flagValue(argv, '--shots')
    if (shots === null) throw new Error('give --shots <shots json>, or --live <gameId>')
    for (const f of ['--from-clock', '--from-time', '--until', '--tail', '--scroll-to', '--shot'])
      if (flagValue(argv, f) !== null) throw new Error(`${f} belongs to --live`)
    const only = flagValue(argv, '--only')
    return {
      mode: 'shots',
      shots,
      only:
        only === null
          ? null
          : only
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
      out,
    }
  }
  if (!/^[a-z]+-\d+$/.test(live)) throw new Error(`not a game id: "${live}" (like nba-401910067)`)
  const clock = flagValue(argv, '--from-clock')
  const time = flagValue(argv, '--from-time')
  if ((clock === null) === (time === null))
    throw new Error('give one of --from-clock or --from-time')
  const until = flagValue(argv, '--until') ?? 'final'
  const tail = flagValue(argv, '--tail')
  const tailSec = tail === null ? 20 : Number(tail)
  if (!Number.isFinite(tailSec) || tailSec < 0 || tailSec > 600)
    throw new Error(`--tail is seconds after the final, 0 to 600, not "${tail}"`)
  const from: { clock: Clock } | { time: number } =
    clock !== null ? { clock: parseClock(clock) } : { time: parseTime(time as string) }
  const untilV: { final: true } | { time: number } =
    until === 'final' ? { final: true } : { time: parseTime(until) }
  if ('time' in from && 'time' in untilV && untilV.time <= from.time)
    throw new Error('--until is not after --from-time')
  if (flagValue(argv, '--only') !== null) throw new Error('--only belongs to --shots')
  return {
    mode: 'live',
    gameId: live,
    from,
    until: untilV,
    tailSec,
    shot: flagValue(argv, '--shot'),
    shots: flagValue(argv, '--shots'),
    scrollTo: flagValue(argv, '--scroll-to'),
    api: (flagValue(argv, '--api') ?? SITE).replace(/\/+$/, ''),
    out,
  }
}

// --- the game clock ---------------------------------------------------------------------------

export type Clock = { period: number; secs: number }

/** "Q4 5:00", "Q1 12:00", "OT 2:00" (= OT1, period 5), "OT2 0:30": a period and the time left. */
export function parseClock(s: string): Clock {
  const m = /^\s*(?:Q([1-4])|OT([1-9])?)\s+(\d{1,2}):([0-5]\d)\s*$/i.exec(s)
  if (!m) throw new Error(`not a game clock: "${s}" (like "Q4 5:00" or "OT 2:00")`)
  const period = m[1] ? Number(m[1]) : 4 + Number(m[2] ?? 1)
  const secs = Number(m[3]) * 60 + Number(m[4])
  const max = period <= 4 ? 720 : 300
  if (secs > max)
    throw new Error(`"${s}": a ${period <= 4 ? 'quarter' : 'overtime'} has ${max / 60}:00`)
  return { period, secs }
}

export function formatClock(c: { period: number; secs: number | null }): string {
  const p = c.period <= 4 ? `Q${c.period}` : `OT${c.period - 4}`
  if (c.secs === null) return p
  return `${p} ${Math.floor(c.secs / 60)}:${String(c.secs % 60).padStart(2, '0')}`
}

export type GameState = {
  status: string
  period: number
  clockSecs: number | null
}

/** Whether the game has reached the clock: a later period, the same period at or past that
 * time, or a final. A null clock inside the period (between quarters) counts only once the
 * period is over, so the start never fires early. */
export function reachedClock(g: GameState, c: Clock): boolean {
  if (g.status === 'final') return true
  if (g.status !== 'live') return false
  if (g.period > c.period) return true
  if (g.period < c.period) return false
  return g.clockSecs !== null && g.clockSecs <= c.secs
}

// --- the refusal rule -------------------------------------------------------------------------

/** Words that never appear in an action the tool runs: a wallet, signing, the 18+ gate. */
const REFUSED = [/wallet/i, /\bsign/i, /\b18\b/, /\bage\b/i, /age-?gate/i, /\bage18\b/i]

/** Every string inside an action (keys and values, nested), lower-level first. */
function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v]
  if (Array.isArray(v)) return v.flatMap(strings)
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)])
  return []
}

/** Why the tool refuses an action, or null when it may run it. Any action whose selector or text
 * names a wallet, signing, 18 or age is refused, whatever its kind. */
export function refusal(action: unknown): string | null {
  for (const s of strings(action))
    for (const r of REFUSED) if (r.test(s)) return `names "${s.match(r)?.[0]}" in "${s}"`
  return null
}

// --- shot list actions ------------------------------------------------------------------------

export type Step =
  | { kind: 'load'; times: number }
  | { kind: 'recordFrom' }
  | { kind: 'navigate' }
  | { kind: 'record' }
  | { kind: 'waitForText'; text: string }
  | { kind: 'waitFor'; selector: string }
  | { kind: 'scrollTo'; target: Target }
  | { kind: 'hover'; target: Target }
  | { kind: 'emulateMedia'; media: 'print' | 'screen' }
  | { kind: 'hold'; sec: number }
  | { kind: 'edit'; note: string }

export type Target = { css: string; to?: string } | { text: string }

/** The shot list describes some targets in words; these are the elements on the site for them,
 * read from production at b70f44f. A `to` target spans from the first element to the end of the
 * second. A phrase not here is found by its own text. */
export const TARGETS: Record<string, Target> = {
  // Down to the dial's legend: the line under the activity line, which the banner would slice.
  'the dial and the activity line under it': {
    css: '[role="img"][data-state]',
    to: '[data-dial-legend]',
  },
  'the dial and the activity line': { css: '[role="img"][data-state]', to: '[data-dial-legend]' },
  'the "Low" moment chip': { css: 'label[data-chip="low"]' },
  'the printed foot with the QR code': { css: '[data-print-sheet]' },
  'the printed foot': { css: '[data-print-sheet]' },
  'Resolution block': { css: 'section:has([data-mark])' },
  // The Clutch Window on a game page (production db149dc): the team-liquidity brief, its detail
  // line and the Tape below them, with the diamond that marks the deposit.
  'Team liquidity and the Tape': { css: '[data-clutch-brief]', to: '[data-tape]' },
}

/** A target from the shot list's words: `css:` or `text:` as written, a known phrase, a quoted
 * phrase's own text, else the words as text on the page. */
export function resolveTarget(desc: string, table: Record<string, Target> = TARGETS): Target {
  if (desc.startsWith('css:')) return { css: desc.slice(4).trim() }
  if (desc.startsWith('text:')) return { text: desc.slice(5).trim() }
  const known = table[desc]
  if (known) return known
  if (/^[[#.]/.test(desc) || /\[[a-z-]+(=|\])/.test(desc)) return { css: desc }
  const quoted = /"([^"]+)"/.exec(desc)
  return { text: quoted ? (quoted[1] as string) : desc }
}

/** The shot list's actions as steps, refusing any the rule forbids and any the tool cannot run. */
export function toSteps(actions: readonly unknown[]): Step[] {
  const steps: Step[] = []
  for (const a of actions) {
    const why = refusal(a)
    if (why) throw new Error(`refused action ${JSON.stringify(a)}: ${why}`)
    if (!a || typeof a !== 'object' || Array.isArray(a))
      throw new Error(`not an action: ${JSON.stringify(a)}`)
    const [k, v] = Object.entries(a)[0] ?? []
    if (k === 'load') steps.push({ kind: 'load', times: /twice/.test(String(v)) ? 2 : 1 })
    else if (k === 'recordFrom' && v === 'navigate') steps.push({ kind: 'recordFrom' })
    else if (k === 'navigate') steps.push({ kind: 'navigate' })
    else if (k === 'record' && v === 'start') steps.push({ kind: 'record' })
    else if (k === 'waitForText') steps.push({ kind: 'waitForText', text: String(v) })
    else if (k === 'waitFor') steps.push({ kind: 'waitFor', selector: String(v) })
    else if (k === 'scrollTo') steps.push({ kind: 'scrollTo', target: resolveTarget(String(v)) })
    else if (k === 'hover') steps.push({ kind: 'hover', target: resolveTarget(String(v)) })
    else if (k === 'emulateMedia' && (v === 'print' || v === 'screen'))
      steps.push({ kind: 'emulateMedia', media: v })
    else if (k === 'holdFrameSec' && typeof v === 'number') steps.push({ kind: 'hold', sec: v })
    else if (k === 'still') continue
    else if (k === 'push') steps.push({ kind: 'edit', note: `push ${String(v)}: left to the edit` })
    else throw new Error(`the capture tool cannot run ${JSON.stringify(a)}`)
  }
  return steps
}

// --- framing ----------------------------------------------------------------------------------

/** The scroll position nearest `want` (within `reach` px) at which no edge of the visible band
 * (from `inTop` to `inBottom` of the viewport, between the sticky header and the banner)
 * slices a line of text, and the `keep` span stays inside the band. The viewport's own top edge
 * is checked too where it can be, since a header may repaint a frame late during a scroll.
 * Failing that, the same without the viewport's top, then letting the span lose a sliver at one
 * end; else `want`. */
export function cleanEdges(
  want: number,
  o: {
    lines: ReadonlyArray<readonly [number, number]>
    inTop: number
    inBottom: number
    keep: readonly [number, number] | null
    maxY: number
    reach?: number
  },
): number {
  const reach = o.reach ?? 80
  const cuts = (edge: number) => o.lines.some(([t, b]) => t + 1 < edge && edge < b - 1)
  const search = (keep: readonly [number, number] | null, strictTop: boolean): number | null => {
    for (let d = 0; d <= reach; d++) {
      for (const y of d === 0 ? [want] : [want + d, want - d]) {
        if (y < 0 || y > o.maxY) continue
        if (keep && (keep[0] < y + o.inTop || keep[1] > y + o.inBottom)) continue
        // At the very top of the page nothing sits above the header to slice.
        const top = y === 0 || (!cuts(y + o.inTop) && !(strictTop && cuts(y)))
        if (top && !cuts(y + o.inBottom)) return y
      }
    }
    return null
  }
  return (
    search(o.keep, true) ??
    search(o.keep, false) ??
    search(null, true) ??
    search(null, false) ??
    want
  )
}

// --- shots ------------------------------------------------------------------------------------

export type Viewport = { width: number; height: number; scale: number; mobile: boolean }
export type Frame = { width: number; height: number }

export type Shot = {
  id: string
  kind: string
  url?: string
  viewport?: { css?: [number, number]; scale?: number; mobile?: boolean; frame?: [number, number] }
  actions?: unknown[]
  durationSec?: number
}

/** Why a site-clip shot cannot be captured from production now, or null. */
export function blocked(s: Shot): string | null {
  if (s.kind !== 'site-clip') return `kind ${s.kind}, not a site-clip`
  if (!s.url) return 'no url'
  if (/[<{]/.test(s.url)) return `url has a placeholder: ${s.url}`
  const u = new URL(s.url)
  if (u.protocol !== 'https:' || u.host !== 'www.horagon.xyz')
    return `url is not production (${u.host}); a local build is captured by its own run`
  if (!s.viewport?.css || !s.durationSec) return 'no viewport or duration'
  return null
}

export function viewportOf(s: Shot): { viewport: Viewport; frame: Frame } {
  const css = s.viewport?.css ?? [1280, 720]
  const fr = s.viewport?.frame ?? [1920, 1080]
  return {
    viewport: {
      width: css[0],
      height: css[1],
      scale: s.viewport?.scale ?? 1.5,
      mobile: s.viewport?.mobile ?? false,
    },
    frame: { width: fr[0], height: fr[1] },
  }
}

// --- ffmpeg -----------------------------------------------------------------------------------

export const FPS = 30
export const IVORY = '0xf7f6f2'

/** The video filter: fit the page into the frame (padding on the site's surface when the aspect
 * differs, as on a phone viewport), BT.709 limited range, yuv420p. */
export function videoFilter(frame: Frame): string {
  const { width: w, height: h } = frame
  return [
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos:in_range=full:out_range=tv:out_color_matrix=bt709`,
    `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${IVORY}`,
    'format=yuv420p',
  ].join(',')
}

/** ffmpeg reading JPEG frames from stdin at a constant 30 fps into an H.264 MP4. */
export function encodeArgs(out: string, frame: Frame, preset: 'slow' | 'veryfast'): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'image2pipe',
    '-framerate',
    String(FPS),
    '-c:v',
    'mjpeg',
    '-i',
    '-',
    '-vf',
    videoFilter(frame),
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    preset === 'slow' ? '14' : '17',
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-r',
    String(FPS),
    '-movflags',
    '+faststart',
    out,
  ]
}

/** A timelapse of `frames` stills played over `seconds`: the input rate that spreads them. */
export function timelapseRate(frames: number, seconds: number): number {
  if (frames < 2) throw new Error(`a timelapse needs 2 frames or more, not ${frames}`)
  return frames / seconds
}

/** How many output frames are due after `elapsedMs` of wall time, at 30 fps. */
export function framesDue(elapsedMs: number): number {
  return Math.floor((elapsedMs * FPS) / 1000) + 1
}
