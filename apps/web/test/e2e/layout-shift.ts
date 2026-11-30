// CLS 0 (first screen v2 §11.5): a layout-shift observer installed before any page script runs,
// buffered, so the shifts of the first paint count too. Shifts within 500 ms of an input are
// left out, as the metric defines it (`hadRecentInput`).
import type { Page } from '@playwright/test'

export interface Shift {
  value: number
  startTime: number
  /** Each moved node: a short selector and its rectangles before and after. */
  sources: Array<{ node: string; from: string; to: string }>
}

declare global {
  interface Window {
    __shifts?: Shift[]
  }
}

/** Starts recording layout shifts on every document `page` loads from now on. */
export async function observeLayoutShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shifts: Shift[] = []
    window.__shifts = shifts
    const name = (n: Node | null | undefined): string => {
      if (!n || !(n instanceof Element)) return n?.nodeName ?? '?'
      const id = n.id ? `#${n.id}` : ''
      const cls =
        typeof n.className === 'string' && n.className
          ? `.${n.className.trim().split(/\s+/).slice(0, 3).join('.')}`
          : ''
      return `${n.tagName.toLowerCase()}${id}${cls}`
    }
    const rect = (r: DOMRectReadOnly) =>
      `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)}`
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as Array<
          PerformanceEntry & {
            value: number
            hadRecentInput: boolean
            sources?: Array<{
              node?: Node
              previousRect: DOMRectReadOnly
              currentRect: DOMRectReadOnly
            }>
          }
        >) {
          if (e.hadRecentInput) continue
          shifts.push({
            value: e.value,
            startTime: e.startTime,
            sources: (e.sources ?? []).map((s) => ({
              node: name(s.node),
              from: rect(s.previousRect),
              to: rect(s.currentRect),
            })),
          })
        }
      }).observe({ type: 'layout-shift', buffered: true })
    } catch {}
  })
}

/** The shifts recorded so far, after two frames, so a shift of the last frame is in. */
export async function layoutShifts(page: Page): Promise<{ cls: number; shifts: Shift[] }> {
  const shifts = await page.evaluate(
    () =>
      new Promise<Shift[]>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done(window.__shifts ?? []))),
      ),
  )
  return { cls: shifts.reduce((s, x) => s + x.value, 0), shifts }
}
