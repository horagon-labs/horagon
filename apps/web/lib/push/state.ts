// The ping switch's first-load half (docs/clutch-window.md 11.1): what this browser can do, the
// local mirror of its subscription, the permission request (made in the click itself, before any
// await, so WebKit and Firefox see the user's gesture) and the teams a ping follows. Pure apart
// from the reads it is handed; no SDK value and no zod, so `/` stays light. The network half is
// lib/push/client.ts, loaded with import() when the panel opens.
import { onText, PING_COPY, PING_TEAMS_MAX, rateText, sampleText } from './copy'

/** What the browser exposes, read once (readEnv) or built by a test. */
export interface PushEnv {
  userAgent: string
  platform: string
  maxTouchPoints: number
  /** `navigator.standalone`: true in an iOS Home Screen app. */
  standalone: boolean
  /** `(display-mode: standalone)` matches. */
  displayStandalone: boolean
  serviceWorker: boolean
  pushManager: boolean
  notification: boolean
}

/** ios: an iPhone or iPad that runs Horagon in Safari, not from the Home Screen (11.1 step 1). */
export type Support = 'ios' | 'unsupported' | 'ok'

/** iOS and iPadOS hide PushManager and Notification until the app is installed: checked first. */
export function support(env: PushEnv): Support {
  const apple =
    /iPhone|iPad|iPod/.test(env.userAgent) ||
    (env.platform === 'MacIntel' && env.maxTouchPoints > 1)
  if (apple && !env.standalone && !env.displayStandalone) return 'ios'
  if (!env.serviceWorker || !env.pushManager || !env.notification) return 'unsupported'
  return 'ok'
}

/** The browser's own answers; safe on the server (everything false). */
export function readEnv(): PushEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      userAgent: '',
      platform: '',
      maxTouchPoints: 0,
      standalone: false,
      displayStandalone: false,
      serviceWorker: false,
      pushManager: false,
      notification: false,
    }
  }
  const nav = navigator as Navigator & { standalone?: boolean }
  let displayStandalone = false
  try {
    displayStandalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false
  } catch {
    // An old engine without matchMedia: not installed.
  }
  return {
    userAgent: nav.userAgent ?? '',
    platform: nav.platform ?? '',
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    standalone: nav.standalone === true,
    displayStandalone,
    serviceWorker: 'serviceWorker' in nav,
    pushManager: 'PushManager' in window,
    notification: 'Notification' in window,
  }
}

/** What this browser subscribed with, kept so opting out works even when the server says 404. */
export interface PushMirror {
  endpoint: string
  auth: string
  /** The VAPID public key the subscription was made with. */
  key: string
  /** The teams the server confirmed last; absent when not known (they are sent again). */
  teams?: string[]
}

export const PUSH_MIRROR_KEY = 'horagon.push.v1'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const isMirror = (v: unknown): v is PushMirror => {
  if (typeof v !== 'object' || v === null) return false
  const m = v as Record<string, unknown>
  return typeof m.endpoint === 'string' && typeof m.auth === 'string' && typeof m.key === 'string'
}

const isTeamList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((t) => typeof t === 'string')

export function loadMirror(store: Store | null): PushMirror | null {
  try {
    const raw = store?.getItem(PUSH_MIRROR_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!isMirror(parsed)) return null
    const m: PushMirror = { endpoint: parsed.endpoint, auth: parsed.auth, key: parsed.key }
    if (isTeamList(parsed.teams)) m.teams = parsed.teams
    return m
  } catch {
    return null
  }
}

export function saveMirror(store: Store | null, mirror: PushMirror | null): void {
  try {
    if (mirror) store?.setItem(PUSH_MIRROR_KEY, JSON.stringify(mirror))
    else store?.removeItem(PUSH_MIRROR_KEY)
  } catch {
    // Storage blocked: the subscription still works for this page view.
  }
}

