// Types of scripts/lib/lighthouse-score.mjs. Keep it in step with the script.
import type { Marker } from './budget.mjs'

export const LIGHTHOUSE_VERSION: string
export const THRESHOLDS: {
  performance: number
  accessibility: number
  'best-practices': number
  seo: number
  lcpMs: number
  cls: number
  tbtMs: number
}
export const REQUIRED_CATEGORIES: string[]
export const REQUIRED_AUDITS: string[]

export interface ForbiddenRule {
  enforced: string[]
  pending: Record<string, string>
}
export const FORBIDDEN_REQUESTS: Record<string, ForbiddenRule>

/** A Lighthouse result (lhr), only the parts read here. */
export interface Lhr {
  runtimeError?: { code?: string }
  categories?: Record<string, { score: number | null } | undefined>
  audits?: Record<
    string,
    { numericValue?: number; details?: { items?: Array<Record<string, unknown>> } } | undefined
  >
  environment?: { benchmarkIndex?: number }
}

export function missingMetrics(lhr: Lhr): string[]
export function runNumbers(lhr: Lhr): {
  performance: number | null
  accessibility: number | null
  bestPractices: number | null
  seo: number | null
  fcpMs: number | null
  lcpMs: number | null
  tbtMs: number | null
  cls: number | null
  benchmarkIndex: number | null
  lcpElement: string | null
}
export function lcpElement(lhr: Lhr): string | null
export function medianRun<T extends Lhr>(lhrs: T[]): T
export function gateFailures(lhr: Lhr): string[]
export function scriptRequests(lhr: Lhr): string[]
export function forbiddenHits(
  urls: string[],
  bodies: Map<string, string>,
  rule: ForbiddenRule,
  markers: Marker[],
): {
  enforced: Array<{ marker: string; urls: string[] }>
  pending: Array<{ marker: string; slice: string; urls: string[] }>
}
