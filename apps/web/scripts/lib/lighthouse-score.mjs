// How a Lighthouse run is judged (first screen v2 §11.1, skill §7): mobile, median of 3 runs by
// Performance, BenchmarkIndex logged, a missing metric fails (a loaded machine returns
// NO_NAVSTART or no LCP; that run proves nothing, so it never passes), and FORBIDDEN_REQUESTS:
// code a route must not request on first load, found by a marker inside each requested script,
// never by its chunk name. Thresholds are the gates; they are never raised to pass.

export const LIGHTHOUSE_VERSION = '13.6.0'

export const THRESHOLDS = {
  performance: 0.95,
  accessibility: 1,
  'best-practices': 1,
  seo: 1,
  lcpMs: 1_800,
  cls: 0,
  tbtMs: 150,
}

/** The categories and audits a run must carry, or it counts as missing. */
export const REQUIRED_CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo']
export const REQUIRED_AUDITS = [
  'first-contentful-paint',
  'largest-contentful-paint',
  'total-blocking-time',
  'cumulative-layout-shift',
  'speed-index',
]

/**
 * Markers a route's first load must not request, by route. web3.js loads with the first wallet
 * action everywhere (R5c), zod leaves `/` with S3. The rest are pending until their slice:
 * printed, not failed. motion on `/` waits for S3b, which R37 runs only while `/` is over
 * 190,000 B (185,650 B after S3).
 */
export const FORBIDDEN_REQUESTS = {
  '/': { enforced: ['web3.js', 'zod'], pending: { motion: 'S3b' } },
  game: {
    enforced: ['web3.js'],
    pending: { 'lightweight-charts': 'S4', CrownPanel: 'S4' },
  },
  verify: { enforced: [], pending: {} },
  limits: {
    enforced: ['web3.js', 'zod', 'motion', 'lightweight-charts', 'CrownPanel'],
    pending: {},
  },
}

/** The names of what a run lacks: a runtime error, a category score or an audit's number. */
export function missingMetrics(lhr) {
  const missing = []
  if (lhr?.runtimeError?.code) missing.push(`runtimeError ${lhr.runtimeError.code}`)
  for (const c of REQUIRED_CATEGORIES) {
    const score = lhr?.categories?.[c]?.score
    if (typeof score !== 'number') missing.push(`category ${c}`)
  }
  for (const a of REQUIRED_AUDITS) {
    const v = lhr?.audits?.[a]?.numericValue
    if (typeof v !== 'number' || !Number.isFinite(v)) missing.push(`audit ${a}`)
  }
  if (typeof lhr?.environment?.benchmarkIndex !== 'number') missing.push('BenchmarkIndex')
  return missing
}

/** The numbers of one run (null where missing). */
export function runNumbers(lhr) {
  const cat = (c) => lhr?.categories?.[c]?.score ?? null
  const audit = (a) => lhr?.audits?.[a]?.numericValue ?? null
  return {
    performance: cat('performance'),
    accessibility: cat('accessibility'),
    bestPractices: cat('best-practices'),
    seo: cat('seo'),
    fcpMs: audit('first-contentful-paint'),
    lcpMs: audit('largest-contentful-paint'),
    tbtMs: audit('total-blocking-time'),
    cls: audit('cumulative-layout-shift'),
    benchmarkIndex: lhr?.environment?.benchmarkIndex ?? null,
    lcpElement: lcpElement(lhr),
  }
}

/** The LCP element's selector: Lighthouse 13 names it in the lcp-breakdown insight. */
export function lcpElement(lhr) {
  const items = lhr?.audits?.['lcp-breakdown-insight']?.details?.items ?? []
  const node = items.find((i) => i?.type === 'node')
  return node?.selector ?? node?.snippet ?? null
}

/**
 * The median run by Performance: runs sorted by score, the middle one (of 3, the second). A run
 * with a missing metric is never the median: if any run is missing, the route fails.
 */
export function medianRun(lhrs) {
  if (lhrs.length === 0) throw new Error('no runs')
  const sorted = [...lhrs].sort(
    (a, b) => (a?.categories?.performance?.score ?? -1) - (b?.categories?.performance?.score ?? -1),
  )
  return sorted[Math.floor((sorted.length - 1) / 2)]
}

/** The gates one run fails, by name, with the real number. */
export function gateFailures(lhr) {
  const n = runNumbers(lhr)
  const f = []
  const t = THRESHOLDS
  if (n.performance !== null && n.performance < t.performance)
    f.push(`performance ${n.performance}`)
  if (n.accessibility !== null && n.accessibility < t.accessibility)
    f.push(`accessibility ${n.accessibility}`)
  if (n.bestPractices !== null && n.bestPractices < t['best-practices'])
    f.push(`best-practices ${n.bestPractices}`)
  if (n.seo !== null && n.seo < t.seo) f.push(`seo ${n.seo}`)
  if (n.lcpMs !== null && n.lcpMs > t.lcpMs) f.push(`LCP ${Math.round(n.lcpMs)} ms`)
  if (n.cls !== null && n.cls > t.cls) f.push(`CLS ${n.cls}`)
  if (n.tbtMs !== null && n.tbtMs > t.tbtMs) f.push(`TBT ${Math.round(n.tbtMs)} ms`)
  return f
}

/** The script URLs a run requested, from its network-requests audit. */
export function scriptRequests(lhr) {
  const items = lhr?.audits?.['network-requests']?.details?.items ?? []
  return items.filter((i) => i.resourceType === 'Script').map((i) => i.url)
}

/**
 * Which forbidden markers the requested scripts hold. `bodies` maps a URL to its text; `markers`
 * is the budget's MARKERS list. Returns enforced hits (fail) and pending hits (logged).
 */
export function forbiddenHits(urls, bodies, rule, markers) {
  const found = new Map()
  for (const url of urls) {
    const text = bodies.get(url) ?? ''
    for (const m of markers) {
      if (m.strings.some((s) => text.includes(s)))
        found.set(m.name, [...(found.get(m.name) ?? []), url])
    }
  }
  const enforced = rule.enforced
    .filter((m) => found.has(m))
    .map((m) => ({ marker: m, urls: found.get(m) }))
  const pending = Object.entries(rule.pending)
    .filter(([m]) => found.has(m))
    .map(([m, slice]) => ({ marker: m, slice, urls: found.get(m) }))
  return { enforced, pending }
}