/** The browser's storage, or null where it throws (a private window, blocked site data). */
export function browserStore(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const TEAM_CODE = /^[A-Z]{2,5}$/

/** The follows a ping can carry: team codes only, once each, at most 30 (PushTeamsSchema). */
export function pingTeams(follows: readonly string[]): string[] {
  return [...new Set(follows.filter((t) => TEAM_CODE.test(t)))].slice(0, PING_TEAMS_MAX)
}

export type Permission = 'granted' | 'denied' | 'default'

type NotificationApi = {
  permission: string
  requestPermission: (cb?: (p: string) => void) => Promise<string> | undefined
}

const notificationApi = (): NotificationApi | null =>
  typeof Notification === 'undefined' ? null : (Notification as unknown as NotificationApi)

/** The permission already given; 'default' where the browser has no Notification. */
export function permission(): Permission {
  const p = notificationApi()?.permission
  return p === 'granted' || p === 'denied' ? p : 'default'
}

/**
 * Asks for the permission. Call it synchronously in the click handler, before any await, so the
 * browser counts the user's gesture. Old Safari answers through a callback, not a promise.
 */
export function askPermission(): Promise<Permission> {
  const api = notificationApi()
  if (!api) return Promise.resolve('denied')
  const norm = (p: string): Permission => (p === 'granted' || p === 'denied' ? p : 'default')
  return new Promise((resolve) => {
    try {
      const promise = api.requestPermission((p) => resolve(norm(p)))
      promise?.then(
        (p) => resolve(norm(p)),
        () => resolve('default'),
      )
    } catch {
      resolve('default')
    }
  })
}

/** What a push route answered (client.ts PushAnswer), as far as the switch reads it. */
export type PushAnswer =
  | { kind: 'ok'; teams: string[] }
  | { kind: 'removed'; removed: boolean }
  | { kind: 'rate'; retryAfter: number }
  | { kind: 'full' }
  | { kind: 'unknown' }
  | { kind: 'error' }

/** The network half as the switch uses it (lib/push/client.ts, loaded with import()). */
export interface PushClient {
  pushKey(): Promise<string | null>
  reconcile(mirror: PushMirror, key: string): Promise<PushMirror | null>
  turnOn(
    teams: string[],
    key: string,
    sample: string,
  ): Promise<{ answer: PushAnswer; mirror: PushMirror | null }>
  turnOff(mirror: PushMirror | null): Promise<void>
  updateTeams(mirror: PushMirror, teams: string[]): Promise<PushAnswer>
}

/** hidden: nothing to show (not read yet, or pings are not set up on this server). */
export type PingPhase = 'hidden' | 'ios' | 'unsupported' | 'off' | 'asking' | 'saving' | 'on'

export interface PingView {
  phase: PingPhase
  /** The status line; null: the phase's own (on: "Pings on · MEM, PHI"; otherwise nothing). */
  note: string | null
  /** "Try again" shows. */
  retry: boolean
  /** The follows a ping would carry now (pingTeams). */
  teams: string[]
}

/** Spec 11.1: the browser gets 30 s to answer the permission prompt. */
export const ASK_TIMEOUT_MS = 30_000
/** Spec 11.1: a follow change while on is sent after 1 s of quiet. */
export const TEAMS_DEBOUNCE_MS = 1_000

type Timer = ReturnType<typeof setTimeout>

export interface PingDeps {
  env: () => PushEnv
  store: () => Store | null
  /** Must call Notification.requestPermission synchronously (askPermission). */
  ask: () => Promise<Permission>
  permission: () => Permission
  client: () => Promise<PushClient>
  /**
   * Drops this browser's own subscription without the client chunk (turning off while it cannot
   * load); true when none is left.
   */
  dropLocal: () => Promise<boolean>
  setTimer: (fn: () => void, ms: number) => Timer
  clearTimer: (t: Timer) => void
}

/** The status line the switch shows for a view. */
export const pingStatus = (v: PingView): string =>
  v.note ?? (v.phase === 'on' ? onText(v.teams) : '')

/** The switch ignores presses while asking or saving, and while off with no follow. */
export const pingBlocked = (v: PingView): boolean =>
  v.phase === 'asking' || v.phase === 'saving' || (v.phase === 'off' && v.teams.length === 0)

/**
 * The switch's state machine (11.1), with no React and no DOM, so a test drives every state:
 * mount reads the browser and the mirror; open loads the client and the key once and
 * reconciles; press turns on (asking for the permission first, synchronously) or off; a follow
 * change while on reaches the server after a second of quiet. `onChange` hears on and off.
 */
export class PingControl {
  private view: PingView = { phase: 'hidden', note: null, retry: false, teams: [] }
  private readonly listeners = new Set<() => void>()
  private mirror: PushMirror | null = null
  private key: string | null = null
  private opened = false
  /** A newer action makes an older one's late answer moot. */
  private run = 0
  private askTimer: Timer | null = null
  private laterTimer: Timer | null = null
  /** The teams the server confirmed, as text; null when not known. */
  private sent: string | null = null
  onChange: ((on: boolean) => void) | undefined

  constructor(private readonly deps: PingDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): PingView => this.view

  private set(patch: Partial<PingView>): void {
    this.view = { ...this.view, ...patch }
    for (const l of this.listeners) l()
  }

  private keep(m: PushMirror | null): void {
    this.mirror = m
    if (!m) this.sent = null
    else if (m.teams) this.sent = m.teams.join(',')
    this.save()
    this.onChange?.(m !== null)
  }

  /** The mirror in storage, with the teams the server confirmed (never mutating `this.mirror`). */
  private save(): void {
    const m = this.mirror
    const teams = this.sent === null ? undefined : this.sent ? this.sent.split(',') : []
    saveMirror(this.deps.store(), m && teams ? { ...m, teams } : m)
  }

  /** The server confirmed `teams`: remembered here and in the mirror, so a reload sees drift. */
  private confirm(teams: readonly string[]): void {
    this.sent = teams.join(',')
    this.save()
  }

  /** While on: the follows differ from what the server confirmed, so they are sent (debounced). */
  private syncTeams(): void {
    if (this.view.phase !== 'on' || !this.mirror) return
    const text = this.view.teams.join(',')
    if (text === this.sent) return
    if (text === '') {
      void this.turnOff()
      return
    }
    this.later(() => void this.sendTeams(), TEAMS_DEBOUNCE_MS)
  }

  private toOff(note: string | null, retry = false): void {
    this.set({ phase: 'off', note, retry })
  }

  private clearTimers(): void {
    if (this.askTimer) this.deps.clearTimer(this.askTimer)
    if (this.laterTimer) this.deps.clearTimer(this.laterTimer)
    this.askTimer = null
    this.laterTimer = null
  }

  private later(fn: () => void, ms: number): void {
    if (this.laterTimer) this.deps.clearTimer(this.laterTimer)
    this.laterTimer = this.deps.setTimer(fn, ms)
  }

  /** The browser alone, no network: iOS, support, then the mirror (11.1 steps 1 to 3). */
  mount(follows: readonly string[]): void {
    const teams = pingTeams(follows)
    const s = support(this.deps.env())
    if (s !== 'ok') {
      this.set({ phase: s, teams })
      return
    }
    const m = loadMirror(this.deps.store())
    if (!m) {
      this.set({ teams })
      return
    }
    this.mirror = m
    this.sent = m.teams ? m.teams.join(',') : null
    this.set({ phase: 'on', teams })
    this.onChange?.(true)
  }

  /** The panel opened: the client and the key, once, then the reconcile (steps 4 and 5). */
  async open(): Promise<void> {
    const p = this.view.phase
    if (this.opened || p === 'ios' || p === 'unsupported') return
    this.opened = true
    try {
      const c = await this.deps.client()
      const k = await c.pushKey()
      this.key = k
      const m = this.mirror
      if (m && k) {
        const kept = await c.reconcile(m, k)
        if (this.mirror !== m) return
        if (kept === null) {
          this.keep(null)
          this.toOff(null)
          return
        }
        if (kept !== m) this.keep(kept)
        this.syncTeams()
      } else if (!m && k && this.view.phase === 'hidden') {
        this.toOff(this.deps.permission() === 'denied' ? PING_COPY.denied : null)
      }
    } catch {
      this.opened = false
    }
  }

  /** The switch's click. Ignored while blocked (aria-disabled). */
  press(): void {
    if (pingBlocked(this.view)) return
    if (this.view.phase === 'on') void this.turnOff()
    else if (this.view.phase === 'off') this.turnOn()
  }

  /** "Try again": the same as turning on. */
  retry(): void {
    if (this.view.phase === 'off') this.turnOn()
  }

  private turnOn(): void {
    const list = this.view.teams
    if (list.length === 0) return
    // Synchronously, in the click itself, before any await: the browser sees the gesture.
    const asked = this.deps.ask()
    const id = ++this.run
    this.clearTimers()
    this.set({ phase: 'asking', note: PING_COPY.asking, retry: false })
    this.askTimer = this.deps.setTimer(() => {
      if (id !== this.run) return
      this.run++
      this.toOff(PING_COPY.noAnswer)
    }, ASK_TIMEOUT_MS)
    void asked.then((p) => {
      if (id !== this.run) return
      this.clearTimers()
      if (p === 'default') return this.toOff(PING_COPY.noAnswer)
      if (p === 'denied') return this.toOff(PING_COPY.denied)
      return this.subscribeNow(id, list)
    })
  }

  private async subscribeNow(id: number, list: string[]): Promise<void> {
    this.set({ phase: 'saving', note: PING_COPY.saving })
    try {
      const c = await this.deps.client()
      const k = this.key ?? (await c.pushKey())
      if (id !== this.run) return
      if (!k) return this.toOff(PING_COPY.error, true)
      const r = await c.turnOn(list, k, sampleText(list))
      if (id !== this.run) return
      const a = r.answer
      if (a.kind === 'ok' && r.mirror) {
        this.keep(r.mirror)
        this.confirm(a.teams)
        this.set({ phase: 'on', note: null, retry: false })
        // Follows changed while the browser asked: the server hears the list now shown.
        this.syncTeams()
      } else if (a.kind === 'rate') {
        // Pings stay off, and the same request goes again once the server allows it.
        this.toOff(rateText(a.retryAfter))
        this.later(() => {
          if (id === this.run) void this.subscribeNow(id, list)
        }, a.retryAfter * 1000)
      } else if (a.kind === 'full') this.toOff(PING_COPY.full)
      else this.toOff(PING_COPY.error, true)
    } catch {
      if (id === this.run) this.toOff(PING_COPY.error, true)
    }
  }

  private async turnOff(): Promise<void> {
    const id = ++this.run
    this.clearTimers()
    const m = this.mirror
    this.set({ phase: 'saving', note: PING_COPY.saving, retry: false })
    let dropped = true
    try {
      const c = await this.deps.client()
      await c.turnOff(m)
    } catch {
      // The client chunk did not load: the browser's own subscription still goes, without it.
      // The server row then answers 404/410 to the next push and the keeper deletes it.
      dropped = await this.deps.dropLocal().catch(() => false)
    }
    if (id !== this.run) return
    if (!dropped) {
      // A live subscription is never shown as off.
      this.set({ phase: 'on', note: PING_COPY.offError, retry: false })
      return
    }
    this.keep(null)
    this.toOff(null)
  }

  /** The follows changed: while on, the server hears after 1 s; no follow left turns pings off. */
  setFollows(follows: readonly string[]): void {
    const teams = pingTeams(follows)
    const text = teams.join(',')
    if (text !== this.view.teams.join(',')) this.set({ teams })
    if (this.view.phase !== 'on' || !this.mirror || text === this.sent) return
    if (text === '') {
      void this.turnOff()
      return
    }
    this.later(() => void this.sendTeams(), TEAMS_DEBOUNCE_MS)
  }

  private async sendTeams(): Promise<void> {
    const m = this.mirror
    const list = this.view.teams
    if (!m || list.join(',') === this.sent || this.view.phase !== 'on') return
    try {
      const c = await this.deps.client()
      const a = await c.updateTeams(m, list)
      if (this.mirror !== m) return
      if (a.kind === 'ok') {
        this.confirm(a.teams)
        if (this.view.note !== null) this.set({ note: null })
        // The follows moved again while this was in flight.
        this.syncTeams()
      } else if (a.kind === 'rate') {
        // The pending teams stay, and go again once the server allows it.
        this.set({ note: rateText(a.retryAfter) })
        this.later(() => void this.sendTeams(), a.retryAfter * 1000)
      } else if (a.kind === 'unknown') {
        // The server no longer knows this browser: off, and "Try again" subscribes afresh.
        this.keep(null)
        this.toOff(PING_COPY.error, true)
      }
    } catch {
      // Offline: the next follow change sends the whole list again.
    }
  }

  /** The component unmounted: every pending answer and timer is dropped. */
  dispose(): void {
    this.run++
    this.clearTimers()
    this.opened = false
  }
}

/** This browser's subscription, dropped with no chunk loaded; true when none is left. */
export async function dropLocalSubscription(): Promise<boolean> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  return sub ? sub.unsubscribe() : true
}

/** The real browser's dependencies; `client` is the import() of lib/push/client.ts. */
export function browserDeps(client: () => Promise<PushClient>): PingDeps {
  return {
    env: readEnv,
    store: browserStore,
    ask: askPermission,
    permission,
    client,
    dropLocal: dropLocalSubscription,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
  }
}
