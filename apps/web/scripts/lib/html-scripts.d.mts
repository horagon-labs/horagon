// Types of scripts/lib/html-scripts.mjs. Keep it in step with the script.
import type { Report } from './budget.mjs'

export const ROUTE_PATHS: Record<string, string>
export function moduleScriptSrcs(html: string): string[]
export function htmlScripts(
  baseUrl: string,
  report: Report,
): Promise<
  Array<{
    route: string
    path: string
    status: number
    files: string[]
    bytes: number
    manifestBytes: number
    extra: string[]
    missing: string[]
  }>
>
