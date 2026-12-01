// Records the site for the films: headless Edge over the Chrome DevTools Protocol (Node's own
// fetch and WebSocket, nothing installed), a fresh profile every run, frames piped to ffmpeg.
//
//   pnpm --filter @horagon/video run capture -- --shots <shots json> [--only <id,...>] [--out <dir>]
//     each site-clip shot: open its URL at its viewport and device scale, wait for fonts and a
//     quiet network, run its actions, record a 30 fps H.264 clip of its length to
//     <out>/<id>.mp4, a PNG still at the midpoint (<id>.png) and what was captured (<id>.json)
//
//   pnpm --filter @horagon/video run capture -- --live <gameId> --from-clock "Q4 5:00" --until final
//     [--tail 20] [--shot <live-clip id> --shots <shots json>] [--scroll-to <target>] [--out <dir>]
//     polls /api/v1/games/<id> every 5 s, records the game page from that clock to the final plus
//     the tail, and writes a 15 s timelapse of 1 frame every 10 s over the whole run. --from-time
//     and --until <UTC time> record a window of wall time instead (the result's proposal).
//
// <out> defaults to <repo>/../media/video/clips (HORAGON_MEDIA_DIR/clips). The tool never clicks
// and never signs: it refuses any action that names a wallet, signing, 18 or age; it fails any
// non-GET to the site and any transaction-sending RPC body before it leaves the browser; and it
// checks that the 18+ and wallet keys are absent from the page's storage before it closes.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  type Args,
  blocked,
  cleanEdges,
  encodeArgs,
  FPS,
  type Frame,
  formatClock,
  framesDue,
  type GameState,
  parseArgs,
  reachedClock,
  resolveTarget,
  type Shot,
  type Step,
  type Target,
  timelapseRate,
  toSteps,
  type Viewport,
  videoFilter,
  viewportOf,
} from './capture-rules'
import { mediaDir } from './media'

const EDGE =
  process.env.HORAGON_EDGE ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PREPARE_MS = 30_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const now = () => new Date().toISOString()
const log = (s: string) => process.stdout.write(`${now().slice(11, 19)}Z ${s}\n`)

// --- the browser ------------------------------------------------------------------------------

// biome-ignore lint/suspicious/noExplicitAny: DevTools messages are untyped JSON; each use reads only the fields it names.
type Cdp = any
type Msg = { id?: number; method?: string; params?: Cdp; result?: Cdp; error?: { message: string } }

class Browser {
  private ws!: WebSocket
  private seq = 0
  private pending = new Map<number, (m: Msg) => void>()
  private handlers = new Map<string, Array<(p: Cdp) => void>>()
  inflight = new Set<string>()
  lastNet = Date.now()
  blockedRequests: string[] = []
  frame: Buffer | null = null
  frameCount = 0

  private constructor(
    private proc: ChildProcess,
    readonly profile: string,
  ) {}

  /** Deletes the profiles of earlier runs whose process has ended: Windows can hold a profile's
   * files for a while after Edge exits, so a run that could not delete its own leaves it here. */
  static sweep() {
    for (const d of readdirSync(tmpdir())) {
      const m = /^horagon-capture-(\d+)-\d+$/.exec(d)
      if (!m || Number(m[1]) === process.pid) continue
      try {
        process.kill(Number(m[1]), 0)
        continue // still running
      } catch {}
      try {
        rmSync(join(tmpdir(), d), { recursive: true, force: true })
      } catch {}
    }
  }

