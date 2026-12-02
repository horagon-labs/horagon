// The ping switch (docs/clutch-window.md 11.1): every state of its table, driven through the pure
// state machine (lib/push/state.ts PingControl) with a fake browser, a fake client and fake
// timers, and the component's first render. The order of checks (iOS before support), the
// permission asked in the click before any await, the 30 s ask timeout, opting out that always
// works, the reconcile and the 429 retry are each pinned here.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PingToggle } from '../components/chrono/ping-toggle'
import { onText, PING_COPY, rateText } from '../lib/push/copy'
import {
  ASK_TIMEOUT_MS,
  type Permission,
  PingControl,
  type PingDeps,
  PUSH_MIRROR_KEY,
  type PushAnswer,
  type PushClient,
  type PushEnv,
  type PushMirror,
  pingBlocked,
  pingStatus,
  pingTeams,
  support,
  TEAMS_DEBOUNCE_MS,
} from '../lib/push/state'

const KEY = 'B'.repeat(87)
const MIRROR: PushMirror = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  auth: 'a'.repeat(22),
  key: KEY,
}

const DESKTOP: PushEnv = {
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0',
  platform: 'Win32',
  maxTouchPoints: 0,
  standalone: false,
  displayStandalone: false,
  serviceWorker: true,
  pushManager: true,
  notification: true,
}
const IPHONE: PushEnv = {
  ...DESKTOP,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
  platform: 'iPhone',
  maxTouchPoints: 5,
  pushManager: false,
  notification: false,
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

interface Opts {
  env?: PushEnv
  mirror?: PushMirror | null
  key?: string | null
  permission?: Permission
  ask?: Promise<Permission>
  on?: PushAnswer
  teams?: PushAnswer
  reconcile?: PushMirror | null
  /** The client chunk fails to load this many times first. */
  clientFails?: number
  /** What dropping the browser's subscription without the chunk answers. */
  dropLocal?: boolean
}

function harness(o: Opts = {}) {
  const data = new Map<string, string>()
  if (o.mirror) data.set(PUSH_MIRROR_KEY, JSON.stringify(o.mirror))
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const log: string[] = []
  const client: PushClient = {
    pushKey: vi.fn(async () => (o.key === undefined ? KEY : o.key)),
    reconcile: vi.fn(async (m: PushMirror) => (o.reconcile === undefined ? m : o.reconcile)),
    turnOn: vi.fn(async (teams: string[]) => {
      log.push(`on ${teams.join(',')}`)
      const answer = o.on ?? { kind: 'ok' as const, teams }
      return { answer, mirror: answer.kind === 'ok' ? MIRROR : null }
    }),
    turnOff: vi.fn(async () => void log.push('off')),
    updateTeams: vi.fn(async (_m: PushMirror, teams: string[]) => {
      log.push(`teams ${teams.join(',')}`)
      return o.teams ?? { kind: 'ok' as const, teams }
    }),
  }
  const ask = vi.fn(() => {
    log.push('ask')
    return o.ask ?? Promise.resolve<Permission>('granted')
  })
  let clientFails = o.clientFails ?? 0
  const dropLocal = vi.fn(async () => {
    log.push('drop-local')
    return o.dropLocal ?? true
  })
  const deps: PingDeps = {
    env: () => o.env ?? DESKTOP,
    store: () => store,
    ask,
    permission: () => o.permission ?? 'default',
    client: async () => {
      log.push('client')
      if (clientFails > 0) {
        clientFails--
        throw new Error('chunk')
      }
      return client
    },
    dropLocal,
    setTimer: (fn, ms) => {
      const t = { fn, ms, live: true }
      timers.push(t)
      return t as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer: (t) => {
      ;(t as unknown as { live: boolean }).live = false
    },
  }
  const ctl = new PingControl(deps)
  const changes: boolean[] = []
  ctl.onChange = (on) => changes.push(on)
  const fire = async (ms: number) => {
    const t = timers.find((x) => x.live && x.ms === ms)
    if (!t) throw new Error(`no live timer of ${ms} ms`)
    t.live = false
    t.fn()
    await flush()
  }
  const view = () => ctl.snapshot()
  return { ctl, client, ask, log, data, timers, fire, view, changes, dropLocal }
}

describe('what the browser can do, iOS first (11.1 steps 1 and 2)', () => {
  it('an iPhone or iPadOS in Safari asks for the Home Screen before the support check', () => {
    expect(support(IPHONE)).toBe('ios')
    const ipadAsMac = {
      ...IPHONE,
      userAgent: 'Mozilla/5.0 (Macintosh) Safari',
      platform: 'MacIntel',
    }
    expect(support(ipadAsMac)).toBe('ios')
    // Installed: the Home Screen app has PushManager, so it is supported.
    expect(support({ ...IPHONE, standalone: true, pushManager: true, notification: true })).toBe(
      'ok',
    )
    expect(support({ ...IPHONE, displayStandalone: true })).toBe('unsupported')
    // A Mac with no touch is a Mac.
    expect(support({ ...DESKTOP, platform: 'MacIntel', maxTouchPoints: 0 })).toBe('ok')
  })

  it('a browser without a worker, PushManager or Notification cannot', () => {
    for (const k of ['serviceWorker', 'pushManager', 'notification'] as const) {
      expect(support({ ...DESKTOP, [k]: false })).toBe('unsupported')
    }
  })

  it('shows the iOS line and the unsupported line, and never asks the network', async () => {
    const ios = harness({ env: IPHONE })
    ios.ctl.mount(['MEM'])
    await ios.ctl.open()
    expect(ios.view().phase).toBe('ios')
    expect(ios.log).toEqual([])
    const old = harness({ env: { ...DESKTOP, pushManager: false } })
    old.ctl.mount(['MEM'])
    await old.ctl.open()
    expect(old.view().phase).toBe('unsupported')
    expect(old.log).toEqual([])
  })
})

describe('the switch’s states (11.1)', () => {
  it('shows nothing until the key answers, and nothing when pings are not set up (404)', async () => {
    const h = harness({ key: null })
    h.ctl.mount(['MEM'])
    expect(h.view().phase).toBe('hidden')
    await h.ctl.open()
    expect(h.view().phase).toBe('hidden')
    const k = harness()
    k.ctl.mount(['MEM'])
    await k.ctl.open()
    expect(k.view().phase).toBe('off')
    expect(pingStatus(k.view())).toBe('')
  })

  it('reads the key once, however often the panel opens', async () => {
    const h = harness()
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    await h.ctl.open()
    expect(h.client.pushKey).toHaveBeenCalledTimes(1)
  })

  it('with no follow the switch is blocked and a press does nothing', async () => {
    const h = harness()
    h.ctl.mount([])
    await h.ctl.open()
    expect(h.view().phase).toBe('off')
    expect(pingBlocked(h.view())).toBe(true)
    h.ctl.press()
    expect(h.ask).not.toHaveBeenCalled()
    // A follow unblocks it.
    h.ctl.setFollows(['MEM'])
    expect(pingBlocked(h.view())).toBe(false)
  })

  it('asks for the permission synchronously, in the press, before any await', async () => {
    const h = harness()
    h.ctl.mount(['MEM', 'PHI'])
    await h.ctl.open()
    h.log.length = 0
    h.ctl.press()
    // Nothing awaited yet: the ask is already made, and it is the first thing done.
    expect(h.ask).toHaveBeenCalledTimes(1)
    expect(h.log).toEqual(['ask'])
    expect(h.view().phase).toBe('asking')
    expect(pingStatus(h.view())).toBe(PING_COPY.asking)
    expect(pingBlocked(h.view())).toBe(true)
    await flush()
    expect(h.view().phase).toBe('on')
    expect(h.log).toEqual(['ask', 'client', 'on MEM,PHI'])
    expect(pingStatus(h.view())).toBe('Pings on · MEM, PHI')
    // The mirror keeps the teams the server confirmed, so a reload can tell a drift.
    expect(JSON.parse(h.data.get(PUSH_MIRROR_KEY) ?? 'null')).toEqual({
      ...MIRROR,
      teams: ['MEM', 'PHI'],
    })
    expect(h.changes).toEqual([true])
    // The sample notification's words reach the client.
    expect(h.client.turnOn).toHaveBeenCalledWith(
      ['MEM', 'PHI'],
      KEY,
      'Pings on for MEM, PHI. This is what one looks like.',
    )
  })

  it('a dismissed prompt (default) returns to off, and a refusal says how to allow it', async () => {
    const d = harness({ ask: Promise.resolve('default') })
    d.ctl.mount(['MEM'])
    await d.ctl.open()
    d.ctl.press()
    await flush()
    expect(d.view().phase).toBe('off')
    expect(pingStatus(d.view())).toBe(PING_COPY.noAnswer)
    const n = harness({ ask: Promise.resolve('denied') })
    n.ctl.mount(['MEM'])
    await n.ctl.open()
    n.ctl.press()
    await flush()
    expect(n.view().phase).toBe('off')
    expect(pingStatus(n.view())).toBe(PING_COPY.denied)
    expect(n.client.turnOn).not.toHaveBeenCalled()
  })

  it('already blocked in this browser: the denied line when the panel opens', async () => {
    const h = harness({ permission: 'denied' })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    expect(pingStatus(h.view())).toBe(PING_COPY.denied)
  })

  it('the browser that never answers: off after 30 s, and a late answer changes nothing', async () => {
    let answer: (p: Permission) => void = () => {}
    const h = harness({ ask: new Promise((r) => (answer = r)) })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.press()
    await h.fire(ASK_TIMEOUT_MS)
    expect(h.view().phase).toBe('off')
    expect(pingStatus(h.view())).toBe(PING_COPY.noAnswer)
    answer('granted')
    await flush()
    expect(h.view().phase).toBe('off')
    expect(h.client.turnOn).not.toHaveBeenCalled()
  })

  it('429 on turning on: off, the minutes said, and the same request again after retry-after', async () => {
    const h = harness({ on: { kind: 'rate', retryAfter: 120 } })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.press()
    await flush()
    expect(h.view().phase).toBe('off')
    expect(pingStatus(h.view())).toBe(rateText(120))
    await h.fire(120_000)
    expect(h.client.turnOn).toHaveBeenCalledTimes(2)
  })

  it('503 PUSH_FULL and any other failure say so; "Try again" asks again', async () => {
    const full = harness({ on: { kind: 'full' } })
    full.ctl.mount(['MEM'])
    await full.ctl.open()
    full.ctl.press()
    await flush()
    expect(pingStatus(full.view())).toBe(PING_COPY.full)
    expect(full.view().retry).toBe(false)
    const bad = harness({ on: { kind: 'error' } })
    bad.ctl.mount(['MEM'])
    await bad.ctl.open()
    bad.ctl.press()
    await flush()
    expect(pingStatus(bad.view())).toBe(PING_COPY.error)
    expect(bad.view().retry).toBe(true)
    bad.ctl.retry()
    expect(bad.ask).toHaveBeenCalledTimes(2)
  })
})

describe('on, off and the mirror (11.1 steps 3 and 5)', () => {
  it('the mirror says on: "on" before any network, and "Turn off" works with /push/key 404', async () => {
    const h = harness({ mirror: MIRROR, key: null })
    h.ctl.mount(['MEM'])
    expect(h.view().phase).toBe('on')
    expect(h.changes).toEqual([true])
    expect(h.log).toEqual([])
    await h.ctl.open()
    expect(h.view().phase).toBe('on')
    expect(h.client.reconcile).not.toHaveBeenCalled()
    h.ctl.press()
    expect(h.view().phase).toBe('saving')
    expect(pingStatus(h.view())).toBe(PING_COPY.saving)
    await flush()
    expect(h.client.turnOff).toHaveBeenCalledWith(MIRROR)
    expect(h.view().phase).toBe('off')
    expect(h.data.has(PUSH_MIRROR_KEY)).toBe(false)
    expect(h.changes).toEqual([true, false])
  })

  it('reconciles once the key answers: a lost subscription turns off, a rotated one is kept', async () => {
    const gone = harness({ mirror: MIRROR, reconcile: null })
    gone.ctl.mount(['MEM'])
    await gone.ctl.open()
    expect(gone.client.reconcile).toHaveBeenCalledWith(MIRROR, KEY)
    expect(gone.view().phase).toBe('off')
    expect(gone.data.has(PUSH_MIRROR_KEY)).toBe(false)
    const next = { ...MIRROR, endpoint: 'https://fcm.googleapis.com/fcm/send/new' }
    const rotated = harness({ mirror: MIRROR, reconcile: next })
    rotated.ctl.mount(['MEM'])
    await rotated.ctl.open()
    expect(rotated.view().phase).toBe('on')
    expect(JSON.parse(rotated.data.get(PUSH_MIRROR_KEY) ?? 'null')).toEqual(next)
  })

  it('a follow change while on reaches the server after 1 s of quiet, once', async () => {
    const h = harness({ mirror: MIRROR })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.setFollows(['MEM', 'PHI'])
    h.ctl.setFollows(['MEM', 'PHI', 'TOR'])
    expect(h.client.updateTeams).not.toHaveBeenCalled()
    await h.fire(TEAMS_DEBOUNCE_MS)
    expect(h.client.updateTeams).toHaveBeenCalledTimes(1)
    expect(h.client.updateTeams).toHaveBeenCalledWith(MIRROR, ['MEM', 'PHI', 'TOR'])
    expect(pingStatus(h.view())).toBe(onText(['MEM', 'PHI', 'TOR']))
    // The same teams again send nothing.
    h.ctl.setFollows(['MEM', 'PHI', 'TOR'])
    expect(h.timers.filter((t) => t.live)).toEqual([])
  })

  it('429 on a follow change keeps the pending teams and sends them after retry-after', async () => {
    const h = harness({ mirror: MIRROR, teams: { kind: 'rate', retryAfter: 300 } })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.setFollows(['MEM', 'PHI'])
    await h.fire(TEAMS_DEBOUNCE_MS)
    expect(pingStatus(h.view())).toBe(rateText(300))
    expect(h.view().phase).toBe('on')
    await h.fire(300_000)
    expect(h.client.updateTeams).toHaveBeenCalledTimes(2)
    expect(h.client.updateTeams).toHaveBeenLastCalledWith(MIRROR, ['MEM', 'PHI'])
  })

  it('removing the last follow turns pings off', async () => {
    const h = harness({ mirror: MIRROR })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.setFollows([])
    await flush()
    expect(h.client.turnOff).toHaveBeenCalledWith(MIRROR)
    expect(h.view().phase).toBe('off')
  })

  it('a lost client chunk still clears the mirror on turning off', async () => {
    const h = harness({ mirror: MIRROR, key: null })
    h.ctl.mount(['MEM'])
    ;(h.client.turnOff as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('chunk'))
    h.ctl.press()
    await flush()
    expect(h.view().phase).toBe('off')
    expect(h.data.has(PUSH_MIRROR_KEY)).toBe(false)
  })

  it('a client chunk that cannot load still drops the browser subscription on turning off', async () => {
    const h = harness({ mirror: MIRROR, clientFails: 2 })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.press()
    await flush()
    expect(h.dropLocal).toHaveBeenCalledTimes(1)
    expect(h.view().phase).toBe('off')
    expect(h.data.has(PUSH_MIRROR_KEY)).toBe(false)
  })

  it('never shows off while the browser subscription could not be dropped', async () => {
    const h = harness({ mirror: MIRROR, clientFails: 2, dropLocal: false })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.press()
    await flush()
    expect(h.view().phase).toBe('on')
    expect(pingStatus(h.view())).toBe(PING_COPY.offError)
    expect(h.data.has(PUSH_MIRROR_KEY)).toBe(true)
    // Pressing again tries again, and this time the chunk loads.
    h.ctl.press()
    await flush()
    expect(h.client.turnOff).toHaveBeenCalledWith(MIRROR)
    expect(h.view().phase).toBe('off')
  })

  it('a follow change the server never heard (page left inside the 1 s) is sent at the next open', async () => {
    const h = harness({ mirror: { ...MIRROR, teams: ['MEM'] } })
    h.ctl.mount(['MEM', 'PHI'])
    await h.ctl.open()
    await h.fire(TEAMS_DEBOUNCE_MS)
    expect(h.client.updateTeams).toHaveBeenCalledWith(expect.anything(), ['MEM', 'PHI'])
    expect(JSON.parse(h.data.get(PUSH_MIRROR_KEY) ?? 'null').teams).toEqual(['MEM', 'PHI'])
    const same = harness({ mirror: { ...MIRROR, teams: ['MEM'] } })
    same.ctl.mount(['MEM'])
    await same.ctl.open()
    expect(same.timers.filter((t) => t.live)).toEqual([])
  })

  it('follows changed while the browser asked: the server gets the list now shown', async () => {
    let grant: (p: Permission) => void = () => {}
    const h = harness({ ask: new Promise<Permission>((r) => (grant = r)) })
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    h.ctl.press()
    h.ctl.setFollows(['MEM', 'PHI'])
    grant('granted')
    await flush()
    expect(h.log).toContain('on MEM')
    expect(h.view().phase).toBe('on')
    await h.fire(TEAMS_DEBOUNCE_MS)
    expect(h.client.updateTeams).toHaveBeenCalledWith(expect.anything(), ['MEM', 'PHI'])
  })

  it('a key read that fails (not a 404) is asked again at the next open', async () => {
    const h = harness()
    ;(h.client.pushKey as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('offline'))
    h.ctl.mount(['MEM'])
    await h.ctl.open()
    expect(h.view().phase).toBe('hidden')
    await h.ctl.open()
    expect(h.view().phase).toBe('off')
    expect(h.client.pushKey).toHaveBeenCalledTimes(2)
  })

  it('carries team codes only, once each, at most 30', () => {
    expect(pingTeams(['MEM', 'MEM', 'practice', 'PHI', 'x'])).toEqual(['MEM', 'PHI'])
    const many = Array.from(
      { length: 40 },
      (_, i) =>
        `A${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
    )
    expect(pingTeams(many)).toHaveLength(30)
  })
})

describe('the component', () => {
  it('renders one persistent role="status" from the start, and never a disabled attribute', () => {
    const html = renderToStaticMarkup(<PingToggle follows={['MEM']} />)
    expect(html.match(/role="status"/g)).toHaveLength(1)
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('data-ping="hidden"')
  })

  it('reaches the network half only through import()', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(
      new URL('../components/chrono/ping-toggle.tsx', import.meta.url),
      'utf8',
    )
    expect(src).toContain("import('../../lib/push/client')")
    expect(src).not.toMatch(/from '\.\.\/\.\.\/lib\/push\/client'/)
    expect(src).not.toMatch(/\sdisabled[=\s>]/)
    expect(src).toContain('aria-disabled')
  })
})
