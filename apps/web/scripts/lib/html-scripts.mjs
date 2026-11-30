// The scripts a served page actually loads (R6's other count, §11.2): every `<script src>` of the
// route's HTML from `next start`, with `noModule` ones left out, counted gzip -9 from the build.
// Printed beside the manifest count, so a chunk the manifest lists but the HTML never loads (or
// the reverse) shows by name.

/** A path that renders each page route; dynamic segments get a well-formed stand-in. */
export const ROUTE_PATHS = {
  '/': '/',
  '/agent': '/agent',
  '/me': '/me',
  '/practice': '/practice',
  '/study': '/study',
  '/game/[id]': '/game/nba-e2e0001',
  // The System Program's id: a well-formed public key that is no market.
  '/verify/[market]': '/verify/11111111111111111111111111111111',
  '/dev/chrono': '/dev/chrono',
  '/dev/face': '/dev/face',
}

/** `src` of every script tag that is not `noModule`, as `static/...` build paths. */
export function moduleScriptSrcs(html) {
  const out = []
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1] ?? ''
    if (/\bnomodule\b/i.test(attrs)) continue
    const src = /\bsrc="([^"]+)"/i.exec(attrs)?.[1]
    if (!src) continue
    const path = src.replace(/^https?:\/\/[^/]+/, '').split('?')[0] ?? ''
    if (path.startsWith('/_next/')) out.push(path.slice('/_next/'.length))
  }
  return [...new Set(out)]
}

/** Each page route's served script set against its manifest set. */
export async function htmlScripts(baseUrl, report) {
  const rows = []
  for (const r of report.routes) {
    const path = ROUTE_PATHS[r.route]
    if (!path) continue
    const res = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(30_000) })
    const files = moduleScriptSrcs(await res.text())
    const manifest = r.files.map((f) => f.file)
    rows.push({
      route: r.route,
      path,
      status: res.status,
      files,
      bytes: files.reduce((s, f) => s + report.read(f).gzip, 0),
      manifestBytes: r.bytes,
      extra: files.filter((f) => !manifest.includes(f)),
      missing: manifest.filter((f) => !files.includes(f)),
    })
  }
  return rows
}
