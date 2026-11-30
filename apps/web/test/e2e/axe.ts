// axe in e2e (first screen v2 §11.1, §11.6). AxeBuilder puts the axe source in the page through
// the DevTools protocol's evaluate, which the nonce CSP does not govern, so no `addScriptTag`
// (blocked by `'strict-dynamic'`) and no CSP bypass is needed. WCAG 2.2 AA rules only.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** Where a run's results go: E2E_OUT, else test/e2e/.out (git ignores it). */
export const OUT_DIR = process.env.E2E_OUT ?? join(import.meta.dirname, '.out')

export interface AxeSummary {
  url: string
  state: string
  viewport: string
  axe: string
  at: string
  violations: Array<{ id: string; impact: string | null; help: string; nodes: string[] }>
  passes: number
  incomplete: number
}

/** Runs axe on the page as it is now and writes the summary to OUT_DIR/`name`.json. */
export async function runAxe(page: Page, name: string, state: string): Promise<AxeSummary> {
  const r = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()
  const size = page.viewportSize()
  const summary: AxeSummary = {
    url: new URL(page.url()).pathname,
    state,
    viewport: size ? `${size.width}x${size.height}` : 'unknown',
    axe: r.testEngine.version,
    at: r.timestamp,
    violations: r.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? null,
      help: v.help,
      nodes: v.nodes.map((n) => n.target.join(' ')),
    })),
    passes: r.passes.length,
    incomplete: r.incomplete.length,
  }
  const file = join(OUT_DIR, `${name}.json`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`)
  return summary
}