  static async launch(): Promise<Browser> {
    if (!existsSync(EDGE)) throw new Error(`no Edge at ${EDGE} (set HORAGON_EDGE)`)
    Browser.sweep()
    const profile = join(tmpdir(), `horagon-capture-${process.pid}-${Date.now()}`)
    mkdirSync(profile, { recursive: true })
    const proc = spawn(
      EDGE,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-component-update',
        '--disable-background-networking',
        '--disable-features=Translate,EdgeCollections,msEdgeShopping',
        '--force-color-profile=srgb',
        '--lang=en-US',
        '--hide-scrollbars',
        '--mute-audio',
        '--window-size=1920,1080',
        'about:blank',
      ],
      { stdio: 'ignore' },
    )
    const b = new Browser(proc, profile)
    let port = ''
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100)
      const f = join(profile, 'DevToolsActivePort')
      if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0]?.trim() ?? ''
    }
    if (!port) throw new Error('Edge did not open its DevTools port')
    let page: { type: string; webSocketDebuggerUrl: string } | undefined
    for (let i = 0; i < 50 && !page; i++) {
      try {
        const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{
          type: string
          webSocketDebuggerUrl: string
        }>
        page = list.find((t) => t.type === 'page')
      } catch {}
      if (!page) await sleep(100)
    }
    if (!page) throw new Error('no page target')
    b.ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise<void>((r, j) => {
      b.ws.addEventListener('open', () => r())
      b.ws.addEventListener('error', () => j(new Error('DevTools socket failed')))
    })
    b.ws.addEventListener('message', (ev) => b.onMessage(JSON.parse(String(ev.data)) as Msg))
    await b.setup()
    return b
  }

  private onMessage(m: Msg) {
    if (m.id !== undefined) {
      const r = this.pending.get(m.id)
      if (r) {
        this.pending.delete(m.id)
        r(m)
      }
      return
    }
    if (m.method) for (const h of this.handlers.get(m.method) ?? []) h(m.params)
  }

  on(method: string, h: (p: Cdp) => void): () => void {
    this.handlers.set(method, [...(this.handlers.get(method) ?? []), h])
    return () =>
      this.handlers.set(
        method,
        (this.handlers.get(method) ?? []).filter((x) => x !== h),
      )
  }

  async send(method: string, params: object = {}): Promise<Cdp> {
    const id = ++this.seq
    const m = await new Promise<Msg>((r) => {
      this.pending.set(id, r)
      this.ws.send(JSON.stringify({ id, method, params }))
    })
    if (m.error) throw new Error(`${method}: ${m.error.message}`)
    return m.result
  }

  /** Network bookkeeping, the write guard and the screencast frame sink. */
  private async setup() {
    this.on('Network.requestWillBeSent', (p) => {
      this.inflight.add(p.requestId)
      this.lastNet = Date.now()
    })
    const done = (p: { requestId: string }) => {
      this.inflight.delete(p.requestId)
      this.lastNet = Date.now()
    }
    this.on('Network.loadingFinished', done)
    this.on('Network.loadingFailed', done)
    this.on('Fetch.requestPaused', (p) => void this.guard(p))
    this.on('Page.screencastFrame', (p) => {
      this.frame = Buffer.from(p.data, 'base64')
      this.frameCount++
      void this.send('Page.screencastFrameAck', { sessionId: p.sessionId })
    })
    await this.send('Page.enable')
    await this.send('Network.enable')
    await this.send('Runtime.enable')
    await this.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
  }

  /** Fails, before it is sent, any write to the site and any transaction-sending RPC call. */
  private async guard(p: {
    requestId: string
    request: { url: string; method: string; postData?: string }
  }) {
    const { url, method, postData } = p.request
    let why: string | null = null
    let host = ''
    try {
      host = new URL(url).host
    } catch {}
    if (/\/api\/v1\/(tx|faucet)\b/.test(url)) why = 'a transaction or faucet route'
    else if (host === 'www.horagon.xyz' && !['GET', 'HEAD', 'OPTIONS'].includes(method))
      why = `a ${method} to the site`
    else if (
      postData &&
      /"method"\s*:\s*"(sendTransaction|simulateTransaction|requestAirdrop)"/.test(postData)
    )
      why = 'a transaction-sending RPC call'
    if (why) {
      this.blockedRequests.push(`${method} ${url}: ${why}`)
      log(`guard: blocked ${method} ${url} (${why})`)
      await this.send('Fetch.failRequest', {
        requestId: p.requestId,
        errorReason: 'BlockedByClient',
      })
    } else await this.send('Fetch.continueRequest', { requestId: p.requestId })
  }

  async viewport(v: Viewport) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: v.width,
      height: v.height,
      deviceScaleFactor: v.scale,
      mobile: v.mobile,
    })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: v.mobile, maxTouchPoints: 5 })
    await this.send('Emulation.setEmulatedMedia', {
      media: '',
      features: [
        { name: 'prefers-color-scheme', value: 'light' },
        { name: 'prefers-reduced-motion', value: 'no-preference' },
      ],
    })
  }

  async media(media: 'print' | 'screen') {
    await this.send('Emulation.setEmulatedMedia', {
      media: media === 'print' ? 'print' : '',
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    })
  }

  async evaluate<T>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (r.exceptionDetails)
      throw new Error(`page: ${r.exceptionDetails.text} in ${expression.slice(0, 80)}`)
    return r.result.value as T
  }

  /** Navigates and waits for the load, the fonts and 1.5 s with no request in flight (15 s at
   * most: a live page polls). */
  async load(url: string) {
    let off = () => {}
    const loaded = new Promise<void>((r) => {
      off = this.on('Page.loadEventFired', () => r())
    })
    const nav = await this.send('Page.navigate', { url })
    if (nav.errorText) throw new Error(`navigate ${url}: ${nav.errorText}`)
    await Promise.race([loaded, sleep(30_000)])
    off()
    // An image opened alone sits on the browser's dark viewer: put it on the site's surface,
    // the image itself untouched.
    // Its own corner colour, where it has one, so the image's edge does not show.
    await this.evaluate(`(() => {
      if (!document.contentType.startsWith('image/')) return true;
      let bg = '#f7f6f2';
      try {
        const img = document.querySelector('img'), c = document.createElement('canvas');
        c.width = 1; c.height = 1; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
        const [r, g, b, a] = x.getImageData(0, 0, 1, 1).data; if (a === 255) bg = 'rgb(' + r + ',' + g + ',' + b + ')';
      } catch {}
      document.body.style.background = bg; return true })()`)
    await this.settle()
  }

  async settle(maxMs = 15_000) {
    await this.evaluate('document.fonts.ready.then(() => true)')
    const t0 = Date.now()
    while (Date.now() - t0 < maxMs) {
      if (this.inflight.size === 0 && Date.now() - this.lastNet >= 1500) return
      await sleep(100)
    }
    log(`network not idle after ${maxMs / 1000} s (${this.inflight.size} in flight): going on`)
  }

  async waitForText(text: string, ms = 45_000) {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      // innerText carries CSS text-transform (TONIGHT for Tonight), and the site sets no-break
      // spaces: match regardless of case, with any run of white space as one space.
      if (
        await this.evaluate<boolean>(
          `document.body.innerText.replace(/\\s+/g, ' ').toLowerCase().includes(${JSON.stringify(text.replace(/\s+/g, ' ').toLowerCase())})`,
        )
      )
        return
      await sleep(250)
    }
    throw new Error(`text never showed: "${text}"`)
  }

  async waitFor(selector: string, ms = 45_000) {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (await this.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`))
        return
      await sleep(250)
    }
    throw new Error(`selector never showed: ${selector}`)
  }

  /** The target's box in CSS pixels of the document; the smallest element whose own text holds
   * the words, for a text target. */
  async box(t: Target): Promise<{ x: number; y: number; w: number; h: number; top: number }> {
    const one = (css: string) => `document.querySelector(${JSON.stringify(css)})`
    const find =
      'css' in t
        ? one(t.css)
        : `(() => { const want = ${JSON.stringify(t.text.replace(/\s+/g, ' ').toLowerCase())}; let best = null;
            for (const el of document.body.querySelectorAll('*')) {
              if (el.closest('[aria-hidden="true"]') || !el.getClientRects().length) continue;
              const tx = (el.innerText || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              if (!tx.includes(want)) continue;
              if (!best || tx.length <= (best.innerText || '').trim().length) best = el;
            }
            // A heading names its section: frame the section when it fits the viewport.
            const sec = best && best.closest('section');
            return sec && sec.getBoundingClientRect().height < window.innerHeight * 0.75 ? sec : best })()`
    const to = 'css' in t && t.to ? one(t.to) : 'null'
    const r = await this.evaluate<null | {
      x: number
      y: number
      w: number
      h: number
      top: number
    }>(
      `(() => { const el = ${find}; if (!el) return null; const a = el.getBoundingClientRect();
         const end = ${to}; const z = end ? end.getBoundingClientRect() : a;
         const l = Math.min(a.left, z.left), t = Math.min(a.top, z.top);
         const w = Math.max(a.right, z.right) - l, h = Math.max(a.bottom, z.bottom) - t;
         return { x: l + w / 2, y: t + h / 2, w, h, top: t + window.scrollY } })()`,
    )
    if (!r) throw new Error(`no element for ${JSON.stringify(t)}`)
    return r
  }

  /** Scrolls the target to the middle of the viewport (its top, when it is taller): at once, or
   * at a steady 600 px/s while recording. */
  async scrollTo(t: Target, smooth: boolean) {
    const b = await this.box(t)
    // The sticky header and the fixed play-money banner cover the page's edges: centre the
    // target in what they leave.
    const [inTop, inBottom] = await this.evaluate<[number, number]>(`(() => {
      let top = 0, bottom = window.innerHeight;
      for (const el of document.querySelectorAll('header, [data-legal-line]')) {
        const p = getComputedStyle(el).position; if (p !== 'fixed' && p !== 'sticky') continue;
        const r = el.getBoundingClientRect(); if (r.height > window.innerHeight / 4) continue;
        // A sticky header sits at the top once the page scrolls, whatever is above it now.
        if (r.top < window.innerHeight / 2) top = Math.max(top, p === 'sticky' ? r.height : r.bottom);
        else bottom = Math.min(bottom, r.top);
      } return [top, bottom] })()`)
    const vh = inBottom - inTop
    const maxY = await this.evaluate<number>(
      'document.documentElement.scrollHeight - window.innerHeight',
    )
    const centred = Math.max(
      0,
      Math.min(maxY, b.h > vh * 0.95 ? b.top - inTop - 16 : b.top - inTop - (vh - b.h) / 2),
    )
    // Every line of text on the page, in document pixels: the edges must not slice one.
    const lines = await this.evaluate<Array<[number, number]>>(`(() => {
      const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!n.textContent.trim()) continue;
        // The header and the banner cover the edges; their own words never scroll under them. A
        // graphic's text (the dial's rolling digits) is clipped inside it, so it is not a line.
        const host = n.parentElement;
        if (!host || host.closest('header, [data-legal-line], [role="img"]')) continue;
        const r = document.createRange(); r.selectNodeContents(n);
        for (const b of r.getClientRects()) if (b.height > 0) out.push([b.top + scrollY, b.bottom + scrollY]);
      } return out })()`)
    const want = cleanEdges(centred, {
      lines,
      inTop,
      inBottom,
      keep: b.h <= vh ? [b.top, b.top + b.h] : null,
      maxY,
    })
    const from = await this.evaluate<number>('window.scrollY')
    if (process.env.HORAGON_CAPTURE_DEBUG)
      log(
        `scrollTo ${JSON.stringify(t)}: box ${JSON.stringify(b)}, insets ${inTop}..${inBottom}, from ${from}, centred ${centred}, to ${want}; lines near the edges ${JSON.stringify(lines.filter(([u, v]) => Math.abs(u - centred - inBottom) < 90 || Math.abs(v - centred - inTop) < 90).map(([u, v]) => [Math.round(u), Math.round(v)]))}`,
      )
    const dy = want - from
    if (Math.abs(dy) < 2) return
    if (!smooth) {
      await this.evaluate(`window.scrollTo({ top: ${want}, behavior: 'instant' })`)
    } else {
      const ms = (Math.abs(dy) / 600) * 1000
      const t0 = Date.now()
      for (;;) {
        const k = Math.min(1, (Date.now() - t0) / ms)
        const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2
        await this.evaluate(`window.scrollTo({ top: ${from + dy * e}, behavior: 'instant' })`)
        if (k >= 1) break
        await sleep(1000 / 60)
      }
    }
    await sleep(400)
  }

  async hover(t: Target) {
    const b = await this.box(t)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x, y: b.y })
    await sleep(600)
  }

  async still(path: string) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path, Buffer.from(r.data, 'base64'))
  }

  async startScreencast(v: Viewport) {
    this.frame = null
    await this.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 92,
      maxWidth: Math.round(v.width * v.scale),
      maxHeight: Math.round(v.height * v.scale),
      everyNthFrame: 1,
    })
    for (let i = 0; i < 100 && !this.frame; i++) await sleep(50)
    if (!this.frame) {
      // A still page sends no frame until it repaints: nudge one.
      await this.evaluate('document.body.style.outline = "0 solid transparent"; true')
      for (let i = 0; i < 100 && !this.frame; i++) await sleep(50)
    }
    if (!this.frame) throw new Error('the screencast sent no frame')
  }

  async stopScreencast() {
    await this.send('Page.stopScreencast')
  }

  /** Asserts the 18+ and wallet keys never reached this profile's storage. */
  async assertNoKeys() {
    const found = await this.evaluate<string[]>(
      `(() => { try { return ['horagon.age18.v1', 'horagon.burner.v1'].filter((k) => localStorage.getItem(k) !== null) } catch { return [] } })()`,
    )
    if (found.length) throw new Error(`storage holds ${found.join(', ')}: this must never happen`)
  }

  async close() {
    try {
      await this.assertNoKeys()
    } finally {
      await Promise.race([this.send('Browser.close').catch(() => {}), sleep(3000)])
      this.ws.close()
      const gone = new Promise((r) => this.proc.once('exit', r))
      await Promise.race([gone, sleep(3000)])
      // Edge's helpers can outlive the browser process: end the whole tree.
      if (process.platform === 'win32' && this.proc.pid)
        spawnSync('taskkill', ['/PID', String(this.proc.pid), '/T', '/F'], { stdio: 'ignore' })
      else this.proc.kill()
      await Promise.race([gone, sleep(3000)])
      // Edge's helper processes let go of the profile a moment after the browser exits.
      for (let i = 0; ; i++) {
        try {
          rmSync(this.profile, { recursive: true, force: true })
          break
        } catch (e) {
          if (i >= 40) {
            log(
              `profile ${this.profile} still held (${(e as Error).message}); the next run deletes it`,
            )
            break
          }
          await sleep(500)
        }
      }
    }
  }
}

// --- the recorder -----------------------------------------------------------------------------

/** Writes the browser's latest frame to ffmpeg at a constant 30 fps of wall time: a page that
 * does not repaint holds its last frame, as the screen would. */
class Recorder {
  private ff: ChildProcess
  private timer: NodeJS.Timeout
  private t0 = performance.now()
  written = 0
  private exit: Promise<number>

  constructor(
    private b: Browser,
    readonly out: string,
    frame: Frame,
    preset: 'slow' | 'veryfast',
  ) {
    this.ff = spawn('ffmpeg', encodeArgs(out, frame, preset), {
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    this.exit = new Promise((r) => this.ff.on('exit', (c) => r(c ?? 1)))
    this.timer = setInterval(() => this.tick(), 5)
  }

  get seconds() {
    return this.written / FPS
  }

  private tick() {
    const due = framesDue(performance.now() - this.t0)
    while (this.written < due && this.b.frame) {
      this.ff.stdin?.write(this.b.frame)
      this.written++
    }
  }

  async until(sec: number) {
    while (this.written < Math.round(sec * FPS)) await sleep(5)
  }

  async stop(): Promise<void> {
    clearInterval(this.timer)
    this.ff.stdin?.end()
    const code = await this.exit
    if (code !== 0) throw new Error(`ffmpeg exited ${code} for ${this.out}`)
  }
}

// --- shots ------------------------------------------------------------------------------------

async function siteVersion(): Promise<string | null> {
  try {
    const h = (await (await fetch('https://www.horagon.xyz/api/v1/health')).json()) as {
      version?: string
    }
    return h.version ?? null
  } catch {
    return null
  }
}

async function runStep(b: Browser, s: Step, url: string, recording: boolean) {
  if (s.kind === 'load') for (let i = 0; i < s.times; i++) await b.load(url)
  else if (s.kind === 'waitForText') await b.waitForText(s.text)
  else if (s.kind === 'waitFor') await b.waitFor(s.selector)
  else if (s.kind === 'scrollTo') await b.scrollTo(s.target, recording)
  else if (s.kind === 'hover') await b.hover(s.target)
  else if (s.kind === 'emulateMedia') {
    await b.media(s.media)
    await sleep(500)
  }
}

async function captureShot(s: Shot, out: string) {
  const { viewport, frame } = viewportOf(s)
  const steps = toSteps(s.actions ?? [])
  const url = s.url as string
  const fromNav = steps.some((x) => x.kind === 'recordFrom')
  // A shot that records partway through its actions runs as long as they take, at least.
  const inClip = fromNav || steps.some((x) => x.kind === 'record')
  const selfNav = steps.some((x) => x.kind === 'recordFrom' || x.kind === 'navigate')
  const duration = s.durationSec as number
  const meta: Record<string, unknown> = {
    id: s.id,
    capturedAt: now(),
    url,
    siteVersion: await siteVersion(),
    viewport,
    frame,
    fps: FPS,
    actions: s.actions,
    notes: steps.flatMap((x) => (x.kind === 'edit' ? [x.note] : [])),
  }
  const b = await Browser.launch()
  let rec: Recorder | null = null
  try {
    await b.viewport(viewport)
    const mp4 = join(out, `${s.id}.mp4`)
    if (fromNav) {
      await b.load('about:blank')
      await b.startScreencast(viewport)
    }
    const hasLoad = steps.some((x) => x.kind === 'load')
    if (!hasLoad && !selfNav) await b.load(url)
    let tStart = 0
    for (const step of steps) {
      if (step.kind === 'recordFrom') {
        const frames0 = b.frameCount
        await b.send('Page.navigate', { url })
        // The clip starts at the first painted frame of the page, not at the blank one before it.
        while (b.frameCount === frames0) await sleep(10)
        await sleep(30)
        rec = new Recorder(b, mp4, frame, 'slow')
        tStart = Date.now()
        log(`${s.id}: recording from navigate`)
        continue
      }
      if (step.kind === 'navigate') {
        // Navigate without waiting for a quiet network: what loads next is the shot.
        let off = () => {}
        const ready = new Promise<void>((r) => {
          off = b.on('Page.domContentEventFired', () => r())
        })
        await b.send('Page.navigate', { url })
        await Promise.race([ready, sleep(30_000)])
        off()
        continue
      }
      if (step.kind === 'record') {
        await b.startScreencast(viewport)
        rec = new Recorder(b, mp4, frame, 'slow')
        tStart = Date.now()
        log(`${s.id}: recording from here`)
        continue
      }
      if (step.kind === 'hold' && rec) {
        await sleep(step.sec * 1000)
        continue
      }
      await runStep(b, step, url, rec !== null)
    }
    if (!rec) {
      await sleep(300)
      await b.startScreencast(viewport)
      rec = new Recorder(b, mp4, frame, 'slow')
      tStart = Date.now()
      log(`${s.id}: recording a ${duration} s hold`)
    }
    const actionsSec = (Date.now() - tStart) / 1000
    const total = Math.max(duration, inClip ? actionsSec + 1 : duration)
    await rec.until(total / 2)
    await b.still(join(out, `${s.id}.png`))
    await rec.until(total)
    const done = rec
    rec = null
    await done.stop()
    await b.stopScreencast()
    meta.loadedUrl = await b.evaluate<string>('location.href')
    if (await b.evaluate<boolean>(`document.contentType.startsWith('image/')`)) {
      // The image's own bytes too, for a camera move in the edit at full resolution.
      const r = await fetch(url)
      const ext =
        (r.headers.get('content-type') ?? 'image/png').split('/')[1]?.split(';')[0] ?? 'png'
      writeFileSync(join(out, `${s.id}.source.${ext}`), Buffer.from(await r.arrayBuffer()))
      meta.source = `${s.id}.source.${ext}`
    }
    meta.durationSec = done.seconds
    meta.framesFromBrowser = b.frameCount
    meta.blockedRequests = b.blockedRequests
    if (b.blockedRequests.length)
      throw new Error(`blocked requests: ${b.blockedRequests.join('; ')}`)
    writeFileSync(join(out, `${s.id}.json`), `${JSON.stringify(meta, null, 2)}\n`)
    log(`${s.id}: ${mp4} (${done.seconds.toFixed(2)} s, ${b.frameCount} browser frames)`)
  } catch (e) {
    // A failed shot leaves no half-written clip behind.
    if (rec) await rec.stop().catch(() => {})
    for (const ext of ['mp4', 'png', 'json']) rmSync(join(out, `${s.id}.${ext}`), { force: true })
    throw e
  } finally {
    await b.close()
  }
}

async function runShots(a: Extract<Args, { mode: 'shots' }>, out: string) {
  const list = JSON.parse(readFileSync(a.shots, 'utf8')) as { shots: Shot[] }
  const wanted = list.shots.filter((s) => (a.only ? a.only.includes(s.id) : s.kind === 'site-clip'))
  if (a.only) {
    const missing = a.only.filter((id) => !list.shots.some((s) => s.id === id))
    if (missing.length) throw new Error(`no shot ${missing.join(', ')} in ${a.shots}`)
  }
  const failed: string[] = []
  for (const s of wanted) {
    const why = blocked(s)
    if (why) {
      log(`${s.id}: skipped, ${why}`)
      continue
    }
    try {
      toSteps(s.actions ?? [])
    } catch (e) {
      log(`${s.id}: skipped, ${(e as Error).message}`)
      continue
    }
    try {
      await captureShot(s, out)
    } catch (e) {
      failed.push(s.id)
      log(`${s.id}: FAILED, ${(e as Error).message}`)
    }
  }
  if (failed.length) {
    log(`failed: ${failed.join(', ')}`)
    process.exitCode = 1
  }
}

// --- live -------------------------------------------------------------------------------------

type ApiGame = GameState & {
  id: string
  home: string
  away: string
  homeScore: number | null
  awayScore: number | null
  scheduledTipoff: string
}

async function game(api: string, id: string): Promise<ApiGame> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${api}/api/v1/games/${id}`)
      if (r.status === 404) throw new Error(`no game ${id} at ${api}`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return (await r.json()) as ApiGame
    } catch (e) {
      if (/no game/.test((e as Error).message) || i >= 5) throw e
      await sleep(2000)
    }
  }
}

