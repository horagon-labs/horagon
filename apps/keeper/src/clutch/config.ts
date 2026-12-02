// The Clutch Window's keeper settings (docs/clutch-window.md 3 and 10): CLUTCH_MODE, the
// KEEPER_CLUTCH overrides over CLUTCH_DEFAULTS, and the VAPID keys of the push sender. Nothing
// here throws: a bad value turns detection and push off with a reason (alert `clutch-config` or
// `push-off`), and the watcher, which only ever removes the reserve, still runs.
import { CLUTCH_DEFAULTS, CLUTCH_MODES, type ClutchMode } from '@horagon/sdk'
import { type ZodError, z } from 'zod'

export type ClutchSettings = { -readonly [K in keyof typeof CLUTCH_DEFAULTS]: number } & {
  /** The leagues the detector fires for. */
  leagues: string[]
}

export const DEFAULT_CLUTCH_SETTINGS: ClutchSettings = { ...CLUTCH_DEFAULTS, leagues: ['NBA'] }

/**
 * What KEEPER_CLUTCH may override. `maxMargin`, `maxClockSecs` and `depthProbeUsdc` are not here:
 * the API's rule line, the web's ping copy ("within 6 points with 5 minutes") and the game page's
 * "a 10 mUSDC buy" read CLUTCH_DEFAULTS, so an override would make the public words wrong. Being
 * a strict object, any of them refuses the whole value (detection off, page `clutch-config`).
 */
const SettingsSchema = z
  .strictObject({
    amountUsdc: z.number().int().min(1).max(10_000),
    guardSwapUsdc: z.number().int().min(1).max(5),
    minClockSecs: z.number().int().min(0).max(720),
    minPrice: z.number().min(0).max(1),
    maxPrice: z.number().min(0).max(1),
    endGuardSecs: z.number().int().min(0).max(3_600),
    feedFreshSecs: z.number().int().min(1).max(300),
    leagues: z.array(z.string().regex(/^[A-Z]{2,8}$/)).min(1),
  })
  .partial()

const issues = (err: ZodError) =>
  err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')

export interface ClutchConfig {
  /** The mode the keeper runs: `off` whenever `broken` is set. */
  mode: ClutchMode
  settings: ClutchSettings
  /** Why detection and push are off although a mode was asked for; null when fine. */
  broken: string | null
}

/** KEEPER_CLUTCH (a JSON object) over the defaults; throws a message naming paths only. */
export function clutchSettingsFrom(raw: string | undefined): ClutchSettings {
  if (!raw?.trim()) return { ...DEFAULT_CLUTCH_SETTINGS }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error('KEEPER_CLUTCH must be a JSON object')
  }
  const parsed = SettingsSchema.safeParse(json)
  if (!parsed.success) throw new Error(`KEEPER_CLUTCH: ${issues(parsed.error)}`)
  const s = { ...DEFAULT_CLUTCH_SETTINGS, ...parsed.data }
  if (!(s.minPrice < s.maxPrice)) throw new Error('KEEPER_CLUTCH: minPrice must be under maxPrice')
  if (s.minClockSecs > s.maxClockSecs)
    throw new Error('KEEPER_CLUTCH: minClockSecs must not be over maxClockSecs')
  return s
}

const isMode = (v: string): v is ClutchMode => (CLUTCH_MODES as readonly string[]).includes(v)

/** CLUTCH_MODE (default off) with KEEPER_CLUTCH. Never throws. */
export function clutchConfigFrom(env: {
  CLUTCH_MODE?: string | undefined
  KEEPER_CLUTCH?: string | undefined
}): ClutchConfig {
  const raw = env.CLUTCH_MODE?.trim() || 'off'
  const off = (broken: string): ClutchConfig => ({
    mode: 'off',
    settings: { ...DEFAULT_CLUTCH_SETTINGS },
    broken,
  })
  if (!isMode(raw)) return off('CLUTCH_MODE must be off, dry or on')
  try {
    return { mode: raw, settings: clutchSettingsFrom(env.KEEPER_CLUTCH), broken: null }
  } catch (err) {
    return off((err as Error).message)
  }
}

export interface VapidConfig {
  publicKey: string
  /** Never logged. */
  privateKey: string
  subject: string
}

const VAPID_PUBLIC = /^[A-Za-z0-9_-]{86,88}$/
const VAPID_PRIVATE = /^[A-Za-z0-9_-]{42,44}$/

/**
 * VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (an https URL: Apple refuses a malformed
 * subject). All three or push is off, with the reason; no key value is ever quoted.
 */
export function vapidFrom(env: {
  VAPID_PUBLIC_KEY?: string | undefined
  VAPID_PRIVATE_KEY?: string | undefined
  VAPID_SUBJECT?: string | undefined
}): { vapid: VapidConfig | null; off: string | null } {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? ''
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? ''
  const subject = env.VAPID_SUBJECT?.trim() ?? ''
  if (!publicKey || !privateKey || !subject) return { vapid: null, off: 'VAPID not set' }
  if (!VAPID_PUBLIC.test(publicKey))
    return { vapid: null, off: 'VAPID_PUBLIC_KEY is not a base64url key' }
  if (!VAPID_PRIVATE.test(privateKey))
    return { vapid: null, off: 'VAPID_PRIVATE_KEY is not a base64url key' }
  let url: URL | null = null
  try {
    url = new URL(subject)
  } catch {}
  if (url?.protocol !== 'https:') return { vapid: null, off: 'VAPID_SUBJECT must be an https URL' }
  return { vapid: { publicKey, privateKey, subject }, off: null }
}
