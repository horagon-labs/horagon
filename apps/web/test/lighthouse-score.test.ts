// How scripts/lighthouse.mjs judges a run (first screen v2 §11.1): the median of 3 by
// Performance, a missing metric fails, the gates at their thresholds, and FORBIDDEN_REQUESTS by
// a marker inside the requested script, never by its chunk name.
import { describe, expect, it } from 'vitest'
import { MARKERS } from '../scripts/lib/budget.mjs'
import {
  FORBIDDEN_REQUESTS,
  forbiddenHits,
  gateFailures,
  type Lhr,
  medianRun,
  missingMetrics,
  runNumbers,
  scriptRequests,
  THRESHOLDS,
} from '../scripts/lib/lighthouse-score.mjs'

function lhr(perf: number, over: Partial<Record<string, number>> = {}): Lhr & { tag: number } {
  const audits: Lhr['audits'] = {
    'first-contentful-paint': { numericValue: over.fcp ?? 800 },
    'largest-contentful-paint': { numericValue: over.lcp ?? 1_200 },
    'total-blocking-time': { numericValue: over.tbt ?? 40 },
    'cumulative-layout-shift': { numericValue: over.cls ?? 0 },
    'speed-index': { numericValue: 1_000 },
    'lcp-breakdown-insight': {
      details: {
        items: [
          { type: 'table' },
          { type: 'node', selector: 'main > section > h1#hero-title', snippet: '<h1>' },
        ],
      },
    },
    'network-requests': {
      details: {
        items: [
          { url: 'http://h/_next/static/chunks/a.js', resourceType: 'Script' },
          { url: 'http://h/_next/static/chunks/b.js', resourceType: 'Script' },
          { url: 'http://h/_next/static/media/f.woff2', resourceType: 'Font' },
        ],
      },
    },
  }
  return {
    tag: perf,
    categories: {
      performance: { score: perf },
      accessibility: { score: over.a11y ?? 1 },
      'best-practices': { score: 1 },
      seo: { score: 1 },
    },
    audits,
    environment: { benchmarkIndex: 1_850 },
  }
}

describe('medianRun', () => {
  it('picks the middle run of 3 by Performance', () => {
    expect(medianRun([lhr(0.99), lhr(0.81), lhr(0.93)]).tag).toBe(0.93)
    expect(medianRun([lhr(0.9), lhr(0.9), lhr(0.97)]).tag).toBe(0.9)
  })
})

describe('missingMetrics', () => {
  it('passes a whole run', () => {
    expect(missingMetrics(lhr(0.97))).toEqual([])
  })

  it('names a runtime error, a missing score, a missing audit and a missing BenchmarkIndex', () => {
    const run = lhr(0.97)
    run.runtimeError = { code: 'NO_NAVSTART' }
    if (run.categories) run.categories.seo = { score: null }
    if (run.audits) delete run.audits['largest-contentful-paint']
    delete run.environment
    expect(missingMetrics(run)).toEqual([
      'runtimeError NO_NAVSTART',
      'category seo',
      'audit largest-contentful-paint',
      'BenchmarkIndex',
    ])
  })
})

describe('gateFailures', () => {
  it('holds the skill gates', () => {
    expect(THRESHOLDS).toEqual({
      performance: 0.95,
      accessibility: 1,
      'best-practices': 1,
      seo: 1,
      lcpMs: 1_800,
      cls: 0,
      tbtMs: 150,
    })
    expect(gateFailures(lhr(0.95))).toEqual([])
  })

  it('names each red gate with its number', () => {
    expect(gateFailures(lhr(0.94, { lcp: 1_801, tbt: 151, cls: 0.002, a11y: 0.98 }))).toEqual([
      'performance 0.94',
      'accessibility 0.98',
      'LCP 1801 ms',
      'CLS 0.002',
      'TBT 151 ms',
    ])
  })

  it('reads BenchmarkIndex and names the LCP element', () => {
    const n = runNumbers(lhr(0.97))
    expect(n.benchmarkIndex).toBe(1_850)
    expect(n.lcpElement).toBe('main > section > h1#hero-title')
  })
})

describe('forbiddenHits', () => {
  const urls = scriptRequests(lhr(0.97))

  it('lists only the scripts a run requested', () => {
    expect(urls).toEqual(['http://h/_next/static/chunks/a.js', 'http://h/_next/static/chunks/b.js'])
  })

  it('fails web3.js on / by its marker, whatever the chunk is called', () => {
    const bodies = new Map([
      [urls[0] as string, 'x'],
      [urls[1] as string, 'throw new Error("Transaction too large: "+n)'],
    ])
    const hits = forbiddenHits(
      urls,
      bodies,
      FORBIDDEN_REQUESTS['/'] ?? { enforced: [], pending: {} },
      MARKERS,
    )
    expect(hits.enforced).toEqual([{ marker: 'web3.js', urls: [urls[1]] }])
  })

  it('fails zod on / from S3 on, and logs motion on / as pending until S3b', () => {
    const bodies = new Map([
      [urls[0] as string, 'class ZodError extends Error{}'],
      [urls[1] as string, 'const MotionConfig=1'],
    ])
    const hits = forbiddenHits(
      urls,
      bodies,
      FORBIDDEN_REQUESTS['/'] ?? { enforced: [], pending: {} },
      MARKERS,
    )
    expect(hits.enforced).toEqual([{ marker: 'zod', urls: [urls[0]] }])
    expect(hits.pending).toEqual([{ marker: 'motion', slice: 'S3b', urls: [urls[1]] }])
  })
})