const describe = (g: ApiGame) =>
  `${g.away}@${g.home} ${g.status}, ${g.status === 'scheduled' ? `tip ${g.scheduledTipoff}` : `${g.away} ${g.awayScore ?? '-'} ${g.home} ${g.homeScore ?? '-'}, ${formatClock({ period: g.period, secs: g.clockSecs })}`}`

async function runLive(a: Extract<Args, { mode: 'live' }>, out: string) {
  let shot: Shot | null = null
  if (a.shot) {
    if (!a.shots) throw new Error('--shot needs --shots <shots json>')
    const list = JSON.parse(readFileSync(a.shots, 'utf8')) as { shots: Shot[] }
    shot = list.shots.find((s) => s.id === a.shot) ?? null
    if (!shot) throw new Error(`no shot ${a.shot} in ${a.shots}`)
    if (shot.kind !== 'live-clip') throw new Error(`${a.shot} is a ${shot.kind}, not a live-clip`)
  }
  const scrollTo = a.scrollTo ? resolveTarget(a.scrollTo) : null
  if (a.scrollTo) toSteps([{ scrollTo: a.scrollTo }])
  const { viewport, frame } = shot
    ? viewportOf(shot)
    : viewportOf({ id: 'live', kind: 'live-clip', viewport: { css: [1280, 720], scale: 1.5 } })
  const url = `${a.api}/game/${a.gameId}`
  const first = await game(a.api, a.gameId)
  log(`${a.gameId}: ${describe(first)}`)
  if ('clock' in a.from && first.status === 'final') {
    log(
      `${a.gameId} is already final: there is no ${formatClock(a.from.clock)} left to record. Nothing captured; pick a game that has not finished (/api/v1/games?date=<ET date>).`,
    )
    process.exitCode = 2
    return
  }
  if ('time' in a.until && a.until.time <= Date.now()) {
    log(`--until ${new Date(a.until.time).toISOString()} has passed. Nothing captured.`)
    process.exitCode = 2
    return
  }
  const stamp = now().replace(/[:.]/g, '').slice(0, 15)
  const base = `${a.shot ?? 'live'}-${a.gameId}-${stamp}`
  const lapseDir = join(out, `${base}-timelapse-frames`)
  mkdirSync(lapseDir, { recursive: true })
  const meta: Record<string, unknown> = {
    gameId: a.gameId,
    shot: a.shot,
    url,
    startedAt: now(),
    siteVersion: await siteVersion(),
    viewport,
    from: 'clock' in a.from ? formatClock(a.from.clock) : new Date(a.from.time).toISOString(),
    until: 'final' in a.until ? `final + ${a.tailSec} s` : new Date(a.until.time).toISOString(),
    polls: [] as unknown[],
  }
  const b = await Browser.launch()
  let rec: Recorder | null = null
  let lapse = 0
  let lastLapse = 0
  let finalAt: number | null = null
  try {
    await b.viewport(viewport)
    await b.load(url)
    if (scrollTo) await b.scrollTo(scrollTo, false)
    await b.startScreencast(viewport)
    let lastPoll = 0
    let lastReload = Date.now()
    let g = first
    for (;;) {
      const t = Date.now()
      if (!rec && t - lastReload >= 10 * 60_000) {
        // A page left open for hours can lose its live socket: reload it every 10 min until the
        // recording starts (never during it).
        lastReload = t
        await b.stopScreencast()
        await b.load(url)
        if (scrollTo) await b.scrollTo(scrollTo, false)
        await b.startScreencast(viewport)
      }
      if (t - lastLapse >= 10_000) {
        lastLapse = t
        writeFileSync(join(lapseDir, `${String(lapse++).padStart(5, '0')}.jpg`), b.frame as Buffer)
      }
      if (t - lastPoll >= 5_000) {
        lastPoll = t
        try {
          g = await game(a.api, a.gameId)
          ;(meta.polls as unknown[]).push({
            at: now(),
            status: g.status,
            period: g.period,
            clockSecs: g.clockSecs,
          })
        } catch (e) {
          log(`poll failed: ${(e as Error).message}`)
        }
        // A time window is prepared 30 s ahead, so its first frame lands on the time asked.
        const start =
          'clock' in a.from ? reachedClock(g, a.from.clock) : t >= a.from.time - PREPARE_MS
        if (!rec && start && 'time' in a.until && Date.now() >= a.until.time) {
          log(
            `--until ${new Date(a.until.time).toISOString()} passed before the page was ready: nothing recorded`,
          )
          break
        }
        if (!rec && start) {
          // A fresh load just before recording, so a long wait leaves no stale socket behind.
          await b.stopScreencast()
          await b.load(url)
          if (scrollTo) await b.scrollTo(scrollTo, false)
          await b.startScreencast(viewport)
          if ('time' in a.from) while (Date.now() < a.from.time) await sleep(10)
          rec = new Recorder(b, join(out, `${base}.mp4`), frame, 'veryfast')
          meta.recordFrom = { at: now(), game: describe(g) }
          log(`recording ${base}.mp4 from ${describe(g)}`)
        }
        if ('final' in a.until && g.status === 'final' && finalAt === null) {
          finalAt = t
          meta.finalSeenAt = now()
          log(`final seen: ${describe(g)}; ${a.tailSec} s more`)
        }
        if (Math.floor((t - Date.parse(meta.startedAt as string)) / 1000) % 60 < 5)
          log(`${describe(g)}${rec ? `, recorded ${rec.seconds.toFixed(0)} s` : ''}`)
      }
      const stop =
        'final' in a.until ? finalAt !== null && t - finalAt >= a.tailSec * 1000 : t >= a.until.time
      if (stop) break
      await sleep(200)
    }
    if (rec) {
      await rec.stop()
      meta.recordedSec = rec.seconds
      await b.still(join(out, `${base}-last.png`))
    } else log('the start was never reached: no real-time clip')
    await b.stopScreencast()
    meta.blockedRequests = b.blockedRequests
  } finally {
    if (rec) await rec.stop().catch(() => {})
    await b.close()
  }
  if (lapse >= 2) {
    const tl = join(out, `${base}-timelapse.mp4`)
    const rate = timelapseRate(lapse, 15)
    const code = await new Promise<number>((r) =>
      spawn(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-framerate',
          String(rate),
          '-i',
          join(lapseDir, '%05d.jpg'),
          '-vf',
          videoFilter(frame),
          '-c:v',
          'libx264',
          '-preset',
          'slow',
          '-crf',
          '14',
          '-pix_fmt',
          'yuv420p',
          '-r',
          String(FPS),
          '-movflags',
          '+faststart',
          tl,
        ],
        { stdio: 'inherit' },
      ).on('exit', (c) => r(c ?? 1)),
    )
    if (code !== 0) throw new Error(`ffmpeg exited ${code} for the timelapse`)
    meta.timelapse = { file: tl, frames: lapse, everySec: 10, lengthSec: 15 }
    log(`timelapse ${tl}: ${lapse} frames, 1 every 10 s, in 15 s`)
  }
  writeFileSync(join(out, `${base}.json`), `${JSON.stringify(meta, null, 2)}\n`)
}

// --- main -------------------------------------------------------------------------------------

async function main() {
  let a: Args
  try {
    a = parseArgs(process.argv.slice(2))
  } catch (e) {
    process.stderr.write(`capture: ${(e as Error).message}\n`)
    process.exitCode = 2
    return
  }
  const out = resolve(a.out ?? join(mediaDir(), 'clips'))
  mkdirSync(out, { recursive: true })
  if (a.mode === 'shots') await runShots(a, out)
  else await runLive(a, out)
}

await main()
